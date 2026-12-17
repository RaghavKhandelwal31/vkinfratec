import type { UserRole } from '../../shared/schemas';

const PBKDF2_ITERATIONS = 100_000;
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 400; // 400 days (browser cookie cap)

export interface SessionTokenPayload {
  sub: string;
  name: string;
  phone: string;
  role: UserRole;
  sv?: number;
  exp: number;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

export async function hashPin(pin: string, existingSalt?: string): Promise<{ hash: string; salt: string }> {
  const saltBytes = existingSalt
    ? fromBase64Url(existingSalt)
    : crypto.getRandomValues(new Uint8Array(16));
  const saltBuffer = new Uint8Array(saltBytes).buffer;
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return {
    hash: toBase64Url(new Uint8Array(bits)),
    salt: existingSalt ?? toBase64Url(saltBytes),
  };
}

export async function verifyPin(pin: string, salt: string, expectedHash: string): Promise<boolean> {
  const { hash } = await hashPin(pin, salt);
  const actualBytes = fromBase64Url(hash);
  const expectedBytes = fromBase64Url(expectedHash);
  return constantTimeEqual(actualBytes, expectedBytes);
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signSessionToken(
  user: Omit<SessionTokenPayload, 'exp'>,
  secret: string,
  nowSec: number = Math.floor(Date.now() / 1000)
): Promise<string> {
  const payload: SessionTokenPayload = {
    ...user,
    exp: nowSec + SESSION_TTL_SECONDS,
  };
  const encodedPayload = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encodedPayload));
  return `${encodedPayload}.${toBase64Url(new Uint8Array(sig))}`;
}

export async function verifySessionToken(
  token: string,
  secret: string,
  nowSec: number = Math.floor(Date.now() / 1000)
): Promise<SessionTokenPayload | null> {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const encodedPayload = token.slice(0, dot);
  const encodedSig = token.slice(dot + 1);
  if (!encodedSig) return null;

  try {
    const key = await importHmacKey(secret);
    const sigBytes = new Uint8Array(fromBase64Url(encodedSig));
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes,
      new TextEncoder().encode(encodedPayload)
    );
    if (!valid) return null;
    const payload = JSON.parse(
      new TextDecoder().decode(fromBase64Url(encodedPayload))
    ) as SessionTokenPayload;
    if (!payload.sub || !payload.role || typeof payload.exp !== 'number') return null;
    if (
      payload.sv !== undefined &&
      (typeof payload.sv !== 'number' || !Number.isInteger(payload.sv) || payload.sv < 0)
    ) {
      return null;
    }
    if (payload.exp <= nowSec) return null;
    return payload;
  } catch {
    return null;
  }
}
