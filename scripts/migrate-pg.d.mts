export interface PgMigrationExecutor {
  /** With readOnly: true (dry run) the executor must not create or change anything. */
  getApplied(options?: { readOnly?: boolean }): Promise<string[]>;
  /** Preferred: runs the file and records it in schema_migrations in one transaction. */
  applyMigration?(filename: string, sqlText: string, appliedAt: number): Promise<void>;
  /** Older two-step form, used only when applyMigration is not provided. */
  exec?(sqlText: string): Promise<void>;
  recordApplied?(filename: string, appliedAt: number): Promise<void>;
}
export interface RunPgMigrationsOptions {
  dirPath?: string;
  dryRun?: boolean;
  executor: PgMigrationExecutor;
  log?: (msg: string) => void;
}
export const SCHEMA_MIGRATIONS_DDL: string;
export function parseDatabaseHost(databaseUrl: string): string;
export function parseMigrateArgs(argv: string[]): { dryRun: boolean; confirmTarget: string };
export function assertConfirmTarget(databaseUrl: string, confirmTarget: string): string;
export function listMigrationFiles(dirPath: string): string[];
export function runPgMigrations(
  options: RunPgMigrationsOptions
): Promise<{ applied: string[]; pending: string[] }>;
