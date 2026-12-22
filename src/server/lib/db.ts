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
      prepare: false, // required for Supabase Transaction Pooler (Supavisor :6543)
      fetch_types: false, // avoid extra pg_type round-trips through pooler
      max_pipeline: 1, // Supavisor transaction mode stalls when queries are pipelined
      max: 2, // small per-isolate pool; serverless isolates share via Fluid Compute
      idle_timeout: 10,
      connect_timeout: 10,
      max_lifetime: 300,
    });
    cachedDb = drizzle(client, { schema });
    cachedUrl = connectionString;
  }
  return cachedDb;
}
