import type { DrizzleD1Database } from 'drizzle-orm/d1';
import type * as schema from './db/schema';
import type { UserRole } from '../shared/schemas';

export type AppDatabase = DrizzleD1Database<typeof schema>;

export interface EnvBindings {
  DB: D1Database;
  RECEIPTS: R2Bucket;
  ASSETS: Fetcher;
  SESSION_SECRET?: string;
}

export interface SessionUser {
  id: string;
  name: string;
  phone: string;
  role: UserRole;
  canReviewOthers?: boolean;
  canReviewSalary?: boolean;
}

export interface AppVariables {
  db: AppDatabase;
  user: SessionUser | null;
}

export type AppEnv = {
  Bindings: EnvBindings;
  Variables: AppVariables;
};
