import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import postgres from 'postgres';
import { PhoneSchema, PinSchema } from '../src/shared/schemas.ts';
import { hashPin } from '../src/server/lib/crypto.ts';
import { assertConfirmTarget } from './migrate-pg.mjs';

/**
 * Create the first Owner account, or reset an Owner PIN, in the Supabase Postgres database
 * named by DATABASE_URL. The PIN is only ever read from a hidden interactive prompt.
 */

export interface ParsedOwnerCliArgs {
  help: boolean;
  resetPin: boolean;
  confirmTarget: string;
}

export interface OwnerPinResetRecord {
  phone: string;
  pinHash: string;
  pinSalt: string;
}

export interface FirstOwnerRecord {
  id: string;
  name: string;
  phone: string;
  pinHash: string;
  pinSalt: string;
  createdAt: number;
}

export interface SqlStatement {
  text: string;
  values: Array<string | number>;
}

const BLOCKED_PIN_ENV_VARS = [
  'PIN',
  'OWNER_PIN',
  'VK_PIN',
  'VK_OWNER_PIN',
  'USER_PIN',
  'ADMIN_PIN',
] as const;

export function parseOwnerCliArgs(argv: readonly string[]): ParsedOwnerCliArgs {
  let help = false;
  let resetPin = false;
  let confirmTarget = '';

  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--reset-pin') {
      resetPin = true;
      continue;
    }
    if (arg.startsWith('--confirm-target=')) {
      confirmTarget = arg.slice('--confirm-target='.length).trim().toLowerCase();
      continue;
    }
    if (arg === '--pin' || arg === '-p' || arg.startsWith('--pin=') || arg.startsWith('-p=')) {
      throw new Error(
        'PIN cannot be passed via command arguments. Enter it only at the hidden interactive prompt.'
      );
    }
    if (arg === '--local' || arg === '--remote') {
      throw new Error(
        'The Cloudflare D1 database is no longer used. This script writes to the Postgres database in DATABASE_URL; pass --confirm-target=<database-host> instead.'
      );
    }
    throw new Error(
      `Unsupported argument "${arg}". Only --confirm-target=<database-host>, --reset-pin, or --help is allowed.`
    );
  }

  return { help, resetPin, confirmTarget };
}

export function assertNoEnvPin(env: Readonly<Record<string, string | undefined>>): void {
  for (const key of BLOCKED_PIN_ENV_VARS) {
    const val = env[key];
    if (val !== undefined && val !== '') {
      throw new Error(
        `Environment variable ${key} must not be set. Enter the PIN only at the hidden interactive prompt.`
      );
    }
  }
}

