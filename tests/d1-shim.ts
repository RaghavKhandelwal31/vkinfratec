import { DatabaseSync } from 'node:sqlite';

/**
 * Minimal D1-compatible adapter backed by Node's built-in node:sqlite DatabaseSync
 * for fast local API integration testing without network or Wrangler daemon.
 */
export function createMemoryD1(): D1Database {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');

  const wrapPrepared = (sql: string, bindings: unknown[] = []) => {
    const stmt = sqlite.prepare(sql);
    const bindValues = bindings.map((v) => (v === undefined ? null : v)) as Array<string | number | Uint8Array | null>;

    return {
      bind(...nextBindings: unknown[]) {
        return wrapPrepared(sql, nextBindings);
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const row = stmt.get(...bindValues) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName) return (row[colName] ?? null) as T;
        return row as T;
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        const results = stmt.all(...bindValues) as T[];
        return {
          results,
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: results.length,
            rows_written: 0,
            last_row_id: 0,
            changed_db: false,
            changes: 0,
          },
        };
      },
      async raw<T = unknown[]>(): Promise<T[]> {
        stmt.setReturnArrays(true);
        try {
          return stmt.all(...bindValues) as T[];
        } finally {
          stmt.setReturnArrays(false);
        }
      },
      async run(): Promise<D1Result> {
        if (/\breturning\b|^\s*(select|pragma|with)\b/i.test(sql)) {
          const results = stmt.all(...bindValues) as Record<string, unknown>[];
          return {
            results,
            success: true,
            meta: {
              duration: 0,
              size_after: 0,
              rows_read: results.length,
              rows_written: results.length,
              last_row_id: 0,
              changed_db: results.length > 0,
              changes: results.length,
            },
          };
        }
        const info = stmt.run(...bindValues);
        return {
          results: [],
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: 0,
            rows_written: Number(info.changes),
            last_row_id: Number(info.lastInsertRowid),
            changed_db: Number(info.changes) > 0,
            changes: Number(info.changes),
          },
        };
      },
    };
  };

  return {
    prepare(query: string) {
      return wrapPrepared(query) as unknown as D1PreparedStatement;
    },
    async exec(query: string) {
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
    async batch(statements: D1PreparedStatement[]) {
      const out: D1Result[] = [];
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        for (const s of statements) {
          out.push(await s.run());
        }
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        try {
          sqlite.exec('ROLLBACK');
        } catch {
          // ignore if already rolled back
        }
        throw err;
      }
    },
    async dump() {
      return new ArrayBuffer(0);
    },
    withSession() {
      return this as unknown as D1DatabaseSession;
    },
  } as unknown as D1Database;
}

