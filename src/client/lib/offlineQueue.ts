import { apiJson, type BootstrapPayload } from './api';
import {
  assignEntryToUser,
  createSyncCoordinator,
  executeOutboxFlush,
  type FlushResult,
  type OutboxEntry,
  SubmissionStageError,
} from './outboxRules';

export {
  applySubmitFailureToEntry,
  assignEntryToUser,
  classifyOutboxError,
  getDiscardConfirmMessage,
  partitionOutboxForUser,
  performLogoutCleanup,
  resolveBootstrapOutcome,
  SignedOutError,
  SubmissionStageError,
  type ErrorDisposition,
  type FlushResult,
  type OutboxEntry,
  type OutboxStatus,
  type RejectionScope,
} from './outboxRules';

const DB_NAME = 'vk-ledger-offline';
const STORE_OUTBOX = 'outbox';
const BOOTSTRAP_CACHE_KEY = 'vk_bootstrap_cache_v1';

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
        db.createObjectStore(STORE_OUTBOX, { keyPath: 'clientMutationId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function enqueueOutbox(entry: OutboxEntry): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    tx.objectStore(STORE_OUTBOX).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function listOutbox(): Promise<OutboxEntry[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openOfflineDb();
  const items = await new Promise<OutboxEntry[]>((resolve, reject) => {
    const tx = db.transaction(STORE_OUTBOX, 'readonly');
    const req = tx.objectStore(STORE_OUTBOX).getAll();
    req.onsuccess = () => resolve((req.result as OutboxEntry[]) ?? []);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return items.sort((a, b) => a.createdAt - b.createdAt);
}

export async function removeOutbox(clientMutationId: string): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    tx.objectStore(STORE_OUTBOX).delete(clientMutationId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function claimLegacyOutboxEntry(
  clientMutationId: string,
  userId: string
): Promise<boolean> {
  const items = await listOutbox();
  const found = items.find((item) => item.clientMutationId === clientMutationId && !item.userId);
  if (!found) return false;
  await enqueueOutbox(assignEntryToUser(found, userId));
  return true;
}

export function saveBootstrapCache(data: BootstrapPayload): void {
  try {
    localStorage.setItem(BOOTSTRAP_CACHE_KEY, JSON.stringify(data));
  } catch {
    // Ignore quota issues
  }
}

export function loadBootstrapCache(): BootstrapPayload | null {
  try {
    const raw = localStorage.getItem(BOOTSTRAP_CACHE_KEY);
    return raw ? (JSON.parse(raw) as BootstrapPayload) : null;
  } catch {
    return null;
  }
}

export function clearBootstrapCache(): void {
  try {
    localStorage.removeItem(BOOTSTRAP_CACHE_KEY);
  } catch {
    // Ignore
  }
}

/**
 * Uploads one transaction (step 1: JSON with idempotency key, step 2: receipt photo).
 * Distinguishes step-2 photo failures so the UI knows the ledger entry itself is already saved.
 */
export async function submitTransactionToServer(
  entry: OutboxEntry
): Promise<{ transactionId: string }> {
  const res = await apiJson<{ transaction: { id: string } }>('/api/ledger/transactions', {
    method: 'POST',
    body: JSON.stringify(entry.payload),
  });

  if (entry.receiptBlob) {
    let uploadRes: Response;
    try {
      uploadRes = await fetch(`/api/ledger/transactions/${res.transaction.id}/receipt`, {
        method: 'PUT',
        credentials: 'include',
        headers: {
          'Content-Type': entry.receiptContentType || 'image/jpeg',
        },
        body: entry.receiptBlob,
      });
    } catch (err) {
      throw new SubmissionStageError(err instanceof Error ? err.message : 'Receipt upload failed', {
        entrySavedOnServer: true,
        serverTransactionId: res.transaction.id,
      });
    }
    if (!uploadRes.ok) {
      const errData = (await uploadRes.json().catch(() => ({}))) as { error?: string };
      throw new SubmissionStageError(errData.error ?? 'Receipt upload failed', {
        status: uploadRes.status,
        entrySavedOnServer: true,
        serverTransactionId: res.transaction.id,
      });
    }
  }

  return { transactionId: res.transaction.id };
}

const syncCoordinator = createSyncCoordinator((userId) =>
  executeOutboxFlush(userId, {
    list: listOutbox,
    put: enqueueOutbox,
    remove: removeOutbox,
    submit: submitTransactionToServer,
  })
);

export function flushOutbox(userId: string): Promise<FlushResult> {
  return syncCoordinator.run(userId);
}
