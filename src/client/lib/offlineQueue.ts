import type { CreateTransactionInput } from '@shared/schemas';
import { ApiError, apiJson, type BootstrapPayload } from './api';

const DB_NAME = 'vk-ledger-offline';
const STORE_OUTBOX = 'outbox';
const BOOTSTRAP_CACHE_KEY = 'vk_bootstrap_cache_v1';

export interface OutboxEntry {
  clientMutationId: string;
  payload: CreateTransactionInput;
  receiptBlob?: Blob;
  receiptContentType?: string;
  createdAt: number;
  lastError?: string;
}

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
 */
export async function submitTransactionToServer(entry: OutboxEntry): Promise<string> {
  const res = await apiJson<{ transaction: { id: string } }>('/api/ledger/transactions', {
    method: 'POST',
    body: JSON.stringify(entry.payload),
  });

  if (entry.receiptBlob) {
    const uploadRes = await fetch(`/api/ledger/transactions/${res.transaction.id}/receipt`, {
      method: 'PUT',
      credentials: 'include',
      headers: {
        'Content-Type': entry.receiptContentType || 'image/jpeg',
      },
      body: entry.receiptBlob,
    });
    if (!uploadRes.ok) {
      const errData = (await uploadRes.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(errData.error ?? 'Receipt upload failed', uploadRes.status);
    }
  }

  return res.transaction.id;
}

export async function flushOutbox(): Promise<{ synced: number; failed: number; authError: boolean }> {
  const items = await listOutbox();
  let synced = 0;
  let failed = 0;
  let authError = false;

  for (const item of items) {
    try {
      await submitTransactionToServer(item);
      await removeOutbox(item.clientMutationId);
      synced += 1;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        authError = true;
        break;
      }
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        // Validation error won't succeed on retry; record error and keep for inspection
        await enqueueOutbox({ ...item, lastError: err.message });
      }
      failed += 1;
    }
  }

  return { synced, failed, authError };
}
