import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../src/server/db/schema';
import type { AppDatabase, ObjectStorage } from '../src/server/types';
import { ObjectExistsError } from '../src/server/lib/uploads';

const MIGRATIONS_DIR = resolve(process.cwd(), 'drizzle-pg');
const ALL_MIGRATIONS_SQL = readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(MIGRATIONS_DIR, f), 'utf8'));

export async function createMemoryPg(): Promise<{ client: PGlite; db: AppDatabase }> {
  const client = new PGlite();
  for (const sqlText of ALL_MIGRATIONS_SQL) {
    await client.exec(sqlText);
  }
  const db = drizzle(client, { schema }) as unknown as AppDatabase;
  return { client, db };
}

/** In-memory storage that, like Supabase Storage with upsert:false, refuses to overwrite a key. */
export function createMemoryStorage(): ObjectStorage {
  const store = new Map<string, { data: Uint8Array; contentType: string }>();
  return {
    async put(key: string, data: ArrayBuffer, contentType: string) {
      if (store.has(key)) throw new ObjectExistsError(key);
      store.set(key, {
        data: new Uint8Array(data.slice(0)),
        contentType,
      });
    },
    async get(key: string) {
      const hit = store.get(key);
      if (!hit) return null;
      const copy = hit.data.slice();
      return {
        body: new ReadableStream<Uint8Array>({
          start(ctrl) {
            ctrl.enqueue(copy);
            ctrl.close();
          },
        }),
        contentType: hit.contentType,
      };
    },
  };
}
