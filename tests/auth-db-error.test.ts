import { describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index';
import { signSessionToken } from '../src/server/lib/crypto';
import type { AppDatabase, EnvBindings } from '../src/server/types';
import { createMemoryStorage } from './pg-shim';
import {
  classifyOutboxError,
  resolveBootstrapOutcome,
  resolveStartupAction,
} from '../src/client/lib/outboxRules';

const SECRET = 'test-secret-at-least-32-chars-long!';

function makeFailingDb(): AppDatabase {
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            throw new Error('Supavisor connection timeout');
          },
        }),
      }),
    }),
  } as unknown as AppDatabase;
}

describe('Database errors must not look like logout (Task 3)', () => {
  const app = createApp();

  it('keeps missing or invalid session tokens anonymous (200 user:null / 401)', async () => {
    const env: EnvBindings = {
      DB: makeFailingDb(),
      STORAGE: createMemoryStorage(),
      SESSION_SECRET: SECRET,
    };

    const sessNoCookie = await app.request('/api/auth/session', {}, env);
    expect(sessNoCookie.status).toBe(200);
    expect(await sessNoCookie.json()).toEqual({ user: null });

    const sessBadCookie = await app.request(
      '/api/auth/session',
      { headers: { Cookie: 'vk_session=bogus.token' } },
      env
    );
    expect(sessBadCookie.status).toBe(200);
    expect(await sessBadCookie.json()).toEqual({ user: null });

    const ledgerBadCookie = await app.request(
      '/api/ledger/bootstrap',
      { headers: { Cookie: 'vk_session=bogus.token' } },
      env
    );
    expect(ledgerBadCookie.status).toBe(401);
  });

  it('returns 503 JSON when the database fails during attachAuth on a valid token', async () => {
    const token = await signSessionToken(
      { sub: 'usr_sup_1', name: 'Ramesh', phone: '9000000002', role: 'supervisor', sv: 0 },
      SECRET
    );
    const env: EnvBindings = {
      DB: makeFailingDb(),
      STORAGE: createMemoryStorage(),
      SESSION_SECRET: SECRET,
    };

    const sessRes = await app.request(
      '/api/auth/session',
      { headers: { Cookie: `vk_session=${token}` } },
      env
    );
    expect(sessRes.status).toBe(503);
    const sessBody = (await sessRes.json()) as { error?: string };
    expect(typeof sessBody.error).toBe('string');

    const bootRes = await app.request(
      '/api/ledger/bootstrap',
      { headers: { Cookie: `vk_session=${token}` } },
      env
    );
    expect(bootRes.status).toBe(503);
    expect((await bootRes.json()) as { error?: string }).toHaveProperty('error');
  });

  it('treats 503 and network errors on the client as server unreachable, keeping cached shell and pending queue', async () => {
    const cached = { user: { id: 'usr_1' } };
    const err503 = Object.assign(new Error('Database temporarily unavailable'), { status: 503 });
    const errNet = new TypeError('Failed to fetch');

    expect(resolveBootstrapOutcome(err503, cached, true)).toEqual({
      action: 'use-cache',
      bootstrap: cached,
      clearCache: false,
    });
    expect(resolveBootstrapOutcome(errNet, cached, true)).toEqual({
      action: 'use-cache',
      bootstrap: cached,
      clearCache: false,
    });

    const startup503 = await resolveStartupAction({
      isPendingLogout: () => false,
      setPendingLogout: () => undefined,
      clearBootstrapCache: () => {
        throw new Error('must not clear cache on 503');
      },
      callServerLogout: async () => undefined,
      loadFromServer: async () => {
        throw err503;
      },
      loadCache: () => cached,
    });
    expect(startup503).toEqual({ action: 'use-cache', bootstrap: cached, clearCache: false });

    expect(classifyOutboxError(err503).disposition).toBe('pending');
    expect(classifyOutboxError(errNet).disposition).toBe('pending');
  });
});
