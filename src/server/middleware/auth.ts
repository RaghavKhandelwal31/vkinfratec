import type { Context, Next } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { eq } from 'drizzle-orm';
import type { AppEnv, EnvBindings } from '../types';
import { users } from '../db/schema';
import { SESSION_TTL_SECONDS, signSessionToken, verifySessionToken } from '../lib/crypto';

export const SESSION_COOKIE_NAME = 'vk_session';

export function isHttpsRequest(c: Context<AppEnv>): boolean {
  try {
    if (new URL(c.req.url).protocol === 'https:') return true;
  } catch {
    // ignore invalid URL
  }
  return c.req.header('x-forwarded-proto')?.toLowerCase() === 'https';
}

export function setSessionCookie(c: Context<AppEnv>, token: string): void {
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isHttpsRequest(c),
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function getSessionSecret(env: EnvBindings): string {
  const secret = env.SESSION_SECRET?.trim();
  if (!secret || secret.length < 16) {
    throw new Error('SESSION_SECRET binding is missing or too short (min 16 chars)');
  }
  return secret;
}

export async function attachAuth(c: Context<AppEnv>, next: Next): Promise<Response | void> {
  c.set('user', null);
  const token = getCookie(c, SESSION_COOKIE_NAME);
  if (token) {
    try {
      const secret = getSessionSecret(c.env);
      const payload = await verifySessionToken(token, secret);
      if (payload) {
        const db = c.get('db');
        let found: {
          id: string;
          name: string;
          phone: string;
          role: 'owner' | 'supervisor';
          sessionVersion: number;
          canReviewOthers: boolean;
          canReviewSalary: boolean;
          isActive: boolean;
        } | undefined;
        try {
          const rows = await db
            .select({
              id: users.id,
              name: users.name,
              phone: users.phone,
              role: users.role,
              sessionVersion: users.sessionVersion,
              canReviewOthers: users.canReviewOthers,
              canReviewSalary: users.canReviewSalary,
              isActive: users.isActive,
            })
            .from(users)
            .where(eq(users.id, payload.sub))
            .limit(1);
          found = rows[0];
        } catch (err) {
          // Pre-0012 / pre-0013 schema fallback so deploying code before migrations never logs everyone out
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('can_review_salary')) {
            const rows0012 = await db
              .select({
                id: users.id,
                name: users.name,
                phone: users.phone,
                role: users.role,
                sessionVersion: users.sessionVersion,
                canReviewOthers: users.canReviewOthers,
                isActive: users.isActive,
              })
              .from(users)
              .where(eq(users.id, payload.sub))
              .limit(1);
            if (rows0012[0]) {
              found = { ...rows0012[0], canReviewSalary: false };
            }
          } else if (msg.includes('can_review_others')) {
            const legacyRows = await db
              .select({
                id: users.id,
                name: users.name,
                phone: users.phone,
                role: users.role,
                sessionVersion: users.sessionVersion,
                isActive: users.isActive,
              })
              .from(users)
              .where(eq(users.id, payload.sub))
              .limit(1);
            if (legacyRows[0]) {
              found = { ...legacyRows[0], canReviewOthers: false, canReviewSalary: false };
            }
          } else {
            throw err;
          }
        }
        const tokenVersion = payload.sv ?? 0;
        if (found && found.isActive && tokenVersion === found.sessionVersion) {
          const canReviewOthers = found.role === 'supervisor' && Boolean(found.canReviewOthers);
          const canReviewSalary = canReviewOthers && Boolean(found.canReviewSalary);
          c.set('user', {
            id: found.id,
            name: found.name,
            phone: found.phone,
            role: found.role,
            canReviewOthers,
            canReviewSalary,
          });
          if (c.req.path !== '/api/auth/logout' && c.req.path !== '/api/auth/login') {
            const renewedToken = await signSessionToken(
              {
                sub: found.id,
                name: found.name,
                phone: found.phone,
                role: found.role,
                sv: found.sessionVersion,
              },
              secret
            );
            setSessionCookie(c, renewedToken);
          }
        }
      }
    } catch {
      // Invalid token or missing secret leaves user null
    }
  }
  await next();
}

export async function requireAuth(c: Context<AppEnv>, next: Next): Promise<Response | void> {
  if (!c.get('user')) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  await next();
}

export function canViewAll(user: { role: string; canReviewOthers?: boolean } | null | undefined): boolean {
  return Boolean(user && (user.role === 'owner' || user.canReviewOthers));
}

export function canViewSalary(
  user: { role: string; canReviewOthers?: boolean; canReviewSalary?: boolean } | null | undefined
): boolean {
  return Boolean(user && (user.role === 'owner' || (user.canReviewOthers && user.canReviewSalary)));
}

export async function requireOwnerOrReviewer(
  c: Context<AppEnv>,
  next: Next
): Promise<Response | void> {
  const user = c.get('user');
  if (!user) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  if (!canViewAll(user)) {
    return c.json({ error: 'Vikram sir or reviewer access required' }, 403);
  }
  await next();
}

export async function requireOwnerOrSalaryReviewer(
  c: Context<AppEnv>,
  next: Next
): Promise<Response | void> {
  const user = c.get('user');
  if (!user) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  if (!canViewSalary(user)) {
    return c.json({ error: 'Salary review access required' }, 403);
  }
  await next();
}

export async function requireOwner(c: Context<AppEnv>, next: Next): Promise<Response | void> {
  const user = c.get('user');
  if (!user) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  if (user.role !== 'owner') {
    return c.json({ error: 'Vikram sir access required' }, 403);
  }
  await next();
}
