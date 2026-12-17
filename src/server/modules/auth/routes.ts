import { Hono } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { and, eq, isNull, lte, or, sql } from 'drizzle-orm';
import type { AppEnv } from '../../types';
import { LoginSchema } from '../../../shared/schemas';
import { users } from '../../db/schema';
import { signSessionToken, verifyPin } from '../../lib/crypto';
import { getSessionSecret, requireAuth, SESSION_COOKIE_NAME } from '../../middleware/auth';

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;

export const authRoutes = new Hono<AppEnv>();

authRoutes.post('/login', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = LoginSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid phone or PIN' }, 400);
  }

  const db = c.get('db');
  const { phone, pin } = parsed.data;
  const now = Date.now();
  const lockUntilTs = now + LOCK_DURATION_MS;

  // Atomically reserve an attempt (and reset expired lock counters) before PBKDF2
  // so concurrent login requests cannot race past the 5-attempt lockout limit.
  const reservedRows = await db
    .update(users)
    .set({
      failedAttempts: sql<number>`CASE WHEN ${users.lockedUntil} IS NOT NULL AND ${users.lockedUntil} <= ${now} THEN 1 ELSE ${users.failedAttempts} + 1 END`,
      lockedUntil: sql<number | null>`CASE WHEN ${users.lockedUntil} IS NOT NULL AND ${users.lockedUntil} <= ${now} THEN NULL WHEN ${users.failedAttempts} + 1 >= ${MAX_FAILED_ATTEMPTS} THEN ${lockUntilTs} ELSE NULL END`,
    })
    .where(
      and(
        eq(users.phone, phone),
        eq(users.isActive, true),
        or(isNull(users.lockedUntil), lte(users.lockedUntil, now))
      )
    )
    .returning({
      id: users.id,
      name: users.name,
      phone: users.phone,
      role: users.role,
      pinHash: users.pinHash,
      pinSalt: users.pinSalt,
      failedAttempts: users.failedAttempts,
      lockedUntil: users.lockedUntil,
    });

  const user = reservedRows[0];
  if (!user) {
    const existing = (
      await db
        .select({ isActive: users.isActive, lockedUntil: users.lockedUntil })
        .from(users)
        .where(eq(users.phone, phone))
        .limit(1)
    )[0];

    if (!existing || !existing.isActive) {
      return c.json({ error: 'Invalid mobile number or PIN' }, 401);
    }
    if (existing.lockedUntil && existing.lockedUntil > now) {
      const minsLeft = Math.ceil((existing.lockedUntil - now) / 60_000);
      return c.json(
        { error: `PIN locked after too many tries. Wait ${minsLeft} min or ask Owner to unlock.` },
        423
      );
    }
    return c.json({ error: 'Invalid mobile number or PIN' }, 401);
  }

  const ok = await verifyPin(pin, user.pinSalt, user.pinHash);
  if (!ok) {
    return c.json({ error: 'Invalid mobile number or PIN' }, 401);
  }

  await db
    .update(users)
    .set({ failedAttempts: 0, lockedUntil: null })
    .where(
      and(
        eq(users.id, user.id),
        user.lockedUntil === null ? isNull(users.lockedUntil) : eq(users.lockedUntil, user.lockedUntil)
      )
    );

  const secret = getSessionSecret(c.env);
  const token = await signSessionToken(
    {
      sub: user.id,
      name: user.name,
      phone: user.phone,
      role: user.role,
    },
    secret
  );

  const isHttps = new URL(c.req.url).protocol === 'https:';
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isHttps,
    path: '/',
    maxAge: 60 * 60 * 24 * 14,
  });

  return c.json({
    user: {
      id: user.id,
      name: user.name,
      phone: user.phone,
      role: user.role,
    },
  });
});

authRoutes.post('/logout', (c) => {
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
  return c.json({ ok: true });
});

authRoutes.get('/me', requireAuth, (c) => {
  return c.json({ user: c.get('user') });
});

authRoutes.get('/session', (c) => {
  return c.json({ user: c.get('user') });
});
