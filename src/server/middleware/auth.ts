import type { Context, Next } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { and, eq, isNull, lt, or } from 'drizzle-orm';
import type { AppEnv, EnvBindings } from '../types';
import { users } from '../db/schema';
import { SESSION_TTL_SECONDS, signSessionToken, verifySessionToken } from '../lib/crypto';

export const SESSION_COOKIE_NAME = 'vk_session';
const LAST_SEEN_THROTTLE_MS = 10 * 60 * 1000;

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

export function getSessionSecret(env?: EnvBindings): string {
  const secret = (env?.SESSION_SECRET ?? process.env.SESSION_SECRET ?? '').trim();
  if (!secret || secret.length < 32) {
    throw new Error('SESSION_SECRET binding is missing or too short (min 32 chars)');
  }
  return secret;
}

export async function attachAuth(c: Context<AppEnv>, next: Next): Promise<Response | void> {
  c.set('user', null);
  if (c.req.path === '/api/health') {
    await next();
    return;
  }
  const token = getCookie(c, SESSION_COOKIE_NAME);
  if (token) {
    let payload: Awaited<ReturnType<typeof verifySessionToken>> = null;
    let secret = '';
    try {
      secret = getSessionSecret(c.env);
      payload = await verifySessionToken(token, secret);
    } catch {
      payload = null;
    }

    if (payload) {
      let found:
        | {
            id: string;
            name: string;
            phone: string;
            role: 'owner' | 'supervisor';
            sessionVersion: number;
            canReviewOthers: boolean;
            canReviewSalary: boolean;
            workRole: string | null;
            hasOpsAccess: boolean;
            hasCashAccess: boolean;
            cashCountStartAt: number | null;
            lastSeenAt: number | null;
            isActive: boolean;
          }
        | undefined;
      try {
        const db = c.get('db');
        const rows = await db
          .select({
            id: users.id,
            name: users.name,
            phone: users.phone,
            role: users.role,
            sessionVersion: users.sessionVersion,
            canReviewOthers: users.canReviewOthers,
            canReviewSalary: users.canReviewSalary,
            workRole: users.workRole,
            hasOpsAccess: users.hasOpsAccess,
            hasCashAccess: users.hasCashAccess,
            cashCountStartAt: users.cashCountStartAt,
            lastSeenAt: users.lastSeenAt,
            isActive: users.isActive,
          })
          .from(users)
          .where(eq(users.id, payload.sub))
          .limit(1);
        found = rows[0];
      } catch (err) {
        console.error('[auth] database lookup failed:', err instanceof Error ? err.message : 'unknown error');
        return c.json({ error: 'Database temporarily unavailable. Please try again.' }, 503);
      }

      const tokenVersion = payload.sv ?? 0;
      if (found && found.isActive && tokenVersion === found.sessionVersion) {
        // Viewer access covers everyone's cash, so it only applies while the person's own Cash access is on
        // (the Manage screen hides the Viewer switch when Cash is off).
        const canReviewOthers =
          found.role === 'supervisor' && Boolean(found.canReviewOthers) && found.hasCashAccess !== false;
        const canReviewSalary = canReviewOthers && Boolean(found.canReviewSalary);
        c.set('user', {
          id: found.id,
          name: found.name,
          phone: found.phone,
          role: found.role,
          canReviewOthers,
          canReviewSalary,
          workRole: found.workRole ?? null,
          hasOpsAccess: found.role === 'owner' ? true : Boolean(found.hasOpsAccess),
          hasCashAccess: found.role === 'owner' ? true : Boolean(found.hasCashAccess),
          cashCountStartAt: found.role === 'owner' ? null : (found.cashCountStartAt ?? null),
        });
        // Throttled last_seen_at update (at most once per 10 min per user); awaited so serverless runtimes don't drop it
        const now = Date.now();
        const cutoff = now - LAST_SEEN_THROTTLE_MS;
        if (!found.lastSeenAt || found.lastSeenAt < cutoff) {
          try {
            const db = c.get('db');
            await db
              .update(users)
              .set({ lastSeenAt: now })
              .where(
                and(
                  eq(users.id, found.id),
                  or(isNull(users.lastSeenAt), lt(users.lastSeenAt, cutoff))
                )
              );
          } catch (err) {
            console.error('[auth] last_seen_at update failed:', err instanceof Error ? err.message : 'unknown error');
          }
        }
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

export async function requireOpsAccess(c: Context<AppEnv>, next: Next): Promise<Response | void> {
  const user = c.get('user');
  if (!user) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  if (user.role !== 'owner' && user.hasOpsAccess === false) {
    return c.json({ error: 'Daily Work access is not enabled for this account' }, 403);
  }
  await next();
}
