/**
 * Idempotent migration helper: imports Cloudflare D1 JSON table dumps into Supabase Postgres
 * and copies exported receipt photos into the private Supabase Storage bucket.
 *
 * Usage (dry-run first!):
 *   DATABASE_URL="postgres://..." node scripts/migrate-cf-to-supabase.ts --dump-dir ./cf-dump --dry-run
 *   DATABASE_URL="postgres://..." SUPABASE_URL="..." SUPABASE_SERVICE_ROLE_KEY="..." \
 *     node scripts/migrate-cf-to-supabase.ts --dump-dir ./cf-dump --receipts-dir ./r2-dump
 *
 * Never prints phone numbers, PINs, hashes, or signed URLs.
 */
import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';
import { createClient } from '@supabase/supabase-js';

const TABLE_ORDER = [
  'users',
  'sites',
  'supervisor_sites',
  'categories',
  'heads',
  'transactions',
  'audit_logs',
  'correction_requests',
  'cash_handovers',
  'cash_counts',
  'app_settings',
  'transaction_reviews',
  'reviewer_notes',
  'cash_count_requests',
  'salary_payees',
  'salary_payments',
] as const;

const BOOLEAN_COLS = new Set([
  'is_active',
  'can_review_others',
  'can_review_salary',
  'is_large_flagged',
  'is_baseline_accepted',
  'deposit_mismatch_flag',
]);

const MIME_BY_EXT = new Map<string, string>([
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
]);

function argValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

function listFilesRecursive(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full, rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

function normalizeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (v === null || v === undefined) {
      out[k] = null;
    } else if (BOOLEAN_COLS.has(k)) {
      out[k] = v === true || v === 1 || v === '1' || v === 'true';
    } else {
      out[k] = v;
    }
  }
  return out;
}

async function main() {
  const dumpDir = argValue('--dump-dir');
  const receiptsDir = argValue('--receipts-dir');
  const dryRun = process.argv.includes('--dry-run');

  if (!dumpDir) {
    throw new Error('Pass --dump-dir <path containing <table>.json exports from D1>');
  }
  const databaseUrl = (process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? '').trim();
  if (!dryRun && !databaseUrl) {
    throw new Error('DATABASE_URL (or POSTGRES_URL) env var is required');
  }

  const loaded = new Map<string, Array<Record<string, unknown>>>();
  for (const table of TABLE_ORDER) {
    const file = path.join(dumpDir, `${table}.json`);
    if (!fs.existsSync(file)) {
      loaded.set(table, []);
      continue;
    }
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as
      | Array<Record<string, unknown>>
      | Array<{ results?: Array<Record<string, unknown>> }>;
    const rows: Array<Record<string, unknown>> =
      Array.isArray(raw) && raw.length > 0 && raw[0] && 'results' in raw[0]
        ? ((raw[0] as { results?: Array<Record<string, unknown>> }).results ?? [])
        : (raw as Array<Record<string, unknown>>);
    loaded.set(table, rows.map(normalizeRow));
  }

  console.log(dryRun ? '=== DRY RUN: row counts from dump ===' : '=== Importing D1 rows into Postgres ===');
  for (const table of TABLE_ORDER) {
    console.log(`  ${table}: ${loaded.get(table)?.length ?? 0}`);
  }
  if (dryRun) return;

  const sql = postgres(databaseUrl, { prepare: false, max: 1 });
  try {
    await sql.begin(async (tx) => {
      for (const table of TABLE_ORDER) {
        const rows = loaded.get(table) ?? [];
        for (const row of rows) {
          const cols = Object.keys(row);
          if (cols.length === 0) continue;
          const values = cols.map((c) => row[c]);
          const colSql = cols.map((c) => `"${c}"`).join(', ');
          const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
          await tx.unsafe(
            `INSERT INTO "${table}" (${colSql}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`,
            values as Array<string | number | boolean | null>
          );
        }
      }
    });

    console.log('=== Verifying Postgres counts & financial totals ===');
    for (const table of TABLE_ORDER) {
      const countRows = await sql.unsafe<Array<{ count: string }>>(
        `SELECT COUNT(*)::text AS count FROM "${table}"`
      );
      const count = countRows[0]?.count ?? '0';
      console.log(`  ${table}: source=${loaded.get(table)?.length ?? 0} target=${count}`);
    }

    const srcTxns = loaded.get('transactions') ?? [];
    const srcReceived = srcTxns
      .filter((t) => !t.cancelled_at && t.type === 'received')
      .reduce((s, t) => s + Number(t.amount_paise ?? 0), 0);
    const srcPaid = srcTxns
      .filter((t) => !t.cancelled_at && t.type === 'paid')
      .reduce((s, t) => s + Number(t.amount_paise ?? 0), 0);
    const [pgTotals] = await sql<Array<{ rec: string; paid: string }>>`
      SELECT
        COALESCE(SUM(CASE WHEN cancelled_at IS NULL AND type = 'received' THEN amount_paise ELSE 0 END), 0)::text AS rec,
        COALESCE(SUM(CASE WHEN cancelled_at IS NULL AND type = 'paid' THEN amount_paise ELSE 0 END), 0)::text AS paid
      FROM transactions
    `;
    console.log(`  transactions received: source=${srcReceived} target=${pgTotals?.rec}`);
    console.log(`  transactions paid:     source=${srcPaid} target=${pgTotals?.paid}`);
    if (Number(pgTotals?.rec) !== srcReceived || Number(pgTotals?.paid) !== srcPaid) {
      throw new Error('Financial total mismatch after migration! Inspect before switching DNS.');
    }
  } finally {
    await sql.end();
  }

  if (receiptsDir) {
    const supabaseUrl = (process.env.SUPABASE_URL?.trim() || 'https://afqdjmyyajdcfbnegbsf.supabase.co');
    const serviceRoleKey = (
      process.env.SUPABASE_SERVICE_ROLE_KEY ??
      process.env.SUPABASE_SECRET_KEY ??
      ''
    ).trim();
    const bucket = process.env.SUPABASE_STORAGE_BUCKET?.trim() || 'vkinfratec-receipts';
    if (!supabaseUrl || !serviceRoleKey) {
      throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required when --receipts-dir is set');
    }
    const client = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const keys = listFilesRecursive(receiptsDir);
    console.log(`=== Uploading ${keys.length} receipt/slip objects to private bucket ${bucket} ===`);
    let uploaded = 0;
    for (const key of keys) {
      const fullPath = path.join(receiptsDir, key);
      const data = fs.readFileSync(fullPath);
      const contentType = MIME_BY_EXT.get(path.extname(key).toLowerCase()) ?? 'application/octet-stream';
      const { error } = await client.storage.from(bucket).upload(key, data, {
        contentType,
        upsert: true,
        cacheControl: '3600',
      });
      if (error) throw new Error(`Failed uploading ${key}: ${error.message}`);
      uploaded += 1;
    }
    console.log(`  uploaded=${uploaded}/${keys.length}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
