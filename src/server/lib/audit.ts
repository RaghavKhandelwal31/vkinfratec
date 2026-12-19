import type { AppDatabase } from '../types';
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
    | 'salary_payment';
  entityId: string;
  actorId: string;
  action: string;
  before?: unknown;
  after?: unknown;
}

export async function recordAudit(db: AppDatabase, entry: AuditEntry): Promise<void> {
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
 * Prepare an idempotent audit insert inside an atomic D1 batch so parallel or
 * retried requests record at most one row per (entityType, entityId, action).
 */
export function prepareAuditOnce(
  d1: D1Database,
  entry: AuditEntry & { now: number; dedupeAction?: string }
): D1PreparedStatement {
  const dedupeAction = entry.dedupeAction ?? entry.action;
  return d1
    .prepare(
      `INSERT INTO audit_logs (id, entity_type, entity_id, actor_id, action, before_json, after_json, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?
       WHERE NOT EXISTS (
         SELECT 1 FROM audit_logs WHERE entity_type = ? AND entity_id = ? AND action = ?
       )`
    )
    .bind(
      `aud_${crypto.randomUUID()}`,
      entry.entityType,
      entry.entityId,
      entry.actorId,
      entry.action,
      entry.before !== undefined ? JSON.stringify(entry.before) : null,
      entry.after !== undefined ? JSON.stringify(entry.after) : null,
      entry.now,
      entry.entityType,
      entry.entityId,
      dedupeAction
    );
}

const REVIEWER_ACCESS_DEDUPE_MS = 10 * 60 * 1000;

/**
 * Record a reviewer view event in audit_logs, at most once per (actorId, entityType, entityId, action)
 * within a 10-minute window.
 */
export async function recordReviewerAccessOnce(
  d1: D1Database,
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
  await d1
    .prepare(
      `INSERT INTO audit_logs (id, entity_type, entity_id, actor_id, action, before_json, after_json, created_at)
       SELECT ?, ?, ?, ?, ?, NULL, ?, ?
       WHERE NOT EXISTS (
         SELECT 1 FROM audit_logs
         WHERE actor_id = ? AND entity_type = ? AND entity_id = ? AND action = ? AND created_at >= ?
       )`
    )
    .bind(
      `aud_${crypto.randomUUID()}`,
      entry.entityType,
      entry.entityId,
      entry.actorId,
      entry.action,
      entry.item ? JSON.stringify(entry.item) : null,
      now,
      entry.actorId,
      entry.entityType,
      entry.entityId,
      entry.action,
      cutoff
    )
    .run();
}