export const INITIAL_SCHEMA_SQL = `
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  pin_hash TEXT NOT NULL,
  pin_salt TEXT NOT NULL,
  role TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  lockout_count INTEGER NOT NULL DEFAULT 0,
  session_version INTEGER NOT NULL DEFAULT 0,
  can_review_others INTEGER NOT NULL DEFAULT 0,
  can_review_salary INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE sites (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE supervisor_sites (
  supervisor_id TEXT NOT NULL REFERENCES users(id),
  site_id TEXT NOT NULL REFERENCES sites(id),
  PRIMARY KEY (supervisor_id, site_id)
);
CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  name_en TEXT NOT NULL,
  name_hi TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 100,
  is_active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE heads (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES categories(id),
  name_en TEXT NOT NULL,
  name_hi TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 100,
  is_active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE transactions (
  id TEXT PRIMARY KEY,
  client_mutation_id TEXT NOT NULL UNIQUE,
  supervisor_id TEXT NOT NULL REFERENCES users(id),
  site_id TEXT NOT NULL REFERENCES sites(id),
  type TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  mode TEXT NOT NULL,
  txn_date TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES categories(id),
  head_id TEXT NOT NULL REFERENCES heads(id),
  details TEXT NOT NULL DEFAULT '',
  receipt_key TEXT,
  received_source TEXT,
  payer_name TEXT,
  verification_status TEXT,
  verified_by TEXT REFERENCES users(id),
  verified_at INTEGER,
  limit_at_save_paise INTEGER NOT NULL DEFAULT 500000,
  is_large_flagged INTEGER NOT NULL DEFAULT 0,
  flag_reason TEXT,
  review_status TEXT NOT NULL DEFAULT 'unreviewed',
  reviewed_by TEXT REFERENCES users(id),
  reviewed_at INTEGER,
  cancelled_at INTEGER,
  cancelled_by TEXT REFERENCES users(id),
  cancel_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  actor_id TEXT NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE correction_requests (
  id TEXT PRIMARY KEY NOT NULL,
  transaction_id TEXT NOT NULL REFERENCES transactions(id),
  requested_by TEXT NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  orig_amount_paise INTEGER NOT NULL,
  new_amount_paise INTEGER,
  orig_type TEXT NOT NULL,
  new_type TEXT,
  orig_site_id TEXT NOT NULL,
  new_site_id TEXT,
  orig_mode TEXT NOT NULL,
  new_mode TEXT,
  reviewed_by TEXT REFERENCES users(id),
  reviewed_at INTEGER,
  review_note TEXT,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_corr_one_pending ON correction_requests(transaction_id) WHERE status = 'pending';
CREATE TABLE cash_handovers (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id),
  supervisor_id TEXT NOT NULL REFERENCES users(id),
  site_id TEXT NOT NULL REFERENCES sites(id),
  amount_paise INTEGER NOT NULL,
  mode TEXT NOT NULL,
  handover_date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  dispute_reason TEXT,
  responded_at INTEGER,
  cancelled_at INTEGER,
  cancelled_by TEXT REFERENCES users(id),
  cancel_reason TEXT,
  transaction_id TEXT UNIQUE REFERENCES transactions(id),
  created_at INTEGER NOT NULL
);
CREATE TABLE cash_counts (
  id TEXT PRIMARY KEY NOT NULL,
  supervisor_id TEXT NOT NULL REFERENCES users(id),
  counted_paise INTEGER NOT NULL,
  expected_paise INTEGER NOT NULL,
  difference_paise INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  count_kind TEXT NOT NULL DEFAULT 'weekly',
  request_id TEXT,
  is_baseline_accepted INTEGER NOT NULL DEFAULT 0,
  accepted_by TEXT REFERENCES users(id),
  accepted_at INTEGER,
  voided_at INTEGER,
  voided_by TEXT REFERENCES users(id),
  void_reason TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE app_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT REFERENCES users(id)
);
CREATE TABLE transaction_reviews (
  id TEXT PRIMARY KEY NOT NULL,
  transaction_id TEXT NOT NULL REFERENCES transactions(id),
  actor_id TEXT NOT NULL REFERENCES users(id),
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  photo_key TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE reviewer_notes (
  id TEXT PRIMARY KEY NOT NULL,
  transaction_id TEXT NOT NULL REFERENCES transactions(id),
  author_id TEXT NOT NULL REFERENCES users(id),
  note TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_reviewer_notes_txn ON reviewer_notes(transaction_id, created_at);
CREATE TABLE cash_count_requests (
  id TEXT PRIMARY KEY NOT NULL,
  supervisor_id TEXT NOT NULL REFERENCES users(id),
  requested_by TEXT NOT NULL REFERENCES users(id),
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  cash_count_id TEXT REFERENCES cash_counts(id),
  requested_at INTEGER NOT NULL,
  submitted_at INTEGER
);
CREATE UNIQUE INDEX idx_count_req_one_pending ON cash_count_requests(supervisor_id) WHERE status = 'pending';
CREATE TABLE salary_payees (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  linked_user_id TEXT REFERENCES users(id),
  is_active INTEGER NOT NULL DEFAULT 1,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_salary_payee_user ON salary_payees(linked_user_id) WHERE linked_user_id IS NOT NULL;
CREATE TABLE salary_payments (
  id TEXT PRIMARY KEY NOT NULL,
  payee_id TEXT NOT NULL REFERENCES salary_payees(id),
  month TEXT NOT NULL,
  kind TEXT NOT NULL,
  method TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  payment_date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  site_id TEXT REFERENCES sites(id),
  proof_photo_key TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  courier_supervisor_id TEXT REFERENCES users(id),
  courier_confirmed_at INTEGER,
  courier_confirmed_by TEXT REFERENCES users(id),
  courier_deposited_at INTEGER,
  courier_deposited_by TEXT REFERENCES users(id),
  deposited_amount_paise INTEGER,
  deposit_slip_key TEXT,
  deposit_mismatch_flag INTEGER NOT NULL DEFAULT 0,
  mismatch_resolved_at INTEGER,
  mismatch_resolved_by TEXT REFERENCES users(id),
  payee_confirmed_at INTEGER,
  payee_confirmed_by TEXT REFERENCES users(id),
  cancelled_at INTEGER,
  cancelled_by TEXT REFERENCES users(id),
  cancel_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`;
