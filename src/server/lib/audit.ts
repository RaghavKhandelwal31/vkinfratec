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
    | 'transaction_review';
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
