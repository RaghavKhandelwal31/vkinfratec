import type { UserRole, TxnType, PaymentMode } from '@shared/schemas';
import type { OrgChartMember } from '@shared/orgChart';

export interface OrgChartResponse {
  members: OrgChartMember[];
}

export class ApiError extends Error {
  status: number;
  code?: string;
  /** The parsed error body, for errors that carry more than a message (e.g. POSSIBLE_DUPLICATE matches) */
  details?: unknown;
  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface ApiUser {
  id: string;
  name: string;
  phone: string;
  role: UserRole;
  canReviewOthers?: boolean;
  canReviewSalary?: boolean;
  workRole?: string | null;
  hasOpsAccess?: boolean;
  hasCashAccess?: boolean;
  cashCountStartAt?: number | null;
  /** Vikram sir turned on the new simple screens for this supervisor (sent by /api/ledger/bootstrap) */
  newUi?: boolean;
}

export interface ReviewDirectoryResponse {
  sites: SiteItem[];
  supervisors: Array<{ id: string; name: string; isActive: boolean }>;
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
  receivedSource?: 'owner_handover' | 'party_client' | 'owner_direct' | null;
  payerName?: string | null;
  verificationStatus?: 'verified' | 'unverified' | null;
  verifiedAt?: number | null;
  limitAtSavePaise?: number;
  isLargeFlagged?: boolean;
  flagReason?: string | null;
  reviewStatus?: 'unreviewed' | 'queried' | 'checked';
  reviewedAt?: number | null;
  reviews?: TransactionReviewEntry[];
  reviewerNotes?: ReviewerNoteEntry[];
  cancelledAt: number | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  createdAt: number;
  updatedAt: number;
  canEdit: boolean;
}

export interface TransactionReviewEntry {
  id: string;
  transactionId: string;
  actorId: string;
  actorName: string;
  actorRole: 'owner' | 'supervisor';
  action: 'checked' | 'query' | 'reply' | 'reopened';
  note: string;
  photoKey: string | null;
  createdAt: number;
}

export interface ReviewerNoteEntry {
  id: string;
  transactionId: string;
  authorId: string;
  authorName: string;
  note: string;
  createdAt: number;
}

export interface CorrectionRequestItem {
  id: string;
  transactionId: string;
  requestedBy: string;
  requesterName: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  origAmountPaise: number;
  newAmountPaise: number | null;
  origType: TxnType;
  newType: TxnType | null;
  origSiteId: string;
  origSiteName: string;
  newSiteId: string | null;
  newSiteName: string | null;
  origMode: PaymentMode;
  newMode: PaymentMode | null;
  reviewedBy: string | null;
  reviewerName: string | null;
  reviewedAt: number | null;
  reviewNote: string | null;
  createdAt: number;
  txnDate: string;
  headNameEn: string;
  headNameHi: string;
}

export interface CashHandoverItem {
  id: string;
  ownerId: string;
  ownerName: string;
  supervisorId: string;
  supervisorName: string;
  siteId: string;
  siteName: string;
  siteCode: string;
  amountPaise: number;
  mode: PaymentMode;
  handoverDate: string;
  note: string;
  status: 'pending' | 'confirmed' | 'disputed' | 'cancelled';
  disputeReason: string | null;
  respondedAt: number | null;
  cancelledAt?: number | null;
  cancelledBy?: string | null;
  cancelReason?: string | null;
  transactionId: string | null;
  createdAt: number;
}

export interface CashCountItem {
  id: string;
  supervisorId: string;
  supervisorName?: string;
  countedPaise: number;
  expectedPaise: number | null;
  differencePaise: number | null;
  balanceHidden?: boolean;
  note: string;
  countKind: 'weekly' | 'surprise';
  isBaselineAccepted: boolean;
  canAcceptBaseline?: boolean;
  acceptedAt: number | null;
  voidedAt?: number | null;
  voidedBy?: string | null;
  voidReason?: string | null;
  createdAt: number;
}

export interface SurpriseCountRequestItem {
  id: string;
  supervisorId: string;
  supervisorName?: string;
  balanceHidden?: boolean;
  note: string;
  status: 'pending' | 'submitted';
  cashCountId: string | null;
  requestedAt: number;
  submittedAt: number | null;
  countedPaise?: number | null;
  expectedPaise?: number | null;
  differencePaise?: number | null;
}

export interface CashCountStatusResponse {
  enabled?: boolean;
  cashCountStartAt?: number | null;
  lastCount: CashCountItem | null;
  firstCountId: string | null;
  hasAcceptedBaseline: boolean;
  pendingSurpriseRequest: SurpriseCountRequestItem | null;
  hasPendingHandover?: boolean;
  hasPendingSalaryConfirmation?: boolean;
  heldSalaryCashPaise?: number;
  siteExpectedCashPaise?: number;
  isOverdue: boolean;
  voidedWeeklyRecount?: boolean;
  balanceHidden: boolean;
  daysSinceLast: number;
  recentCounts: CashCountItem[];
}

export interface AdminCashCountsResponse {
  salaryVisible?: boolean;
  supervisors: Array<{
    supervisorId: string;
    supervisorName: string;
    phone: string;
    isActive: boolean;
    cashCountsEnabled?: boolean;
    cashCountStartAt?: number | null;
    balanceHidden?: boolean;
    expectedCashPaise: number | null;
    siteExpectedCashPaise?: number | null;
    heldSalaryCashPaise?: number | null;
    lastCount: CashCountItem | null;
    firstCountId: string | null;
    hasAcceptedBaseline: boolean;
    pendingSurpriseRequest: SurpriseCountRequestItem | null;
    isOverdue: boolean;
    daysSinceLast: number;
  }>;
  counts: CashCountItem[];
  surpriseRequests: SurpriseCountRequestItem[];
}

export interface OwnerMoneyToCheckItem {
  id: string;
  supervisorId: string;
  supervisorName: string;
  siteName: string;
  amountPaise: number;
  mode: PaymentMode;
  txnDate: string;
  details: string;
  hasPhoto: boolean;
  reviewStatus: string | null;
  lastQuestion: string | null;
  createdAt: number;
  /** A handover entered by Vikram sir for the same person and amount within 7 days */
  similarHandoverDate: string | null;
}

export interface DailySummaryResponse {
  today: string;
  salaryVisible?: boolean;
  supervisors: Array<{
    supervisorId: string;
    supervisorName: string;
    phone: string;
    isActive: boolean;
    cashCountsEnabled?: boolean;
    cashCountStartAt?: number | null;
    balanceHidden?: boolean;
    todayCashReceivedPaise: number | null;
    todayCashSpentPaise: number | null;
    todayTotalReceivedPaise?: number | null;
    todayTotalSpentPaise?: number | null;
    expectedCashInHandPaise: number | null;
    netBalancePaise?: number | null;
    siteExpectedCashInHandPaise?: number | null;
    heldSalaryCashPaise?: number | null;
    lastCountDifferencePaise: number | null;
    isOverdue: boolean;
    hasPendingSurprise: boolean;
  }>;
  /** Money from Vikram sir that supervisors wrote themselves, waiting for his tick (oldest first) */
  ownerMoneyToCheck?: OwnerMoneyToCheckItem[];
  pending: {
    ownerMoneyToCheckCount?: number;
    unreviewedCount: number;
    flaggedCount: number;
    correctionRequestsCount: number;
    unconfirmedHandoversCount: number;
    disputedHandoversCount: number;
    unverifiedClientMoneyCount: number;
    cashCountDifferencesCount: number;
    overdueCountsCount: number;
    pendingSurpriseCountsCount: number;
    reviewerNotesCount?: number;
    fuelAmountMismatchCount?: number;
    salaryAwaitingCourierCount?: number;
    salaryOverdueDepositCount?: number;
    salaryMismatchCount?: number;
    salaryAwaitingPayeeCount?: number;
  };
}

export interface SalaryPayeeItem {
  id: string;
  name: string;
  linkedUserId: string | null;
  linkedUserName: string | null;
  note: string;
  isActive: boolean;
  advanceBalancePaise?: number;
  totalSalaryPaidPaise?: number;
  createdAt: number;
}

export interface SalaryMonthlyRow {
  payeeId: string;
  payeeName: string;
  month: string;
  salaryPaidPaise: number;
  advancesPaise: number;
  recoveriesPaise: number;
  runningAdvanceBalancePaise: number;
}

export interface SalaryPaymentItem {
  id: string;
  payeeId: string;
  payeeName: string;
  payeeHasAccount: boolean;
  month: string;
  kind: 'salary' | 'advance' | 'recovery';
  method: 'direct_bank' | 'cash_courier' | 'recovery';
  amountPaise: number;
  paymentDate: string;
  note: string;
  siteId: string | null;
  siteName: string | null;
  siteCode: string | null;
  proofPhotoKey: string | null;
  courierSupervisorId: string | null;
  courierName: string | null;
  courierConfirmedAt: number | null;
  courierDepositedAt: number | null;
  depositedAmountPaise: number | null;
  depositSlipKey: string | null;
  depositMismatchFlag: boolean;
  mismatchResolvedAt: number | null;
  payeeConfirmedAt: number | null;
  payeeConfirmedBy: string | null;
  cancelledAt: number | null;
  cancelReason: string | null;
  createdAt: number;
}

export interface AdminSalaryPaymentsResponse {
  payments: SalaryPaymentItem[];
  monthlySummary: SalaryMonthlyRow[];
  advanceBalances: Array<{
    payeeId: string;
    payeeName: string;
    isActive: boolean;
    totalSalaryPaidPaise: number;
    totalAdvancesPaise: number;
    totalRecoveriesPaise: number;
    currentAdvanceBalancePaise: number;
  }>;
}

export interface CourierSalaryJobItem {
  id: string;
  payeeName: string;
  amountPaise: number;
  paymentDate: string;
  courierConfirmedAt: number | null;
  courierDepositedAt: number | null;
  depositedAmountPaise: number | null;
  depositMismatchFlag: boolean;
  hasDepositSlip: boolean;
  cancelledAt: number | null;
  cancelReason: string | null;
}

export interface PayeeMySalaryResponse {
  payee: {
    id: string;
    name: string;
    note: string;
    isActive: boolean;
  } | null;
  payments: Array<{
    id: string;
    month: string;
    kind: 'salary' | 'advance' | 'recovery';
    method: 'direct_bank' | 'cash_courier' | 'recovery';
    amountPaise: number;
    paymentDate: string;
    note: string;
    siteName: string | null;
    hasProofPhoto: boolean;
    hasDepositSlip: boolean;
    courierName: string | null;
    courierConfirmedAt: number | null;
    courierDepositedAt: number | null;
    depositedAmountPaise: number | null;
    depositMismatchFlag?: boolean;
    payeeConfirmedAt: number | null;
    cancelledAt: number | null;
    cancelReason: string | null;
  }>;
  monthlySummary: Array<{
    month: string;
    salaryPaidPaise: number;
    advancesPaise: number;
    recoveriesPaise: number;
    runningAdvanceBalancePaise: number;
  }>;
  currentAdvanceBalancePaise: number;
}

export interface TransactionsResponse {
  transactions: TransactionItem[];
  balanceHidden?: boolean;
  selfBalanceHidden?: boolean;
  summary: {
    receivedPaise: number;
    paidPaise: number;
    balancePaise: number;
    count: number;
  };
  totalCount: number;
  limit: number;
  isTruncated: boolean;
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
    isActive?: boolean;
    receivedPaise: number;
    paidPaise: number;
    count: number;
  }>;
}

