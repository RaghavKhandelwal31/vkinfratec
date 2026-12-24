export function sanitizeFourDigitPinInput(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 4);
}

export function isValidFourDigitPin(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

export interface SupervisorTodoInput {
  cashCountsEnabled?: boolean;
  pendingSurprise: boolean;
  overdueWeekly: boolean;
  voidedWeeklyRecount: boolean;
  pendingHandoversCount: number;
  courierWaitingCount: number;
  unsyncedCount: number;
}

export type SupervisorTodoKey =
  | 'surprise_count'
  | 'weekly_count'
  | 'pending_handover'
  | 'courier_salary'
  | 'offline_queue';

export type SupervisorTodoTarget = 'counts' | 'handovers' | 'courier-salary' | 'history';

export interface SupervisorTodoItem {
  key: SupervisorTodoKey;
  targetTab: SupervisorTodoTarget;
  count: number;
  urgent: boolean;
}

export function buildSupervisorTodoItems(input: SupervisorTodoInput): SupervisorTodoItem[] {
  const items: SupervisorTodoItem[] = [];
  if (input.cashCountsEnabled !== false) {
    if (input.pendingSurprise) {
      items.push({ key: 'surprise_count', targetTab: 'counts', count: 1, urgent: true });
    } else if (input.overdueWeekly) {
      items.push({
        key: 'weekly_count',
        targetTab: 'counts',
        count: 1,
        urgent: input.voidedWeeklyRecount,
      });
    }
  }
  if (input.pendingHandoversCount > 0) {
    items.push({
      key: 'pending_handover',
      targetTab: 'handovers',
      count: input.pendingHandoversCount,
      urgent: false,
    });
  }
  if (input.courierWaitingCount > 0) {
    items.push({
      key: 'courier_salary',
      targetTab: 'courier-salary',
      count: input.courierWaitingCount,
      urgent: true,
    });
  }
  if (input.unsyncedCount > 0) {
    items.push({
      key: 'offline_queue',
      targetTab: 'history',
      count: input.unsyncedCount,
      urgent: false,
    });
  }
  return items;
}

export function shouldShowMainAttachPhoto(tx: {
  receiptKey?: string | null;
  cancelledAt?: number | null;
  reviewStatus?: string | null;
}): boolean {
  return !tx.receiptKey && !tx.cancelledAt && tx.reviewStatus !== 'queried';
}

