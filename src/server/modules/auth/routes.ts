import { Hono } from 'hono';
import { deleteCookie } from 'hono/cookie';
import { and, eq, isNull, lte, or, sql } from 'drizzle-orm';
import type { AppEnv } from '../../types';
import { LoginSchema } from '../../../shared/schemas';
import { users } from '../../db/schema';
import { signSessionToken, verifyPin } from '../../lib/crypto';
import {
  getSessionSecret,
  isHttpsRequest,
  requireAuth,
  SESSION_COOKIE_NAME,
  setSessionCookie,
} from '../../middleware/auth';

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_15M_MS = 15 * 60 * 1000;
const LOCK_1H_MS = 60 * 60 * 1000;
const LOCK_24H_MS = 24 * 60 * 60 * 1000;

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

  // Atomically reserve an attempt, escalate repeated lockouts (15m -> 1h -> 24h),
  // and reset expired lock counters before PBKDF2.
  const reservedRows = await db
    .update(users)
    .set({
      failedAttempts: sql<number>`CASE WHEN ${users.lockedUntil} IS NOT NULL AND ${users.lockedUntil} <= ${now}::bigint THEN 1 ELSE ${users.failedAttempts} + 1 END`,
      lockedUntil: sql<number | null>`CASE
        WHEN ${users.lockedUntil} IS NOT NULL AND ${users.lockedUntil} <= ${now}::bigint THEN NULL::bigint
        WHEN ${users.failedAttempts} + 1 >= ${MAX_FAILED_ATTEMPTS}::integer THEN
          CASE
            WHEN ${users.lockoutCount} <= 0 THEN ${now + LOCK_15M_MS}::bigint
            WHEN ${users.lockoutCount} = 1 THEN ${now + LOCK_1H_MS}::bigint
            ELSE ${now + LOCK_24H_MS}::bigint
          END
        ELSE NULL::bigint
      END`,
      lockoutCount: sql<number>`CASE
        WHEN ${users.lockedUntil} IS NOT NULL AND ${users.lockedUntil} <= ${now}::bigint THEN ${users.lockoutCount}
        WHEN ${users.failedAttempts} + 1 >= ${MAX_FAILED_ATTEMPTS}::integer THEN ${users.lockoutCount} + 1
        ELSE ${users.lockoutCount}
      END`,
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
      sessionVersion: users.sessionVersion,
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
      const waitText =
        minsLeft >= 60 ? `${Math.ceil(minsLeft / 60)} hr` : `${minsLeft} min`;
      return c.json(
        { error: `PIN locked after too many tries. Wait ${waitText} or ask Vikram sir to unlock.` },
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
    .set({ failedAttempts: 0, lockedUntil: null, lockoutCount: 0 })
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
      sv: user.sessionVersion,
    },
    secret
  );

  setSessionCookie(c, token);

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
  deleteCookie(c, SESSION_COOKIE_NAME, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: isHttpsRequest(c),
  });
  return c.json({ ok: true });
});

authRoutes.get('/me', requireAuth, (c) => {
  return c.json({ user: c.get('user') });
});

authRoutes.get('/session', (c) => {
  return c.json({ user: c.get('user') });
});