export async function createOwnerRecord(input: {
  name: string;
  phone: string;
  pin: string;
  now?: number;
}): Promise<FirstOwnerRecord> {
  const trimmedName = input.name.trim();
  if (trimmedName.length < 1 || trimmedName.length > 80) {
    throw new Error('Owner name must be between 1 and 80 characters.');
  }

  const parsedPhone = PhoneSchema.safeParse(input.phone);
  if (!parsedPhone.success) {
    throw new Error(parsedPhone.error.issues[0]?.message ?? 'Invalid phone number');
  }

  const parsedPin = PinSchema.safeParse(input.pin);
  if (!parsedPin.success) {
    throw new Error(parsedPin.error.issues[0]?.message ?? 'PIN must be exactly 4 digits');
  }

  const { hash, salt } = await hashPin(parsedPin.data);
  return {
    id: `usr_owner_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
    name: trimmedName,
    phone: parsedPhone.data,
    pinHash: hash,
    pinSalt: salt,
    createdAt: input.now ?? Date.now(),
  };
}

export async function createOwnerPinResetRecord(input: {
  phone: string;
  pin: string;
}): Promise<OwnerPinResetRecord> {
  const parsedPhone = PhoneSchema.safeParse(input.phone);
  if (!parsedPhone.success) {
    throw new Error(parsedPhone.error.issues[0]?.message ?? 'Invalid phone number');
  }

  const parsedPin = PinSchema.safeParse(input.pin);
  if (!parsedPin.success) {
    throw new Error(parsedPin.error.issues[0]?.message ?? 'PIN must be exactly 4 digits');
  }

  const { hash, salt } = await hashPin(parsedPin.data);
  return {
    phone: parsedPhone.data,
    pinHash: hash,
    pinSalt: salt,
  };
}

/** Inserts the Owner only when no Owner exists yet; returns the new id (or no rows). */
export function buildFirstOwnerInsert(record: FirstOwnerRecord): SqlStatement {
  return {
    text: [
      'INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, failed_attempts, locked_until, lockout_count, session_version, is_active, created_at)',
      "SELECT $1::text, $2::text, $3::text, $4::text, $5::text, 'owner', 0, NULL, 0, 0, true, $6::bigint",
      "WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'owner')",
      'RETURNING id',
    ].join('\n'),
    values: [record.id, record.name, record.phone, record.pinHash, record.pinSalt, Math.trunc(record.createdAt)],
  };
}

/** Sets a new PIN, clears lockouts, and signs out every existing session of that Owner. */
export function buildOwnerResetPin(record: OwnerPinResetRecord): SqlStatement {
  return {
    text: [
      'UPDATE users',
      'SET pin_hash = $1::text,',
      '    pin_salt = $2::text,',
      '    failed_attempts = 0,',
      '    locked_until = NULL,',
      '    lockout_count = 0,',
      '    session_version = session_version + 1',
      "WHERE phone = $3::text AND role = 'owner'",
      'RETURNING id',
    ].join('\n'),
    values: [record.pinHash, record.pinSalt, record.phone],
  };
}

export const COUNT_OWNERS: SqlStatement = {
  text: "SELECT COUNT(*)::int AS cnt FROM users WHERE role = 'owner'",
  values: [],
};

export function buildOwnerPhoneCount(phone: string): SqlStatement {
  return {
    text: "SELECT COUNT(*)::int AS cnt FROM users WHERE phone = $1::text AND role = 'owner'",
    values: [phone],
  };
}

function isUniqueViolation(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { code?: unknown }).code === '23505');
}

async function promptVisible(label: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    return await new Promise<string>((resolveLine) => {
      rl.question(label, (answer) => {
        resolveLine(answer);
      });
    });
  } finally {
    rl.close();
  }
}

async function promptHiddenPin(label: string): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new Error('Interactive terminal required so the PIN can be read securely without echoing.');
  }

  return await new Promise<string>((resolvePin, rejectPin) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    const wasRaw = stdin.isRaw;
    let value = '';

    const cleanup = () => {
      stdin.removeListener('data', onData);
      if (stdin.isTTY) {
        stdin.setRawMode(Boolean(wasRaw));
      }
      stdin.pause();
    };

    const onData = (chunk: Buffer | string) => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      if (text.startsWith('\u001b')) {
        return;
      }
      for (const ch of text) {
        if (ch === '\u0003') {
          cleanup();
          stdout.write('\n');
          rejectPin(new Error('Cancelled by user.'));
          return;
        }
        if (ch === '\r' || ch === '\n') {
          cleanup();
          stdout.write('\n');
          resolvePin(value);
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        // Ignore control/escape sequences; accept printable characters for validation
        if (ch >= ' ' && ch !== '\u007f') {
          value += ch;
        }
      }
    };

    stdout.write(label);
    stdin.resume();
    stdin.setRawMode(true);
    stdin.on('data', onData);
  });
}

function printHelp(): void {
  console.log(
    [
      'Create the first Owner or reset an Owner PIN in the VK Infratec Postgres database (DATABASE_URL).',
      '',
      'Usage:',
      '  npm run owner:create -- --confirm-target=<database-host>',
      '  npm run owner:reset-pin -- --confirm-target=<database-host>',
      '',
      'DATABASE_URL must be set (use the Supabase direct or session connection string).',
      '<database-host> must match the hostname in DATABASE_URL, so the target is never a surprise.',
      'Phone and 4-digit PIN are prompted interactively (PIN input is hidden).',
    ].join('\n')
  );
}

async function main(): Promise<void> {
  const { help, resetPin, confirmTarget } = parseOwnerCliArgs(process.argv.slice(2));
  if (help) {
    printHelp();
    return;
  }

  assertNoEnvPin(process.env);

  if (!process.stdin.isTTY) {
    throw new Error('Interactive terminal required so the PIN can be read securely without echoing.');
  }

  const databaseUrl = (process.env.DATABASE_URL ?? '').trim();
  const host = assertConfirmTarget(databaseUrl, confirmTarget);
  console.log(`Target database host: ${host}`);

  const sqlClient = postgres(databaseUrl, { max: 1, prepare: false });
  const run = (stmt: SqlStatement) => sqlClient.unsafe(stmt.text, stmt.values);

  try {
    if (resetPin) {
      const rawPhone = await promptVisible('Existing Owner 10-digit Mobile Phone: ');
      const phoneCheck = PhoneSchema.safeParse(rawPhone);
      if (!phoneCheck.success) {
        throw new Error(phoneCheck.error.issues[0]?.message ?? 'Invalid phone number');
      }

      const matchRows = await run(buildOwnerPhoneCount(phoneCheck.data));
      if (Number(matchRows[0]?.cnt ?? 0) !== 1) {
        throw new Error(`No Owner account found with phone ${phoneCheck.data} on ${host}.`);
      }

      const newPin = await promptHiddenPin('New 4-digit PIN (hidden): ');
      const pinCheck = PinSchema.safeParse(newPin);
      if (!pinCheck.success) {
        throw new Error(pinCheck.error.issues[0]?.message ?? 'PIN must be exactly 4 digits');
      }

      const confirmNewPin = await promptHiddenPin('Confirm new 4-digit PIN (hidden): ');
      if (confirmNewPin !== pinCheck.data) {
        throw new Error('PIN confirmation did not match.');
      }

      const resetRecord = await createOwnerPinResetRecord({ phone: phoneCheck.data, pin: pinCheck.data });
      const updated = await run(buildOwnerResetPin(resetRecord));
      if (updated.length !== 1) {
        throw new Error('PIN was not reset (Owner account not found).');
      }
      console.log(
        `Reset PIN, cleared lockouts, and signed out existing sessions for Owner (${resetRecord.phone}) on ${host}.`
      );
      return;
    }

    const ownerRows = await run(COUNT_OWNERS);
    if (Number(ownerRows[0]?.cnt ?? 0) > 0) {
      throw new Error(
        'An Owner account already exists in this database. Use the Manage tab in the app or "npm run owner:reset-pin".'
      );
    }

    const rawName = await promptVisible('Owner Name [Owner]: ');
    const name = rawName.trim() || 'Owner';

    const rawPhone = await promptVisible('10-digit Mobile Phone: ');
    const phoneCheck = PhoneSchema.safeParse(rawPhone);
    if (!phoneCheck.success) {
      throw new Error(phoneCheck.error.issues[0]?.message ?? 'Invalid phone number');
    }

    const pin = await promptHiddenPin('4-digit PIN (hidden): ');
    const pinCheck = PinSchema.safeParse(pin);
    if (!pinCheck.success) {
      throw new Error(pinCheck.error.issues[0]?.message ?? 'PIN must be exactly 4 digits');
    }

    const confirmPin = await promptHiddenPin('Confirm 4-digit PIN (hidden): ');
    if (confirmPin !== pinCheck.data) {
      throw new Error('PIN confirmation did not match.');
    }

    const record = await createOwnerRecord({ name, phone: phoneCheck.data, pin: pinCheck.data });
    let inserted;
    try {
      inserted = await run(buildFirstOwnerInsert(record));
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new Error('This mobile number is already used by another account.');
      }
      throw err;
    }
    if (inserted.length !== 1) {
      throw new Error('Owner was not created (an Owner account may already exist).');
    }

    console.log(`Created first Owner "${record.name}" (${record.phone}) on ${host}.`);
  } finally {
    await sqlClient.end({ timeout: 5 });
  }
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
