import type { UserRole, TxnType, PaymentMode } from '@shared/schemas';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export interface ApiUser {
  id: string;
  name: string;
  phone: string;
  role: UserRole;
}

export interface SiteItem {
  id: string;
  name: string;
  code: string;
  isActive: boolean;
}

export interface CategoryItem {
  id: string;
  nameEn: string;
  nameHi: string;
  sortOrder: number;
  isActive: boolean;
}

export interface HeadItem {
  id: string;
  categoryId: string;
  nameEn: string;
  nameHi: string;
  sortOrder: number;
  isActive: boolean;
}

export interface BootstrapPayload {
  user: ApiUser;
  sites: SiteItem[];
  categories: CategoryItem[];
  heads: HeadItem[];
}

export interface TransactionItem {
  id: string;
  clientMutationId: string;
  supervisorId: string;
  supervisorName: string;
  siteId: string;
  siteName: string;
  siteCode: string;
  type: TxnType;
  amountPaise: number;
  mode: PaymentMode;
  txnDate: string;
  categoryId: string;
  categoryNameEn: string;
  categoryNameHi: string;
  headId: string;
  headNameEn: string;
  headNameHi: string;
  details: string;
  receiptKey: string | null;
  createdAt: number;
  updatedAt: number;
  canEdit: boolean;
}

export interface TransactionsResponse {
  transactions: TransactionItem[];
  summary: {
    receivedPaise: number;
    paidPaise: number;
    balancePaise: number;
    count: number;
  };
  bySupervisor: Array<{
    supervisorId: string;
    supervisorName: string;
    receivedPaise: number;
    paidPaise: number;
    count: number;
  }>;
  bySite: Array<{
    siteId: string;
    siteName: string;
    receivedPaise: number;
    paidPaise: number;
    count: number;
  }>;
}

export async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      ...(init?.body && !(init.body instanceof Blob) ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status);
  }
  return data;
}
