import type { CreateTransactionInput } from '@shared/schemas';

export type OutboxStatus = 'pending' | 'rejected';
export type RejectionScope = 'entry' | 'receipt';
export type ErrorDisposition = 'auth' | 'rejected' | 'pending';

export interface OutboxEntry {
  clientMutationId: string;
  userId?: string;
  payload: CreateTransactionInput;
  receiptBlob?: Blob;
  receiptContentType?: string;
  createdAt: number;
  status?: OutboxStatus;
  rejectionScope?: RejectionScope;
  entrySavedOnServer?: boolean;
  serverTransactionId?: string;
  lastError?: string;
}

export class SignedOutError extends Error {
  constructor(message = 'Signed out') {
    super(message);
    this.name = 'SignedOutError';
  }
}

export class SubmissionStageError extends Error {
  status?: number;
  code?: string;
  entrySavedOnServer: boolean;
  serverTransactionId?: string;

  constructor(
    message: string,
    opts: { status?: number; code?: string; entrySavedOnServer: boolean; serverTransactionId?: string }
  ) {
    super(message);
    this.name = 'SubmissionStageError';
    this.status = opts.status;
    this.code = opts.code;
    this.entrySavedOnServer = opts.entrySavedOnServer;
    this.serverTransactionId = opts.serverTransactionId;
  }
}

export interface FlushResult {
  synced: number;
  failed: number;
  rejected: number;
  authError: boolean;
  skippedUntagged: number;
}

export interface FlushDeps {
  list: () => Promise<OutboxEntry[]>;
  put: (entry: OutboxEntry) => Promise<void>;
  remove: (clientMutationId: string) => Promise<void>;
  submit: (entry: OutboxEntry) => Promise<{ transactionId: string }>;
}

function readHttpStatus(err: unknown): number | null {
  if (err && typeof err === 'object' && 'status' in err && typeof err.status === 'number') {
    return err.status;
  }
  return null;
}

function readErrorCode(err: unknown): string | undefined {
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
    return err.code;
  }
  return undefined;
}

/**
 * Decides whether a bootstrap failure means the user is actually signed out (401 / { user: null })
 * or the server is simply unreachable, in which case cached bootstrap is used regardless of navigator.onLine.
 */
export function resolveBootstrapOutcome<T>(
  err: unknown,
  cached: T | null,
  _navigatorOnLine = true
): { action: 'use-cache'; bootstrap: T; clearCache: false } | { action: 'show-login'; clearCache: boolean } {
  const status = readHttpStatus(err);
  if (err instanceof SignedOutError || status === 401) {
    return { action: 'show-login', clearCache: true };
  }
  if (cached) {
    return { action: 'use-cache', bootstrap: cached, clearCache: false };
  }
  return { action: 'show-login', clearCache: false };
}

export function partitionOutboxForUser(entries: readonly OutboxEntry[], currentUserId: string) {
  const pending: OutboxEntry[] = [];
  const rejected: OutboxEntry[] = [];
  const untaggedLegacy: OutboxEntry[] = [];
  const otherUsers: OutboxEntry[] = [];

  for (const entry of entries) {
    if (!entry.userId) {
      untaggedLegacy.push(entry);
    } else if (entry.userId !== currentUserId) {
      otherUsers.push(entry);
    } else if (entry.status === 'rejected') {
      rejected.push(entry);
    } else {
      pending.push(entry);
    }
  }

  return {
    syncable: pending,
    pending,
    rejected,
    untaggedLegacy,
    otherUsers,
  };
}

export function assignEntryToUser(entry: OutboxEntry, userId: string): OutboxEntry {
  return {
    ...entry,
    userId,
    status: 'pending',
    rejectionScope: undefined,
    lastError: undefined,
  };
}

/**
 * Puts a rejected entry back into pending state for retry while preserving the exact clientMutationId.
 */
export function retryRejectedEntry(entry: OutboxEntry): OutboxEntry {
  return {
    ...entry,
    status: 'pending',
    rejectionScope: undefined,
    lastError: undefined,
  };
}

