import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import postgres from 'postgres';

/**
 * Parse the hostname of a Postgres connection URL safely without ever printing the URL or password.
 */
export function parseDatabaseHost(databaseUrl) {
  if (!databaseUrl || typeof databaseUrl !== 'string') {
    throw new Error('DATABASE_URL is required');
  }
  let parsed;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL is not a valid URL');
  }
  if (!parsed.hostname) {
    throw new Error('DATABASE_URL is missing a hostname');
  }
  return parsed.hostname.toLowerCase();
}

export function parseMigrateArgs(argv) {
  let dryRun = false;
  let confirmTarget = '';
  for (const arg of argv) {
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg.startsWith('--confirm-target=')) {
      confirmTarget = arg.slice('--confirm-target='.length).trim().toLowerCase();
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }
  return { dryRun, confirmTarget };
}

export function assertConfirmTarget(databaseUrl, confirmTarget) {
  const host = parseDatabaseHost(databaseUrl);
  if (!confirmTarget) {
    throw new Error(`Refusing to migrate: pass --confirm-target=${host}`);
  }
  if (confirmTarget !== host) {
    throw new Error(`Refusing to migrate: --confirm-target=${confirmTarget} does not match database host ${host}`);
  }
  return host;
}

export const SCHEMA_MIGRATIONS_DDL = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    filename text PRIMARY KEY,
    applied_at bigint NOT NULL
  );
  ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;
`;

export function listMigrationFiles(dirPath) {
  return readdirSync(dirPath)
    .filter((f) => f.endsWith('.sql'))
    .sort();
}

/**
 * Run pending drizzle-pg/*.sql migrations through an executor interface:
 *   getApplied({ readOnly }): returns string[] of filenames already in schema_migrations
 *     (with readOnly: true it must not create anything)
 *   applyMigration(filename, sqlText, appliedAt): runs the file AND records it in one transaction
 *   exec(sqlText) + recordApplied(filename, appliedAt): older two-step form, used when
 *     applyMigration is missing
 */
export async function runPgMigrations({
  dirPath = resolve(process.cwd(), 'drizzle-pg'),
  dryRun = false,
  executor,
  log = (msg) => console.log(msg),
}) {
  const files = listMigrationFiles(dirPath);
  const applied = new Set(await executor.getApplied({ readOnly: dryRun }));
  const pending = files.filter((f) => !applied.has(f));

  if (pending.length === 0) {
    log('No pending Postgres migrations.');
    return { applied: [], pending: [] };
  }

  log(`Pending Postgres migrations (${pending.length}):`);
  for (const file of pending) {
    log(`  - ${file}`);
  }

  if (dryRun) {
    log('Dry run complete; no changes applied.');
    return { applied: [], pending };
  }

  const appliedNow = [];
  for (const file of pending) {
    const sqlText = readFileSync(resolve(dirPath, file), 'utf8');
    if (typeof executor.applyMigration === 'function') {
      // The file and its schema_migrations row commit together: a crash can never leave an
      // applied file unrecorded (which would make the next run fail on CREATE TABLE).
      await executor.applyMigration(file, sqlText, Date.now());
    } else {
      await executor.exec(sqlText);
      await executor.recordApplied(file, Date.now());
    }
    appliedNow.push(file);
    log(`Applied: ${file}`);
  }

  return { applied: appliedNow, pending };
}

async function main() {
  const { dryRun, confirmTarget } = parseMigrateArgs(process.argv.slice(2));
  const databaseUrl = (process.env.DATABASE_URL ?? '').trim();
  const host = parseDatabaseHost(databaseUrl);

  if (!dryRun) {
    assertConfirmTarget(databaseUrl, confirmTarget);
  } else if (confirmTarget && confirmTarget !== host) {
    throw new Error(`--confirm-target=${confirmTarget} does not match database host ${host}`);
  }

  const sqlClient = postgres(databaseUrl, { max: 1, prepare: false });
  try {
    const executor = {
      async getApplied({ readOnly = false } = {}) {
        if (readOnly) {
          // Dry run: never create schema_migrations; a missing table means nothing is applied yet
          const exists = await sqlClient.unsafe("SELECT to_regclass('public.schema_migrations') IS NOT NULL AS ok");
          if (!exists[0]?.ok) return [];
        } else {
          await sqlClient.unsafe(SCHEMA_MIGRATIONS_DDL);
        }
        const rows = await sqlClient.unsafe('SELECT filename FROM schema_migrations ORDER BY filename');
        return rows.map((r) => String(r.filename));
      },
      async applyMigration(filename, sqlText, appliedAt) {
        await sqlClient.begin(async (tx) => {
          await tx.unsafe(sqlText);
          await tx.unsafe(
            'INSERT INTO schema_migrations (filename, applied_at) VALUES ($1, $2) ON CONFLICT (filename) DO NOTHING',
            [filename, appliedAt]
          );
        });
      },
    };
    await runPgMigrations({ dryRun, executor });
  } finally {
    await sqlClient.end({ timeout: 5 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
