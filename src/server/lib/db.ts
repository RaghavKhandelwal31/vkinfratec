import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../db/schema';
import type { AppDatabase, EnvBindings } from '../types';

let cachedDb: AppDatabase | null = null;
let cachedUrl = '';

export function getDatabase(env: EnvBindings): AppDatabase {
  if (env.DB) return env.DB;
  const connectionString = (
    env.DATABASE_URL ??
    process.env.DATABASE_URL ??
    env.POSTGRES_URL ??
    process.env.POSTGRES_URL ??
    ''
  ).trim();
  if (!connectionString) {
    throw new Error('DATABASE_URL (or POSTGRES_URL) environment variable is required');
  }
  if (!cachedDb || cachedUrl !== connectionString) {
    const client = postgres(connectionString, {
      prepare: false, // required for Supabase Transaction Pooler (PgBouncer)
      max: 5,
      idle_timeout: 20,
      connect_timeout: 15,
    });
    cachedDb = drizzle(client, { schema });
    cachedUrl = connectionString;
  }
  return cachedDb;
}
