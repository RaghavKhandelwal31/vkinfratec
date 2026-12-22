import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../src/server/db/schema';
import type { AppDatabase, ObjectStorage } from '../src/server/types';

const INIT_SQL = readFileSync(resolve(process.cwd(), 'drizzle-pg', '0000_init.sql'), 'utf8');

export async function createMemoryPg(): Promise<{ client: PGlite; db: AppDatabase }> {
  const client = new PGlite();
  await client.exec(INIT_SQL);
  const db = drizzle(client, { schema }) as unknown as AppDatabase;
  return { client, db };
}

export function createMemoryStorage(): ObjectStorage {
  const store = new Map<string, { data: Uint8Array; contentType: string }>();
  return {
    async put(key: string, data: ArrayBuffer, contentType: string) {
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