export function classifyOutboxError(err: unknown): {
  disposition: ErrorDisposition;
  status: number | null;
  code?: string;
  message: string;
  entrySavedOnServer: boolean;
  serverTransactionId?: string;
} {
  const status = readHttpStatus(err);
  const code = readErrorCode(err);
  const message = err instanceof Error ? err.message : String(err);
  const entrySavedOnServer =
    err instanceof SubmissionStageError
      ? err.entrySavedOnServer
      : Boolean(
          err &&
            typeof err === 'object' &&
            'entrySavedOnServer' in err &&
            err.entrySavedOnServer === true
        );
  const serverTransactionId =
    err instanceof SubmissionStageError
      ? err.serverTransactionId
      : err &&
          typeof err === 'object' &&
          'serverTransactionId' in err &&
          typeof err.serverTransactionId === 'string'
        ? err.serverTransactionId
        : undefined;

  if (status === 401) {
    return {
      disposition: 'auth',
      status,
      code,
      message,
      entrySavedOnServer,
      serverTransactionId,
    };
  }

  // Entry user mismatch must never discard or reject the entry; keep it pending
  if (code === 'USER_MISMATCH') {
    return {
      disposition: 'pending',
      status,
      code,
      message,
      entrySavedOnServer,
      serverTransactionId,
    };
  }

  // Real server rejections (validation, permissions, missing/inactive entity, oversized/invalid photo)
  if (status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429) {
    return {
      disposition: 'rejected',
      status,
      code,
      message,
      entrySavedOnServer,
      serverTransactionId,
    };
  }

  // Network failures, timeouts (408), rate limits (429), and 5xx keep the entry pending
  return {
    disposition: 'pending',
    status,
    code,
    message,
    entrySavedOnServer,
    serverTransactionId,
  };
}

export function applySubmitFailureToEntry(entry: OutboxEntry, err: unknown): {
  updatedEntry: OutboxEntry;
  disposition: ErrorDisposition;
  rejectionScope: RejectionScope | null;
  message: string;
} {
  const info = classifyOutboxError(err);
  const entrySavedOnServer = Boolean(info.entrySavedOnServer || entry.entrySavedOnServer);
  const serverTransactionId = info.serverTransactionId ?? entry.serverTransactionId;

  if (info.disposition === 'rejected') {
    const rejectionScope: RejectionScope = entrySavedOnServer ? 'receipt' : 'entry';
    return {
      updatedEntry: {
        ...entry,
        status: 'rejected',
        rejectionScope,
        entrySavedOnServer,
        serverTransactionId,
        lastError: info.message,
      },
      disposition: 'rejected',
      rejectionScope,
      message: info.message,
    };
  }

  return {
    updatedEntry: {
      ...entry,
      status: 'pending',
      rejectionScope: undefined,
      entrySavedOnServer,
      serverTransactionId,
      lastError: undefined,
    },
    disposition: info.disposition,
    rejectionScope: null,
    message: info.message,
  };
}

export function getDiscardConfirmMessage(entry: OutboxEntry, lang: 'en' | 'hi'): string {
  if (entry.entrySavedOnServer || entry.rejectionScope === 'receipt') {
    return lang === 'hi'
      ? 'क्या अस्वीकृत रसीद फोटो को इस डिवाइस की अपलोड कतार से हटा दें? आपकी लेन-देन एंट्री सर्वर पर पहले ही सेव हो चुकी है और वह नहीं हटेगी।'
      : 'Remove the rejected photo from the upload queue? Your transaction entry is already saved on the server and will NOT be removed.';
  }
  if (entry.status === 'rejected') {
    return lang === 'hi'
      ? 'क्या इस अस्वीकृत एंट्री को इस डिवाइस से हटा दें? यह सर्वर पर सेव नहीं हुई थी।'
      : 'Discard this rejected entry from this device? It was not saved on the server.';
  }
  return lang === 'hi'
    ? 'क्या इस पुरानी ऑफलाइन एंट्री को इस डिवाइस से हटा दें? यह सर्वर पर सेव नहीं हुई थी।'
    : 'Discard this untagged offline entry from this device? It was not saved on the server.';
}

/**
 * Logout clears auth/bootstrap cache only and never deletes pending offline entries.
 */
export function performLogoutCleanup(deps: { clearBootstrapCache: () => void }): void {
  deps.clearBootstrapCache();
}

async function tryCompleteRemoteLogout(deps: {
  setPendingLogout: (v: boolean) => void;
  callServerLogout: () => Promise<void>;
}): Promise<boolean> {
  try {
    await deps.callServerLogout();
    deps.setPendingLogout(false);
    return true;
  } catch (err) {
    if (readHttpStatus(err) === 401) {
      deps.setPendingLogout(false);
      return true;
    }
    deps.setPendingLogout(true);
    return false;
  }
}

export async function logoutWithServer(deps: {
  setPendingLogout: (v: boolean) => void;
  clearBootstrapCache: () => void;
  callServerLogout: () => Promise<void>;
}): Promise<{ pendingLogout: boolean }> {
  deps.setPendingLogout(true);
  deps.clearBootstrapCache();
  const completed = await tryCompleteRemoteLogout(deps);
  return { pendingLogout: !completed };
}

