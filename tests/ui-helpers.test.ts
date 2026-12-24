import { describe, expect, it } from 'vitest';
import {
  buildSupervisorTodoItems,
  isValidFourDigitPin,
  sanitizeFourDigitPinInput,
  shouldShowMainAttachPhoto,
} from '../src/client/lib/uiHelpers';

describe('PIN dialog input helpers', () => {
  it('strips non-digits, truncates to 4 digits, and validates exact 4-digit PINs', () => {
    expect(sanitizeFourDigitPinInput('12a34b56')).toBe('1234');
    expect(sanitizeFourDigitPinInput('0 9-8*7')).toBe('0987');
    expect(isValidFourDigitPin('123')).toBe(false);
    expect(isValidFourDigitPin('12345')).toBe(false);
    expect(isValidFourDigitPin('1234')).toBe(true);
  });
});

describe('buildSupervisorTodoItems', () => {
  it('returns empty list when nothing is waiting', () => {
    expect(
      buildSupervisorTodoItems({
        pendingSurprise: false,
        overdueWeekly: false,
        voidedWeeklyRecount: false,
        pendingHandoversCount: 0,
        courierWaitingCount: 0,
        unsyncedCount: 0,
      })
    ).toEqual([]);
  });

  it('combines waiting counts, handovers, courier salary, and offline queue with correct target tabs', () => {
    const items = buildSupervisorTodoItems({
      pendingSurprise: true,
      overdueWeekly: true,
      voidedWeeklyRecount: true,
      pendingHandoversCount: 2,
      courierWaitingCount: 1,
      unsyncedCount: 3,
    });
    expect(items.map((i) => ({ key: i.key, targetTab: i.targetTab, count: i.count }))).toEqual([
      { key: 'surprise_count', targetTab: 'counts', count: 1 },
      { key: 'pending_handover', targetTab: 'handovers', count: 2 },
      { key: 'courier_salary', targetTab: 'courier-salary', count: 1 },
      { key: 'offline_queue', targetTab: 'history', count: 3 },
    ]);
  });

  it('shows weekly overdue / voided recount item when no surprise count is pending', () => {
    const items = buildSupervisorTodoItems({
      cashCountsEnabled: true,
      pendingSurprise: false,
      overdueWeekly: true,
      voidedWeeklyRecount: true,
      pendingHandoversCount: 0,
      courierWaitingCount: 0,
      unsyncedCount: 0,
    });
    expect(items).toEqual([
      { key: 'weekly_count', targetTab: 'counts', count: 1, urgent: true },
    ]);
  });

  it('hides surprise and weekly cash count reminders when cashCountsEnabled is false', () => {
    const items = buildSupervisorTodoItems({
      cashCountsEnabled: false,
      pendingSurprise: true,
      overdueWeekly: true,
      voidedWeeklyRecount: true,
      pendingHandoversCount: 1,
      courierWaitingCount: 0,
      unsyncedCount: 0,
    });
    expect(items).toEqual([
      { key: 'pending_handover', targetTab: 'handovers', count: 1, urgent: false },
    ]);
  });
});

describe('shouldShowMainAttachPhoto', () => {
  it('hides main Attach Photo on queried entries so only the reply photo button shows', () => {
    expect(
      shouldShowMainAttachPhoto({ receiptKey: null, cancelledAt: null, reviewStatus: 'unreviewed' })
    ).toBe(true);
    expect(
      shouldShowMainAttachPhoto({ receiptKey: null, cancelledAt: null, reviewStatus: 'queried' })
    ).toBe(false);
    expect(
      shouldShowMainAttachPhoto({ receiptKey: 'r/1.jpg', cancelledAt: null, reviewStatus: 'unreviewed' })
    ).toBe(false);
    expect(
      shouldShowMainAttachPhoto({ receiptKey: null, cancelledAt: 12345, reviewStatus: 'unreviewed' })
    ).toBe(false);
  });
});
