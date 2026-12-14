import { Hono } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { eq } from 'drizzle-orm';
import type { AppEnv } from '../../types';
import { LoginSchema } from '../../../shared/schemas';
import { users } from '../../db/schema';
import { ensureStarterSeed } from '../../db/seed';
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
  await ensureStarterSeed(db);

  const { phone, pin } = parsed.data;
  const rows = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
  const user = rows[0];

  if (!user || !user.isActive) {
    return c.json({ error: 'Invalid mobile number or PIN' }, 401);
  }

  const now = Date.now();
  if (user.lockedUntil && user.lockedUntil > now) {
    const minsLeft = Math.ceil((user.lockedUntil - now) / 60_000);
    return c.json(
      { error: `PIN locked after too many tries. Wait ${minsLeft} min or ask Owner to unlock.` },
      423
    );
  }

  const ok = await verifyPin(pin, user.pinSalt, user.pinHash);
  if (!ok) {
    const nextAttempts = user.failedAttempts + 1;
    const lockedUntil = nextAttempts >= MAX_FAILED_ATTEMPTS ? now + LOCK_DURATION_MS : null;
    await db
      .update(users)
      .set({ failedAttempts: nextAttempts, lockedUntil })
      .where(eq(users.id, user.id));
    return c.json({ error: 'Invalid mobile number or PIN' }, 401);
  }

  if (user.failedAttempts > 0 || user.lockedUntil !== null) {
    await db
      .update(users)
      .set({ failedAttempts: 0, lockedUntil: null })
      .where(eq(users.id, user.id));
  }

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