export interface AdminOverview {
  users: Array<{
    id: string;
    name: string;
    phone: string;
    role: 'owner' | 'supervisor';
    canReviewOthers?: boolean;
    canReviewSalary?: boolean;
    workRole?: string | null;
    hasOpsAccess?: boolean;
    hasCashAccess?: boolean;
    reportsTo?: string | null;
    cashCountStartAt?: number | null;
    lastSeenAt?: number | null;
    failedAttempts: number;
    lockedUntil: number | null;
    isActive: boolean;
    siteIds: string[];
    newUi?: boolean;
  }>;
  workRoles?: Array<{ id: string; name: string; isActive: boolean }>;
  sites: SiteItem[];
  categories: CategoryItem[];
  heads: HeadItem[];
  largeExpenseLimitPaise: number;
  auditLogs: Array<{
    id: string;
    entityType: string;
    entityId: string;
    actorId: string;
    actorName: string;
    action: string;
    beforeJson: string | null;
    afterJson: string | null;
    createdAt: number;
  }>;
}

export async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const signal =
    init?.signal ??
    (typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
      ? AbortSignal.timeout(15_000)
      : undefined);

  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    signal,
    headers: {
      ...(init?.body && !(init.body instanceof Blob) ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  let parsed: ({ error?: string; code?: string } & T) | null = null;
  if (text) {
    try {
      parsed = JSON.parse(text) as { error?: string; code?: string } & T;
    } catch {
      if (res.ok) {
        throw new ApiError('Unexpected response from server. Please refresh.', res.status);
      }
    }
  }

  if (!res.ok) {
    throw new ApiError(parsed?.error ?? `Request failed (${res.status})`, res.status, parsed?.code, parsed ?? undefined);
  }
  if (!parsed) {
    throw new ApiError('Empty response from server', res.status);
  }
  return parsed;
}
