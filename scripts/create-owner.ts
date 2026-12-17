import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PhoneSchema, PinSchema } from '../src/shared/schemas.ts';
import { hashPin } from '../src/server/lib/crypto.ts';

export type DbTarget = 'local' | 'remote';

export interface ParsedOwnerCliArgs {
  target: DbTarget;
  help: boolean;
  resetPin: boolean;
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

const DB_NAME = 'vkinfratec-db';
const BLOCKED_PIN_ENV_VARS = [
  'PIN',
  'OWNER_PIN',
  'VK_PIN',
  'VK_OWNER_PIN',
  'USER_PIN',
  'ADMIN_PIN',
] as const;

export function parseOwnerCliArgs(argv: readonly string[]): ParsedOwnerCliArgs {
  let seenLocal = false;
  let seenRemote = false;
  let help = false;
  let resetPin = false;

  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--local') {
      seenLocal = true;
      continue;
    }
    if (arg === '--remote') {
      seenRemote = true;
      continue;
    }
    if (arg === '--reset-pin') {
      resetPin = true;
      continue;
    }
    if (
      arg === '--pin' ||
      arg === '-p' ||
      arg.startsWith('--pin=') ||
      arg.startsWith('-p=')
    ) {
      throw new Error(
        'PIN cannot be passed via command arguments. Enter it only at the hidden interactive prompt.'
      );
    }
    throw new Error(
      `Unsupported argument "${arg}". Only --local (default), --remote, --reset-pin, or --help is allowed.`
    );
  }

  if (seenLocal && seenRemote) {
    throw new Error('Cannot specify both --local and --remote.');
  }

  return {
    target: seenRemote ? 'remote' : 'local',
    help,
    resetPin,
  };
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

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function buildFirstOwnerInsertSql(record: FirstOwnerRecord): string {
  return [
    'INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, failed_attempts, locked_until, is_active, created_at)',
    `SELECT ${sqlLiteral(record.id)}, ${sqlLiteral(record.name)}, ${sqlLiteral(record.phone)}, ${sqlLiteral(record.pinHash)}, ${sqlLiteral(record.pinSalt)}, 'owner', 0, NULL, 1, ${Math.trunc(record.createdAt)}`,
    "WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'owner');",
  ].join('\n');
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

export function buildOwnerResetPinSql(record: OwnerPinResetRecord): string {
  return [
    'UPDATE users',
    `SET pin_hash = ${sqlLiteral(record.pinHash)},`,
    `    pin_salt = ${sqlLiteral(record.pinSalt)},`,
    '    failed_attempts = 0,',
    '    locked_until = NULL,',
    '    lockout_count = 0,',
    '    session_version = session_version + 1',
    `WHERE phone = ${sqlLiteral(record.phone)}`,
    "  AND role = 'owner';",
  ].join('\n');
}

export function buildWranglerD1Args(
  target: DbTarget,
  mode: { command: string } | { file: string },
  json = false
): string[] {
  const args = ['d1', 'execute', DB_NAME, target === 'remote' ? '--remote' : '--local', '--yes'];
  if (json) {
    args.push('--json');
  }
  if ('command' in mode) {
    args.push('--command', mode.command);
  } else {
    args.push('--file', mode.file);
  }
  return args;
}

function resolveWranglerBin(): string {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  return resolve(scriptDir, '..', 'node_modules', 'wrangler', 'bin', 'wrangler.js');
}

export function extractWranglerError(err: unknown): string {
  if (err && typeof err === 'object') {
    const parts: string[] = [];
    if ('stderr' in err && typeof err.stderr === 'string' && err.stderr.trim()) {
      parts.push(err.stderr.trim());
    }
    if ('stdout' in err && typeof err.stdout === 'string' && err.stdout.trim()) {
      const stdoutText = err.stdout.trim();
      try {
        const parsed = JSON.parse(stdoutText) as { error?: { text?: string } };
        if (parsed?.error?.text) {
          parts.push(parsed.error.text);
        } else {
          parts.push(stdoutText);
        }
      } catch {
        parts.push(stdoutText);
      }
    }
    if (parts.length > 0) {
      return parts.join('\n');
    }
  }
  return err instanceof Error ? err.message : String(err);
}

function runWranglerD1(
  target: DbTarget,
  mode: { command: string } | { file: string },
  json = false
): string {
  const wranglerBin = resolveWranglerBin();
  const args = buildWranglerD1Args(target, mode, json);
  try {
    return execFileSync(process.execPath, [wranglerBin, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const detail = extractWranglerError(err);
    if (detail.includes('no such table: users')) {
      const migrateScript = target === 'remote' ? 'npm run db:migrate:remote' : 'npm run db:migrate:local';
      throw new Error(`Database schema is not initialized yet. Run "${migrateScript}" first.`);
    }
    throw new Error(`Wrangler D1 command failed: ${detail}`);
  }
}

function queryCount(target: DbTarget, sql: string): number {
  const raw = runWranglerD1(target, { command: sql }, true);
  const parsed = JSON.parse(raw) as Array<{ results?: Array<{ cnt?: number | string }> }>;
  const cnt = parsed[0]?.results?.[0]?.cnt ?? 0;
  return Number(cnt);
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
      'Create the first Owner or reset an Owner PIN in VK Infratec D1.',
      '',
      'Usage:',
      '  npm run owner:create                 Create first Owner in local D1 (default)',
      '  npm run owner:create -- --remote     Create first Owner in remote D1 (requires confirmation)',
      '  npm run owner:reset-pin              Reset existing Owner PIN in local D1 (default)',
      '  npm run owner:reset-pin -- --remote  Reset existing Owner PIN in remote D1 (requires confirmation)',
      '',
      'Note: Phone and 4-digit PIN are prompted interactively (PIN input is hidden).',
    ].join('\n')
  );
}

function executeSqlFile(target: DbTarget, sql: string): void {
  const tmpSqlPath = join(tmpdir(), `vk-owner-${randomUUID()}.sql`);
  try {
    writeFileSync(tmpSqlPath, sql, { encoding: 'utf8', mode: 0o600 });
    try {
      chmodSync(tmpSqlPath, 0o600);
    } catch {
      // Best-effort on Windows
    }
    runWranglerD1(target, { file: tmpSqlPath }, false);
  } finally {
    try {
      unlinkSync(tmpSqlPath);
    } catch {
      // Ignore cleanup error if file was not written
    }
  }
}

async function main(): Promise<void> {
  const { target, help, resetPin } = parseOwnerCliArgs(process.argv.slice(2));
  if (help) {
    printHelp();
    return;
  }

  assertNoEnvPin(process.env);

  if (!process.stdin.isTTY) {
    throw new Error('Interactive terminal required so the PIN can be read securely without echoing.');
  }

  console.log(`Target database: ${DB_NAME} (${target === 'remote' ? 'REMOTE' : 'LOCAL'})`);

  if (target === 'remote') {
    const confirmRemote = (
      await promptVisible(
        `WARNING: You chose the REMOTE production database (${DB_NAME}). Type "remote" to continue: `
      )
    ).trim();
    if (confirmRemote !== 'remote') {
      throw new Error('Aborted remote owner operation.');
    }
  }

  if (resetPin) {
    const rawPhone = await promptVisible('Existing Owner 10-digit Mobile Phone: ');
    const phoneCheck = PhoneSchema.safeParse(rawPhone);
    if (!phoneCheck.success) {
      throw new Error(phoneCheck.error.issues[0]?.message ?? 'Invalid phone number');
    }

    const ownerMatch = queryCount(
      target,
      `SELECT COUNT(*) AS cnt FROM users WHERE phone = ${sqlLiteral(phoneCheck.data)} AND role = 'owner'`
    );
    if (ownerMatch !== 1) {
      throw new Error(`No Owner account found with phone ${phoneCheck.data} in ${target} D1.`);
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

    const resetRecord = await createOwnerPinResetRecord({
      phone: phoneCheck.data,
      pin: pinCheck.data,
    });
    executeSqlFile(target, buildOwnerResetPinSql(resetRecord));
    console.log(
      `Reset PIN, cleared lockouts, and signed out existing sessions for Owner (${resetRecord.phone}) in ${target} D1 (${DB_NAME}).`
    );
    return;
  }

  const existingOwners = queryCount(target, "SELECT COUNT(*) AS cnt FROM users WHERE role = 'owner'");
  if (existingOwners > 0) {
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
  executeSqlFile(target, buildFirstOwnerInsertSql(record));

  const matchingOwners = queryCount(
    target,
    `SELECT COUNT(*) AS cnt FROM users WHERE id = ${sqlLiteral(record.id)} AND role = 'owner'`
  );
  if (matchingOwners !== 1) {
    throw new Error('Owner was not created (an Owner account may already exist).');
  }

  console.log(`Created first Owner "${record.name}" (${record.phone}) in ${target} D1 (${DB_NAME}).`);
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
