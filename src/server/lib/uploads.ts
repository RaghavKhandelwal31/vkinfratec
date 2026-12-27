import type { Context } from 'hono';
import type { AppEnv, ObjectStorage } from '../types';
import { normalizeDeclaredImageType, sniffImageType, type SniffedImage } from './imageMagic';

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/** Thrown by ObjectStorage.put when the key already exists (Supabase Storage upsert:false). */
export class ObjectExistsError extends Error {
  constructor(key: string) {
    super(`Object already exists: ${key}`);
    this.name = 'ObjectExistsError';
  }
}

export interface ValidImage {
  ok: true;
  bytes: ArrayBuffer;
  contentType: SniffedImage['contentType'];
  ext: SniffedImage['ext'];
}

export interface InvalidImage {
  ok: false;
  error: string;
}

/** Check declared type, size, and magic bytes of an uploaded image. */
export function validateImageBytes(
  declaredContentType: string,
  bytes: ArrayBuffer,
  label: string,
  maxBytes: number = MAX_IMAGE_BYTES
): ValidImage | InvalidImage {
  const declaredType = normalizeDeclaredImageType(declaredContentType);
  if (!declaredType) {
    return { ok: false, error: `${label} must be a JPEG, PNG, or WebP image` };
  }
  if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) {
    return { ok: false, error: `${label} image must be under 2 MB` };
  }
  const sniffed = sniffImageType(bytes);
  if (!sniffed || sniffed.contentType !== declaredType) {
    return {
      ok: false,
      error: 'Invalid image file content; only real JPEG, PNG, or WebP images are allowed',
    };
  }
  return { ok: true, bytes, contentType: sniffed.contentType, ext: sniffed.ext };
}

/**
 * Read an image from either a raw request body (Content-Type: image/*)
 * or a multipart form with a `file` field.
 */
export async function readImageFromRequest(
  c: Context<AppEnv>,
  label: string,
  maxBytes: number = MAX_IMAGE_BYTES
): Promise<ValidImage | InvalidImage> {
  const contentType = c.req.header('content-type') ?? '';
  if (contentType.toLowerCase().startsWith('multipart/form-data')) {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get('file');
    if (!file || typeof file === 'string') {
      return { ok: false, error: `${label} photo file is required` };
    }
    return validateImageBytes(file.type || '', await file.arrayBuffer(), label, maxBytes);
  }
  return validateImageBytes(contentType, await c.req.arrayBuffer(), label, maxBytes);
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Storage key that includes a hash of the file content. The same photo always gets the
 * same key, so a retried upload is recognised; a different photo never overwrites an old one.
 */
export async function contentAddressedKey(base: string, bytes: ArrayBuffer, ext: string): Promise<string> {
  const hash = (await sha256Hex(bytes)).slice(0, 32);
  return `${base}-${hash}.${ext}`;
}

/**
 * Upload to a content-addressed key. If the key already exists, the stored file has
 * identical content (same hash), so the upload is treated as already done.
 */
export async function putObjectOnce(
  storage: ObjectStorage,
  key: string,
  bytes: ArrayBuffer,
  contentType: string
): Promise<void> {
  try {
    await storage.put(key, bytes, contentType);
  } catch (err) {
    if (err instanceof ObjectExistsError) return;
    throw err;
  }
}
