import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/client/lib/api';
import {
  applySubmitFailureToEntry,
  assignEntryToUser,
  classifyOutboxError,
  createSyncCoordinator,
  executeOutboxFlush,
  getDiscardConfirmMessage,
  partitionOutboxForUser,
  performLogoutCleanup,
  resolveBootstrapOutcome,
  createResumeRefreshController,
  SignedOutError,
  SubmissionStageError,
  type OutboxEntry,
} from '../src/client/lib/outboxRules';

function makeEntry(overrides: Partial<OutboxEntry> = {}): OutboxEntry {
  return {
    clientMutationId: overrides.clientMutationId ?? crypto.randomUUID(),
    userId: 'userId' in overrides ? overrides.userId : 'usr_sup_1',
    payload: overrides.payload ?? {
      clientMutationId: overrides.clientMutationId ?? crypto.randomUUID(),
      siteId: 'site_1',
      type: 'paid',
      amountPaise: 50_000,
      mode: 'cash',
      txnDate: '2026-12-17',
      categoryId: 'cat_fuel',
      headId: 'hd_petrol',
      details: 'Test diesel',
    },
    receiptBlob: overrides.receiptBlob,
    receiptContentType: overrides.receiptContentType,
    createdAt: overrides.createdAt ?? 1_700_000_000_000,
    status: overrides.status,
    rejectionScope: overrides.rejectionScope,
    entrySavedOnServer: overrides.entrySavedOnServer,
    serverTransactionId: overrides.serverTransactionId,
    lastError: overrides.lastError,
  };
}

