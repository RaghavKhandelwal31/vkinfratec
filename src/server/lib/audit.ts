import { sql } from 'drizzle-orm';
import type { DbOrTx } from '../types';
import { auditLogs } from '../db/schema';

export interface AuditEntry {
  entityType:
    | 'transaction'
    | 'user'
    | 'site'
    | 'category'
    | 'head'
    | 'correction_request'
    | 'cash_handover'
    | 'cash_count'
    | 'cash_count_request'
    | 'app_setting'
    | 'transaction_review'
    | 'reviewer_note'
    | 'salary_payee'
    | 'salary_payment'
    | 'site_machine'
    | 'machine_log'
    | 'fuel_supplier'
    | 'fuel_entry'
    | 'material_entry'
    | 'site_worker'
    | 'attendance'
    | 'work_role';
  entityId: string;
  actorId: string;
  action: string;
  before?: unknown;
  after?: unknown;
}

export async function recordAudit(db: DbOrTx, entry: AuditEntry): Promise<void> {
  await db.insert(auditLogs).values({
    id: `aud_${crypto.randomUUID()}`,
    entityType: entry.entityType,
    entityId: entry.entityId,
    actorId: entry.actorId,
    action: entry.action,
    beforeJson: entry.before !== undefined ? JSON.stringify(entry.before) : null,
    afterJson: entry.after !== undefined ? JSON.stringify(entry.after) : null,
    createdAt: Date.now(),
  });
}

/**
 * Insert an idempotent audit row inside a Postgres transaction so parallel or
 * retried requests record at most one row per (entityType, entityId, action).
 */
export async function insertAuditOnce(
  tx: DbOrTx,
  entry: AuditEntry & { now: number; dedupeAction?: string }
): Promise<void> {
  const dedupeAction = entry.dedupeAction ?? entry.action;
  const beforeJson = entry.before !== undefined ? JSON.stringify(entry.before) : null;
  const afterJson = entry.after !== undefined ? JSON.stringify(entry.after) : null;
  await tx.execute(sql`
    INSERT INTO audit_logs (id, entity_type, entity_id, actor_id, action, before_json, after_json, created_at)
    SELECT ${`aud_${crypto.randomUUID()}`}, ${entry.entityType}, ${entry.entityId}, ${entry.actorId}, ${entry.action}, ${beforeJson}, ${afterJson}, ${entry.now}
    WHERE NOT EXISTS (
      SELECT 1 FROM audit_logs
      WHERE entity_type = ${entry.entityType} AND entity_id = ${entry.entityId} AND action = ${dedupeAction}
    )
  `);
}

const REVIEWER_ACCESS_DEDUPE_MS = 10 * 60 * 1000;

/**
 * Record a reviewer view event in audit_logs, at most once per (actorId, entityType, entityId, action)
 * within a 10-minute window.
 */
export async function recordReviewerAccessOnce(
  db: DbOrTx,
  entry: {
    actorId: string;
    entityType: 'transaction' | 'transaction_review' | 'salary_payee' | 'salary_payment';
    entityId: string;
    action:
      | 'reviewer_view'
      | 'reviewer_view_receipt'
      | 'reviewer_view_photo'
      | 'reviewer_view_proof'
      | 'reviewer_view_deposit_slip';
    item?: Record<string, unknown>;
  }
): Promise<void> {
  const now = Date.now();
  const cutoff = now - REVIEWER_ACCESS_DEDUPE_MS;
  const afterJson = entry.item ? JSON.stringify(entry.item) : null;
  await db.execute(sql`
    INSERT INTO audit_logs (id, entity_type, entity_id, actor_id, action, before_json, after_json, created_at)
    SELECT ${`aud_${crypto.randomUUID()}`}, ${entry.entityType}, ${entry.entityId}, ${entry.actorId}, ${entry.action}, NULL, ${afterJson}, ${now}
    WHERE NOT EXISTS (
      SELECT 1 FROM audit_logs
      WHERE actor_id = ${entry.actorId}
        AND entity_type = ${entry.entityType}
        AND entity_id = ${entry.entityId}
        AND action = ${entry.action}
        AND created_at >= ${cutoff}
    )
  `);
}
