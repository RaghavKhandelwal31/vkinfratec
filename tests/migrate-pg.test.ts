import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  assertConfirmTarget,
  listMigrationFiles,
  parseDatabaseHost,
  runPgMigrations,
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
        await client.exec(`
          CREATE TABLE IF NOT EXISTS schema_migrations (
            filename text PRIMARY KEY,
            applied_at bigint NOT NULL
          )
        `);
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
  });
});
