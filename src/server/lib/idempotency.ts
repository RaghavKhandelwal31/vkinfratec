import { eq } from 'drizzle-orm';
import type { Context } from 'hono';
import type { AppDatabase, AppEnv, AppTx } from '../types';
import { idempotencyKeys } from '../db/schema';
import { PG_UNDEFINED_TABLE, pgErrorCode } from './pgErrors';

/**
 * Clients send a fresh random key with each new create request and reuse it on retries.
 * The server saves the key with the created record id, so a retry after a timeout returns
 * the record that was already saved instead of creating a duplicate.
 */
export const IDEMPOTENCY_HEADER = 'Idempotency-Key';
const KEY_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;

export type IdempotencyScope =
  | 'cash_handover.create'
  | 'cash_count.create'
  | 'salary_payee.create'
  | 'salary_payment.create'
  | 'machine_log.create'
  | 'fuel_entry.create'
  | 'material_entry.create';

export type ReadKeyResult = { ok: true; key: string | null } | { ok: false };

export function readIdempotencyKey(c: Context<AppEnv>): ReadKeyResult {
  const raw = c.req.header(IDEMPOTENCY_HEADER);
  if (raw === undefined) return { ok: true, key: null };
  const key = raw.trim();
  if (!KEY_PATTERN.test(key)) return { ok: false };
  return { ok: true, key };
}

export type PriorUse = { kind: 'none' } | { kind: 'replay'; entityId: string } | { kind: 'conflict' };

/**
 * False while the idempotency_keys table does not exist (code deployed before migration 0007).
 * Creates then fall back to the old behaviour instead of failing.
 */
let keyTableAvailable = true;
let warnedMissingTable = false;

/** Check whether this key was already used, before validating or creating anything. */
export async function findPriorUse(
  db: AppDatabase,
  key: string | null,
  actorId: string,
  scope: IdempotencyScope
): Promise<PriorUse> {
  if (!key) return { kind: 'none' };
  let row: typeof idempotencyKeys.$inferSelect | undefined;
  try {
    row = (await db.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, key)).limit(1))[0];
    keyTableAvailable = true;
  } catch (err) {
    if (pgErrorCode(err) !== PG_UNDEFINED_TABLE) throw err;
    keyTableAvailable = false;
    if (!warnedMissingTable) {
      warnedMissingTable = true;
      console.warn('[idempotency] idempotency_keys table missing; apply drizzle-pg/0007 migration');
    }
    return { kind: 'none' };
  }
  if (!row) return { kind: 'none' };
  if (row.actorId !== actorId || row.scope !== scope) return { kind: 'conflict' };
  return { kind: 'replay', entityId: row.entityId };
}

export type CreateOnceResult = { kind: 'created' } | { kind: 'replay'; entityId: string } | { kind: 'conflict' };

/**
 * Run `create` in one database transaction. When a key is given, the key is claimed first;
 * if a concurrent request with the same key already committed, `create` does not run.
 */
export async function createOnce(
  db: AppDatabase,
  opts: { key: string | null; actorId: string; scope: IdempotencyScope; entityId: string; now: number },
  create: (trx: AppTx) => Promise<void>
): Promise<CreateOnceResult> {
  return db.transaction(async (trx): Promise<CreateOnceResult> => {
    if (opts.key && keyTableAvailable) {
      const claimed = await trx
        .insert(idempotencyKeys)
        .values({
          key: opts.key,
          actorId: opts.actorId,
          scope: opts.scope,
          entityId: opts.entityId,
          createdAt: opts.now,
        })
        .onConflictDoNothing()
        .returning({ key: idempotencyKeys.key });
      if (!claimed[0]) {
        const existing = (
          await trx.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, opts.key)).limit(1)
        )[0];
        if (!existing || existing.actorId !== opts.actorId || existing.scope !== opts.scope) {
          return { kind: 'conflict' };
        }
        return { kind: 'replay', entityId: existing.entityId };
      }
    }
    await create(trx);
    return { kind: 'created' };
  });
}

export const IDEMPOTENCY_CONFLICT_BODY = {
  error: 'This request key was already used for a different request. Please try again.',
  code: 'IDEMPOTENCY_CONFLICT',
} as const;

export const INVALID_IDEMPOTENCY_KEY_BODY = {
  error: 'Invalid Idempotency-Key header',
  code: 'INVALID_IDEMPOTENCY_KEY',
} as const;
