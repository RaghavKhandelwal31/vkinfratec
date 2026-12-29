import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type * as schema from './db/schema';
import type { UserRole } from '../shared/schemas';

export type AppDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;
export type AppTx = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];
export type DbOrTx = AppDatabase | AppTx;

export interface ObjectGetResult {
  body: ReadableStream<Uint8Array>;
  contentType: string;
}

export interface ObjectStorage {
  /** Must never overwrite: throws ObjectExistsError (lib/uploads.ts) when the key already exists. */
  put(key: string, data: ArrayBuffer, contentType: string): Promise<void>;
  get(key: string): Promise<ObjectGetResult | null>;
}

export interface EnvBindings {
  SESSION_SECRET?: string;
  DATABASE_URL?: string;
  POSTGRES_URL?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
  SUPABASE_STORAGE_BUCKET?: string;
  // Optional overrides used by local/unit tests
  DB?: AppDatabase;
  STORAGE?: ObjectStorage;
}

export interface SessionUser {
  id: string;
  name: string;
  phone: string;
  role: UserRole;
  canReviewOthers?: boolean;
  canReviewSalary?: boolean;
  workRole?: string | null;
  hasOpsAccess?: boolean;
  hasCashAccess?: boolean;
  cashCountStartAt?: number | null;
}

export interface AppVariables {
  db: AppDatabase;
  storage: ObjectStorage;
  user: SessionUser | null;
}

export type AppEnv = {
  Bindings: EnvBindings;
  Variables: AppVariables;
};
