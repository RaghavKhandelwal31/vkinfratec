import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  assertConfirmTarget,
  listMigrationFiles,
  parseDatabaseHost,
  runPgMigrations,
  SCHEMA_MIGRATIONS_DDL,
} from '../scripts/migrate-pg.mjs';

describe('Postgres migration runner (scripts/migrate-pg.mjs)', () => {
  let pg: PGlite;

  beforeEach(() => {
    pg = new PGlite();
  });

  afterEach(async () => {
    await pg.close();
  });

  function makeExecutor(client: PGlite) {
    return {
      async getApplied() {
        await client.exec(SCHEMA_MIGRATIONS_DDL);
        const res = await client.query<{ filename: string }>('SELECT filename FROM schema_migrations ORDER BY filename');
        return res.rows.map((r) => r.filename);
      },
      async exec(sqlText: string) {
        await client.exec(sqlText);
      },
      async recordApplied(filename: string, appliedAt: number) {
        await client.query(
          'INSERT INTO schema_migrations (filename, applied_at) VALUES ($1, $2) ON CONFLICT (filename) DO NOTHING',
          [filename, appliedAt]
        );
      },
    };
  }

  it('refuses missing or mismatched --confirm-target hosts', () => {
    const url = 'postgresql://user:pass@aws-0-ap-south-1.pooler.supabase.com:6543/postgres';
    expect(parseDatabaseHost(url)).toBe('aws-0-ap-south-1.pooler.supabase.com');
    expect(() => assertConfirmTarget(url, '')).toThrow(/confirm-target/);
    expect(() => assertConfirmTarget(url, 'wrong.host.example')).toThrow(/does not match/);
    expect(assertConfirmTarget(url, 'aws-0-ap-south-1.pooler.supabase.com')).toBe(
      'aws-0-ap-south-1.pooler.supabase.com'
    );
  });

  it('prints pending files on --dry-run without modifying tables, then applies sequentially and stays idempotent', async () => {
    const dirPath = resolve(process.cwd(), 'drizzle-pg');
    const expectedFiles = listMigrationFiles(dirPath);
    expect(expectedFiles.length).toBeGreaterThanOrEqual(5);

    const logs: string[] = [];
    const executor = makeExecutor(pg);

    const dry = await runPgMigrations({ dirPath, dryRun: true, executor, log: (m) => logs.push(m) });
    expect(dry.pending).toEqual(expectedFiles);
    expect(dry.applied).toEqual([]);
    const beforeTables = await pg.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = 'users'"
    );
    expect(beforeTables.rows.length).toBe(0);

    const first = await runPgMigrations({ dirPath, dryRun: false, executor, log: () => undefined });
    expect(first.applied).toEqual(expectedFiles);
    const afterTables = await pg.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = 'users'"
    );
    expect(afterTables.rows.length).toBe(1);

    const second = await runPgMigrations({ dirPath, dryRun: false, executor, log: () => undefined });
    expect(second.pending).toEqual([]);
    expect(second.applied).toEqual([]);

    const rlsRes = await pg.query<{ relrowsecurity: boolean }>(
      "SELECT relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'schema_migrations'"
    );
    expect(rlsRes.rows[0]?.relrowsecurity).toBe(true);
  });

  it('keeps dry runs read-only and records each file in the same transaction that applies it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vk-migrate-'));
    try {
      writeFileSync(join(dir, '0001_ok.sql'), 'CREATE TABLE first_table (id int PRIMARY KEY);');
      writeFileSync(join(dir, '0002_broken.sql'), 'CREATE TABLE second_table (id int); SELECT * FROM no_such_table;');

      // Mirrors the executor used by main() in scripts/migrate-pg.mjs
      const executor = {
        async getApplied({ readOnly = false }: { readOnly?: boolean } = {}) {
          if (readOnly) {
            const exists = await pg.query<{ ok: boolean }>("SELECT to_regclass('public.schema_migrations') IS NOT NULL AS ok");
            if (!exists.rows[0]?.ok) return [];
          } else {
            await pg.exec(SCHEMA_MIGRATIONS_DDL);
          }
          const res = await pg.query<{ filename: string }>('SELECT filename FROM schema_migrations ORDER BY filename');
          return res.rows.map((r) => r.filename);
        },
        async applyMigration(filename: string, sqlText: string, appliedAt: number) {
          await pg.transaction(async (tx) => {
            await tx.exec(sqlText);
            await tx.query('INSERT INTO schema_migrations (filename, applied_at) VALUES ($1, $2)', [filename, appliedAt]);
          });
        },
      };

      const dry = await runPgMigrations({ dirPath: dir, dryRun: true, executor, log: () => undefined });
      expect(dry.pending).toEqual(['0001_ok.sql', '0002_broken.sql']);
      const afterDry = await pg.query("SELECT to_regclass('public.schema_migrations') AS t");
      expect((afterDry.rows[0] as { t: string | null }).t).toBeNull();

      await expect(runPgMigrations({ dirPath: dir, dryRun: false, executor, log: () => undefined })).rejects.toThrow();
      const recorded = await pg.query<{ filename: string }>('SELECT filename FROM schema_migrations ORDER BY filename');
      expect(recorded.rows.map((r) => r.filename)).toEqual(['0001_ok.sql']);
      const second = await pg.query("SELECT to_regclass('public.second_table') AS t");
      expect((second.rows[0] as { t: string | null }).t).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