export async function resolveStartupAction<T>(deps: {
  isPendingLogout: () => boolean;
  setPendingLogout: (v: boolean) => void;
  clearBootstrapCache: () => void;
  callServerLogout: () => Promise<void>;
  loadFromServer: () => Promise<T>;
  loadCache: () => T | null;
}): Promise<
  | { action: 'authenticated'; bootstrap: T }
  | { action: 'use-cache'; bootstrap: T; clearCache: false }
  | { action: 'show-login'; clearCache: boolean }
> {
  if (deps.isPendingLogout()) {
    deps.clearBootstrapCache();
    await tryCompleteRemoteLogout(deps);
    return { action: 'show-login', clearCache: true };
  }

  try {
    const data = await deps.loadFromServer();
    return { action: 'authenticated', bootstrap: data };
  } catch (err) {
    return resolveBootstrapOutcome(err, deps.loadCache());
  }
}

export async function handleReconnectWithPendingLogout(deps: {
  isPendingLogout: () => boolean;
  setPendingLogout: (v: boolean) => void;
  callServerLogout: () => Promise<void>;
  syncUser: () => Promise<void>;
  refreshBootstrap?: () => Promise<unknown>;
}): Promise<{ completedPendingLogout: boolean }> {
  if (deps.isPendingLogout()) {
    const completed = await tryCompleteRemoteLogout(deps);
    return { completedPendingLogout: completed };
  }
  await deps.refreshBootstrap?.();
  await deps.syncUser();
  return { completedPendingLogout: false };
}

export function createResumeRefreshController(
  refreshFn: () => Promise<unknown>,
  opts: { minIntervalMs?: number; now?: () => number } = {}
) {
  const minIntervalMs = opts.minIntervalMs ?? 5_000;
  const now = opts.now ?? (() => Date.now());
  let lastRunAt = -Infinity;
  let inFlight: Promise<void> | null = null;

  return {
    async trigger(force = false): Promise<void> {
      if (inFlight) return inFlight;
      const tNow = now();
      if (!force && tNow - lastRunAt < minIntervalMs) {
        return;
      }
      lastRunAt = tNow;
      inFlight = Promise.resolve()
        .then(() => refreshFn())
        .then(() => undefined)
        .finally(() => {
          inFlight = null;
        });
      return inFlight;
    },
  };
}

export async function executeOutboxFlush(userId: string, deps: FlushDeps): Promise<FlushResult> {
  const items = await deps.list();
  const { syncable, untaggedLegacy } = partitionOutboxForUser(items, userId);

  let synced = 0;
  let failed = 0;
  let rejected = 0;
  let authError = false;

  for (const item of syncable) {
    try {
      await deps.submit(item);
      await deps.remove(item.clientMutationId);
      synced += 1;
    } catch (err) {
      const outcome = applySubmitFailureToEntry(item, err);
      if (outcome.disposition === 'auth') {
        if (outcome.updatedEntry.entrySavedOnServer !== item.entrySavedOnServer) {
          await deps.put(outcome.updatedEntry);
        }
        authError = true;
        break;
      }
      if (outcome.disposition === 'rejected') {
        await deps.put(outcome.updatedEntry);
        rejected += 1;
        continue;
      }
      if (
        outcome.updatedEntry.entrySavedOnServer !== item.entrySavedOnServer ||
        item.status !== 'pending' ||
        item.lastError !== undefined
      ) {
        await deps.put(outcome.updatedEntry);
      }
      failed += 1;
      if (readErrorCode(err) === 'USER_MISMATCH') {
        break;
      }
    }
  }

  return {
    synced,
    failed,
    rejected,
    authError,
    skippedUntagged: untaggedLegacy.length,
  };
}

/**
 * Single-flight sync coordinator: concurrent triggers for the same user share one in-flight run,
 * and triggers across user switches execute strictly sequentially.
 */
export function createSyncCoordinator(runFlush: (userId: string) => Promise<FlushResult>) {
  let active: { userId: string; promise: Promise<FlushResult> } | null = null;

  return {
    run(userId: string): Promise<FlushResult> {
      if (active && active.userId === userId) {
        return active.promise;
      }
      const prev = active?.promise;
      const promise = (async () => {
        if (prev) {
          await prev.catch(() => undefined);
        }
        return await runFlush(userId);
      })().finally(() => {
        if (active?.promise === promise) {
          active = null;
        }
      });
      active = { userId, promise };
      return promise;
    },
  };
}