describe('offline queue & bootstrap rules (Item 4)', () => {
  it('uses bootstrap cache when server is unreachable even if navigator.onLine is true, while 401/signed-out shows login', () => {
    const cached = { user: { id: 'usr_sup_1', name: 'Ramesh', phone: '9876543210', role: 'supervisor' as const } };

    // Network failure when browser reports navigator.onLine = true -> must fall back to bootstrap cache
    expect(resolveBootstrapOutcome(new TypeError('Failed to fetch'), cached, true)).toEqual({
      action: 'use-cache',
      bootstrap: cached,
      clearCache: false,
    });

    // 503 server error when navigator.onLine = true -> server unreachable -> use cache
    expect(resolveBootstrapOutcome(new ApiError('Service unavailable', 503), cached, true)).toEqual({
      action: 'use-cache',
      bootstrap: cached,
      clearCache: false,
    });

    // Real 401 -> must clear cache & show login (even when cache exists or navigator.onLine = false)
    expect(resolveBootstrapOutcome(new ApiError('Unauthorized', 401), cached, false)).toEqual({
      action: 'show-login',
      clearCache: true,
    });

    // Explicit signed-out ({ user: null }) -> must clear cache & show login
    expect(resolveBootstrapOutcome(new SignedOutError(), cached, true)).toEqual({
      action: 'show-login',
      clearCache: true,
    });
  });

  it('runs only one sync at a time across concurrent app-start, login, and reconnect triggers', async () => {
    let activeCount = 0;
    let maxConcurrent = 0;
    let flushCalls = 0;

    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const coordinator = createSyncCoordinator(async () => {
      flushCalls += 1;
      activeCount += 1;
      maxConcurrent = Math.max(maxConcurrent, activeCount);
      await gate;
      activeCount -= 1;
      return { synced: 2, failed: 0, rejected: 0, authError: false, skippedUntagged: 0 };
    });

    // Simulate app start + login + window 'online' firing together for the same user
    const pStart = coordinator.run('usr_sup_1');
    const pLogin = coordinator.run('usr_sup_1');
    const pReconnect = coordinator.run('usr_sup_1');

    releaseFirst();
    const results = await Promise.all([pStart, pLogin, pReconnect]);

    expect(flushCalls).toBe(1);
    expect(maxConcurrent).toBe(1);
    expect(results).toEqual([
      { synced: 2, failed: 0, rejected: 0, authError: false, skippedUntagged: 0 },
      { synced: 2, failed: 0, rejected: 0, authError: false, skippedUntagged: 0 },
      { synced: 2, failed: 0, rejected: 0, authError: false, skippedUntagged: 0 },
    ]);

    // After settling, a subsequent sync runs normally
    const next = await coordinator.run('usr_sup_1');
    expect(flushCalls).toBe(2);
    expect(next.synced).toBe(2);
  });

  it('scopes sync to tagged userId, never auto-submits untagged legacy entries, and lets user claim them', async () => {
    const mine = makeEntry({ clientMutationId: 'm_mine', userId: 'usr_sup_1' });
    const other = makeEntry({ clientMutationId: 'm_other', userId: 'usr_sup_2' });
    const untagged = makeEntry({ clientMutationId: 'm_legacy', userId: undefined });
    const alreadyRejected = makeEntry({
      clientMutationId: 'm_rej',
      userId: 'usr_sup_1',
      status: 'rejected',
      lastError: 'Inactive site',
    });

    const partitioned = partitionOutboxForUser([mine, other, untagged, alreadyRejected], 'usr_sup_1');
    expect(partitioned.syncable.map((e) => e.clientMutationId)).toEqual(['m_mine']);
    expect(partitioned.rejected.map((e) => e.clientMutationId)).toEqual(['m_rej']);
    expect(partitioned.untaggedLegacy.map((e) => e.clientMutationId)).toEqual(['m_legacy']);
    expect(partitioned.otherUsers.map((e) => e.clientMutationId)).toEqual(['m_other']);

    const store = new Map<string, OutboxEntry>([
      [mine.clientMutationId, mine],
      [other.clientMutationId, other],
      [untagged.clientMutationId, untagged],
      [alreadyRejected.clientMutationId, alreadyRejected],
    ]);
    const submittedIds: string[] = [];

    const result = await executeOutboxFlush('usr_sup_1', {
      list: async () => Array.from(store.values()),
      put: async (e) => {
        store.set(e.clientMutationId, e);
      },
      remove: async (id) => {
        store.delete(id);
      },
      submit: async (e) => {
        submittedIds.push(e.clientMutationId);
        return { transactionId: `txn_${e.clientMutationId}` };
      },
    });

    expect(submittedIds).toEqual(['m_mine']);
    expect(result).toEqual({
      synced: 1,
      failed: 0,
      rejected: 0,
      authError: false,
      skippedUntagged: 1,
    });
    // Legacy untagged, other user's entry, and rejected entry remain untouched
    expect(store.has('m_legacy')).toBe(true);
    expect(store.has('m_other')).toBe(true);
    expect(store.has('m_rej')).toBe(true);

    // Explicit user claim tags untagged entry so it can sync cleanly under current user
    const claimed = assignEntryToUser(untagged, 'usr_sup_1');
    expect(claimed.userId).toBe('usr_sup_1');
    expect(claimed.status).toBe('pending');
  });

  it('keeps pending on network, 5xx, and 401 errors, and distinguishes entry rejection vs photo-only rejection', async () => {
    expect(classifyOutboxError(new TypeError('Failed to fetch')).disposition).toBe('pending');
    expect(classifyOutboxError(new ApiError('Server error', 502)).disposition).toBe('pending');
    expect(classifyOutboxError(new ApiError('Unauthorized', 401)).disposition).toBe('auth');
    expect(classifyOutboxError(new ApiError('Site inactive', 400)).disposition).toBe('rejected');
    expect(classifyOutboxError(new ApiError('Not assigned to site', 403)).disposition).toBe('rejected');

    const netEntry = makeEntry({ clientMutationId: 'm_net', userId: 'usr_sup_1' });
    const err5xx = makeEntry({ clientMutationId: 'm_500', userId: 'usr_sup_1' });
    const err400 = makeEntry({ clientMutationId: 'm_400', userId: 'usr_sup_1' });
    const photo400 = makeEntry({ clientMutationId: 'm_photo', userId: 'usr_sup_1' });
    const afterAuth = makeEntry({ clientMutationId: 'm_after_auth', userId: 'usr_sup_1' });

    const store = new Map<string, OutboxEntry>([
      [netEntry.clientMutationId, netEntry],
      [err5xx.clientMutationId, err5xx],
      [err400.clientMutationId, err400],
      [photo400.clientMutationId, photo400],
      [afterAuth.clientMutationId, afterAuth],
    ]);

    const res1 = await executeOutboxFlush('usr_sup_1', {
      list: async () => Array.from(store.values()),
      put: async (e) => {
        store.set(e.clientMutationId, e);
      },
      remove: async (id) => {
        store.delete(id);
      },
      submit: async (e) => {
        if (e.clientMutationId === 'm_net') throw new TypeError('Failed to fetch');
        if (e.clientMutationId === 'm_500') throw new ApiError('Internal error', 500);
        if (e.clientMutationId === 'm_400') throw new ApiError('Selected site is inactive or missing', 400);
        if (e.clientMutationId === 'm_photo') {
          throw new SubmissionStageError('Image exceeds 2MB limit', {
            status: 400,
            entrySavedOnServer: true,
            serverTransactionId: 'txn_saved_123',
          });
        }
        throw new ApiError('Unauthorized', 401);
      },
    });

    expect(res1.synced).toBe(0);
    expect(res1.rejected).toBe(2);
    expect(res1.failed).toBe(2);
    expect(res1.authError).toBe(true);

    // Network and 5xx stay pending
    expect(store.get('m_net')?.status ?? 'pending').toBe('pending');
    expect(store.get('m_500')?.status ?? 'pending').toBe('pending');

    // Full entry 400 rejection
    const rejectedEntry = store.get('m_400')!;
    expect(rejectedEntry.status).toBe('rejected');
    expect(rejectedEntry.rejectionScope).toBe('entry');
    expect(rejectedEntry.entrySavedOnServer).toBe(false);
    expect(rejectedEntry.lastError).toBe('Selected site is inactive or missing');

    // Partial rejection: entry WAS saved, only receipt photo was rejected
    const rejectedPhoto = store.get('m_photo')!;
    expect(rejectedPhoto.status).toBe('rejected');
    expect(rejectedPhoto.rejectionScope).toBe('receipt');
    expect(rejectedPhoto.entrySavedOnServer).toBe(true);
    expect(rejectedPhoto.serverTransactionId).toBe('txn_saved_123');
    expect(rejectedPhoto.lastError).toBe('Image exceeds 2MB limit');

    // Discard confirmation copy must clarify entry was already saved when only photo failed
    const photoDiscardMsg = getDiscardConfirmMessage(rejectedPhoto, 'en');
    expect(photoDiscardMsg.toLowerCase()).toContain('already saved');
    expect(photoDiscardMsg.toLowerCase()).toContain('not');

    const entryDiscardMsg = getDiscardConfirmMessage(rejectedEntry, 'en');
    expect(entryDiscardMsg.toLowerCase()).toContain('not saved');

    // 401 keeps remaining entry pending
    const failedOutcome = applySubmitFailureToEntry(afterAuth, new ApiError('Unauthorized', 401));
    expect(failedOutcome.disposition).toBe('auth');
    expect(failedOutcome.updatedEntry.status).toBe('pending');
  });

  it('never deletes pending entries when logging out', async () => {
    let bootstrapCleared = false;
    let outboxDeleted = false;

    const pending = makeEntry({ clientMutationId: 'm_keep', userId: 'usr_sup_1' });
    const store = new Map<string, OutboxEntry>([[pending.clientMutationId, pending]]);

    const cleanupDeps: { clearBootstrapCache: () => void; clearOutbox?: () => void } = {
      clearBootstrapCache: () => {
        bootstrapCleared = true;
      },
      clearOutbox: () => {
        outboxDeleted = true;
        store.clear();
      },
    };

    performLogoutCleanup(cleanupDeps);

    expect(bootstrapCleared).toBe(true);
    expect(outboxDeleted).toBe(false);
    expect(store.has('m_keep')).toBe(true);
  });

  it('retries rejected entries back to pending with the same clientMutationId and syncs them', async () => {
    const mod = await import('../src/client/lib/outboxRules');
    const retryFn = (mod as Record<string, unknown>).retryRejectedEntry as
      | ((e: OutboxEntry) => OutboxEntry)
      | undefined;
    expect(typeof retryFn).toBe('function');

    const rejected = makeEntry({
      clientMutationId: 'same-uuid-123',
      userId: 'usr_sup_1',
      status: 'rejected',
      rejectionScope: 'receipt',
      entrySavedOnServer: true,
      serverTransactionId: 'txn_999',
      lastError: 'Image too large',
    });

    const retried = retryFn!(rejected);
    expect(retried.clientMutationId).toBe('same-uuid-123');
    expect(retried.status).toBe('pending');
    expect(retried.rejectionScope).toBeUndefined();
    expect(retried.lastError).toBeUndefined();
    expect(retried.entrySavedOnServer).toBe(true);
    expect(retried.serverTransactionId).toBe('txn_999');

    const store = new Map<string, OutboxEntry>([[retried.clientMutationId, retried]]);
    const submittedIds: string[] = [];
    const flushRes = await executeOutboxFlush('usr_sup_1', {
      list: async () => Array.from(store.values()),
      put: async (e) => {
        store.set(e.clientMutationId, e);
      },
      remove: async (id) => {
        store.delete(id);
      },
      submit: async (e) => {
        submittedIds.push(e.clientMutationId);
        return { transactionId: 'txn_999' };
      },
    });
    expect(submittedIds).toEqual(['same-uuid-123']);
    expect(flushRes.synced).toBe(1);
    expect(store.size).toBe(0);
  });

  it('tracks pending logout when server unreachable, blocks session restore on reload/reconnect, and clears on server logout or new login', async () => {
    const mod = await import('../src/client/lib/outboxRules');
    const logoutWithServer = (mod as Record<string, unknown>).logoutWithServer as
      | ((deps: {
          setPendingLogout: (v: boolean) => void;
          clearBootstrapCache: () => void;
          callServerLogout: () => Promise<void>;
        }) => Promise<{ pendingLogout: boolean }>)
      | undefined;
    const resolveStartupAction = (mod as Record<string, unknown>).resolveStartupAction as
      | (<T>(deps: {
          isPendingLogout: () => boolean;
          setPendingLogout: (v: boolean) => void;
          clearBootstrapCache: () => void;
          callServerLogout: () => Promise<void>;
          loadFromServer: () => Promise<T>;
          loadCache: () => T | null;
        }) => Promise<{ action: string }>)
      | undefined;
    const handleReconnectWithPendingLogout = (mod as Record<string, unknown>).handleReconnectWithPendingLogout as
      | ((deps: {
          isPendingLogout: () => boolean;
          setPendingLogout: (v: boolean) => void;
          callServerLogout: () => Promise<void>;
          syncUser: () => Promise<void>;
        }) => Promise<{ completedPendingLogout: boolean }>)
      | undefined;

    expect(typeof logoutWithServer).toBe('function');
    expect(typeof resolveStartupAction).toBe('function');
    expect(typeof handleReconnectWithPendingLogout).toBe('function');

    let pendingLogout = false;
    let cached: { user: { id: string } } | null = { user: { id: 'usr_sup_1' } };

    // 1. Logout fails with network error -> pendingLogout remains true & cache cleared
    const resOfflineLogout = await logoutWithServer!({
      setPendingLogout: (v) => {
        pendingLogout = v;
      },
      clearBootstrapCache: () => {
        cached = null;
      },
      callServerLogout: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    expect(resOfflineLogout.pendingLogout).toBe(true);
    expect(pendingLogout).toBe(true);
    expect(cached).toBeNull();

    // 2. Reload while still offline -> does NOT restore cached session even if cache reappeared
    let serverBootLoaded = false;
    const staleCache = { user: { id: 'usr_sup_1' } };
    const reloadOffline = await resolveStartupAction!({
      isPendingLogout: () => pendingLogout,
      setPendingLogout: (v) => {
        pendingLogout = v;
      },
      clearBootstrapCache: () => {},
      callServerLogout: async () => {
        throw new TypeError('Failed to fetch');
      },
      loadFromServer: async () => {
        serverBootLoaded = true;
        return staleCache;
      },
      loadCache: () => staleCache,
    });
    expect(reloadOffline.action).toBe('show-login');
    expect(serverBootLoaded).toBe(false);
    expect(pendingLogout).toBe(true);

    // 3. Reconnect while pendingLogout = true -> completes server logout FIRST and does NOT sync
    let synced = false;
    let serverLogoutCalled = 0;
    const reconnectRes = await handleReconnectWithPendingLogout!({
      isPendingLogout: () => pendingLogout,
      setPendingLogout: (v) => {
        pendingLogout = v;
      },
      callServerLogout: async () => {
        serverLogoutCalled += 1;
      },
      syncUser: async () => {
        synced = true;
      },
    });
    expect(serverLogoutCalled).toBe(1);
    expect(reconnectRes.completedPendingLogout).toBe(true);
    expect(pendingLogout).toBe(false);
    expect(synced).toBe(false);

    // 4. Reload when pendingLogout = true and server reachable -> completes logout without restoring session
    pendingLogout = true;
    serverBootLoaded = false;
    const reloadReachable = await resolveStartupAction!({
      isPendingLogout: () => pendingLogout,
      setPendingLogout: (v) => {
        pendingLogout = v;
      },
      clearBootstrapCache: () => {},
      callServerLogout: async () => {
        serverLogoutCalled += 1;
      },
      loadFromServer: async () => {
        serverBootLoaded = true;
        return staleCache;
      },
      loadCache: () => staleCache,
    });
    expect(reloadReachable.action).toBe('show-login');
    expect(serverLogoutCalled).toBe(2);
    expect(serverBootLoaded).toBe(false);
    expect(pendingLogout).toBe(false);
  });

  it('keeps entry pending (not rejected) when server rejects due to mismatched userId', async () => {
    const mismatchErr = Object.assign(new ApiError('Entry owner does not match signed-in user', 409), {
      code: 'USER_MISMATCH',
    });

    const classified = classifyOutboxError(mismatchErr);
    expect(classified.disposition).toBe('pending');

    const entry = makeEntry({ clientMutationId: 'm_mismatch', userId: 'usr_sup_1' });
    const store = new Map<string, OutboxEntry>([[entry.clientMutationId, entry]]);

    const res = await executeOutboxFlush('usr_sup_1', {
      list: async () => Array.from(store.values()),
      put: async (e) => {
        store.set(e.clientMutationId, e);
      },
      remove: async (id) => {
        store.delete(id);
      },
      submit: async () => {
        throw mismatchErr;
      },
    });

    expect(res.rejected).toBe(0);
    expect(store.get('m_mismatch')?.status).toBe('pending');
  });
});

describe('site refresh on reconnect and app resume (Task 1)', () => {
  it('refreshes bootstrap sites on reconnect when not pending logout, and on throttled resume/visibility', async () => {
    const { handleReconnectWithPendingLogout } = await import('../src/client/lib/outboxRules');
    let bootstrapRefreshes = 0;
    let syncCalls = 0;

    await handleReconnectWithPendingLogout({
      isPendingLogout: () => false,
      setPendingLogout: () => {},
      callServerLogout: async () => {},
      syncUser: async () => {
        syncCalls += 1;
      },
      refreshBootstrap: async () => {
        bootstrapRefreshes += 1;
      },
    });
    expect(syncCalls).toBe(1);
    expect(bootstrapRefreshes).toBe(1);

    // Must not refresh if pending logout blocks restore
    await handleReconnectWithPendingLogout({
      isPendingLogout: () => true,
      setPendingLogout: () => {},
      callServerLogout: async () => {},
      syncUser: async () => {
        syncCalls += 1;
      },
      refreshBootstrap: async () => {
        bootstrapRefreshes += 1;
      },
    });
    expect(syncCalls).toBe(1);
    expect(bootstrapRefreshes).toBe(1);

    let nowMs = 10_000;
    let resumeCalls = 0;
    const resumeCtrl = createResumeRefreshController(
      async () => {
        resumeCalls += 1;
      },
      { minIntervalMs: 5_000, now: () => nowMs }
    );

    await resumeCtrl.trigger();
    expect(resumeCalls).toBe(1);

    // Rapid visibility + focus within cooldown should be skipped
    nowMs = 11_000;
    await resumeCtrl.trigger();
    expect(resumeCalls).toBe(1);

    // After cooldown expires, returning to app refreshes sites again
    nowMs = 16_000;
    await resumeCtrl.trigger();
    expect(resumeCalls).toBe(2);
  });
});
