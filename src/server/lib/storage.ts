import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { EnvBindings, ObjectStorage } from '../types';
import { ObjectExistsError } from './uploads';

export const DEFAULT_STORAGE_BUCKET = 'vkinfratec-receipts';

let cachedClient: SupabaseClient | null = null;
let cachedKey = '';

function getSupabaseClient(url: string, serviceRoleKey: string): SupabaseClient {
  const key = `${url}|${serviceRoleKey}`;
  if (!cachedClient || cachedKey !== key) {
    cachedClient = createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    cachedKey = key;
  }
  return cachedClient;
}

/** Supabase Storage reports an existing object (upsert:false) as HTTP 409 / "Duplicate". */
export function isStorageDuplicateError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { status?: unknown; statusCode?: unknown; error?: unknown; message?: unknown };
  if (e.status === 409 || String(e.statusCode ?? '') === '409') return true;
  if (typeof e.error === 'string' && e.error.toLowerCase() === 'duplicate') return true;
  return typeof e.message === 'string' && e.message.toLowerCase().includes('already exists');
}

export function createSupabaseStorage(env: EnvBindings): ObjectStorage {
  const url = (env.SUPABASE_URL ?? process.env.SUPABASE_URL ?? '').trim();
  const serviceRoleKey = (
    env.SUPABASE_SERVICE_ROLE_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY ??
    env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_SECRET_KEY ??
    ''
  ).trim();
  const bucket = (
    env.SUPABASE_STORAGE_BUCKET ??
    process.env.SUPABASE_STORAGE_BUCKET ??
    DEFAULT_STORAGE_BUCKET
  ).trim();

  if (!url || !serviceRoleKey) {
    throw new Error(
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY) are required for receipt storage'
    );
  }

  const client = getSupabaseClient(url, serviceRoleKey);

  return {
    async put(key: string, data: ArrayBuffer, contentType: string): Promise<void> {
      const { error } = await client.storage.from(bucket).upload(key, new Uint8Array(data), {
        contentType,
        upsert: false,
        cacheControl: '3600',
      });
      if (error) {
        if (isStorageDuplicateError(error)) {
          throw new ObjectExistsError(key);
        }
        throw new Error(`Storage upload failed: ${error.message}`);
      }
    },
    async get(key: string) {
      const { data, error } = await client.storage.from(bucket).download(key);
      if (error || !data) {
        if (error) {
          console.error('[storage] download failed:', error.message);
        }
        return null;
      }
      const contentType = data.type || 'application/octet-stream';
      return {
        body: data.stream() as ReadableStream<Uint8Array>,
        contentType,
      };
    },
  };
}
