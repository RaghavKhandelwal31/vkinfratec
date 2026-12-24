export interface PgMigrationExecutor {
  getApplied(): Promise<string[]>;
  exec(sqlText: string): Promise<void>;
  recordApplied(filename: string, appliedAt: number): Promise<void>;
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
