import {
  AlertTriangle,
  Banknote,
  Calculator,
  ClipboardCheck,
  FileEdit,
  HandCoins,
  RefreshCw,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import { formatINR } from '@shared/money';
import type { DailySummaryResponse } from '../lib/api';
import { OwnerMoneyChecks } from './OwnerMoneyChecks';

export type SummaryTargetScreen =
  | { tab: 'review' }
  | { tab: 'handovers' }
  | { tab: 'counts' }
  | { tab: 'salary' }
  | { tab: 'ops' }
  | { tab: 'audit'; supervisorId?: string; onlyUnverified?: boolean };

interface DailySummaryPanelProps {
  lang: Lang;
  t: Dict;
  summary: DailySummaryResponse | null;
  loading: boolean;
  onRefresh: () => void;
  onNavigate: (target: SummaryTargetScreen) => void;
  /** Vikram sir ticks money that supervisors wrote as received from him (Owner only) */
  canCheckOwnerMoney?: boolean;
  onPreviewUrl?: (url: string) => void;
}

export function DailySummaryPanel({
  lang,
  t,
  summary,
  loading,
  onRefresh,
  onNavigate,
  canCheckOwnerMoney = false,
  onPreviewUrl,
}: DailySummaryPanelProps) {
  const pending = summary?.pending;
  const handoverPendingTotal =
    (pending?.unconfirmedHandoversCount ?? 0) + (pending?.disputedHandoversCount ?? 0);
  const countIssuesTotal =
    (pending?.cashCountDifferencesCount ?? 0) +
    (pending?.overdueCountsCount ?? 0) +
    (pending?.pendingSurpriseCountsCount ?? 0);

  const pendingCards: Array<{
    key: string;
    label: string;
    sublabel: string;
    count: number;
    urgent: boolean;
    Icon: typeof ClipboardCheck;
    target: SummaryTargetScreen;
  }> = [
    {
      key: 'unreviewed',
      label: t.pendingUnreviewedItem,
      sublabel:
        lang === 'hi'
          ? `${pending?.flaggedCount ?? 0} फ्लैग`
          : `${pending?.flaggedCount ?? 0} flagged`,
      count: pending?.unreviewedCount ?? 0,
      urgent: (pending?.flaggedCount ?? 0) > 0,
      Icon: ClipboardCheck,
      target: { tab: 'review' },
    },
    {
      key: 'reviewer-notes',
      label: t.pendingReviewerNotesItem,
      sublabel: lang === 'hi' ? 'जाँचकर्ता ने नोट जोड़ा है' : 'Flagged with reviewer comments',
      count: pending?.reviewerNotesCount ?? 0,
      urgent: (pending?.reviewerNotesCount ?? 0) > 0,
      Icon: ClipboardCheck,
      target: { tab: 'review' },
    },
    {
      key: 'corrections',
      label: t.pendingCorrectionsItem,
      sublabel: lang === 'hi' ? 'विक्रम सर की मंज़ूरी बाकी' : 'Awaiting approval',
      count: pending?.correctionRequestsCount ?? 0,
      urgent: (pending?.correctionRequestsCount ?? 0) > 0,
      Icon: FileEdit,
      target: { tab: 'audit' },
    },
    {
      key: 'handovers',
      label: t.pendingHandoversItem,
      sublabel:
        lang === 'hi'
          ? `${pending?.unconfirmedHandoversCount ?? 0} बाकी • ${pending?.disputedHandoversCount ?? 0} विवाद`
          : `${pending?.unconfirmedHandoversCount ?? 0} unconfirmed • ${pending?.disputedHandoversCount ?? 0} disputed`,
      count: handoverPendingTotal,
      urgent: (pending?.disputedHandoversCount ?? 0) > 0,
      Icon: HandCoins,
      target: { tab: 'handovers' },
    },
    {
      key: 'unverified',
      label: t.pendingUnverifiedItem,
      sublabel: lang === 'hi' ? 'सत्यापन बाकी' : 'Needs verification',
      count: pending?.unverifiedClientMoneyCount ?? 0,
      urgent: (pending?.unverifiedClientMoneyCount ?? 0) > 0,
      Icon: ShieldAlert,
      target: { tab: 'audit', onlyUnverified: true },
    },
    {
      key: 'counts',
      label: t.pendingCountIssuesItem,
      sublabel:
        lang === 'hi'
          ? `${pending?.cashCountDifferencesCount ?? 0} अंतर • ${pending?.overdueCountsCount ?? 0} बाकी`
          : `${pending?.cashCountDifferencesCount ?? 0} diff • ${pending?.overdueCountsCount ?? 0} overdue`,
      count: countIssuesTotal,
      urgent: countIssuesTotal > 0,
      Icon: Calculator,
      target: { tab: 'counts' },
    },
    ...(summary?.salaryVisible === false
      ? []
      : [
          {
            key: 'salary-courier',
            label: t.pendingSalaryAwaitingCourier,
            sublabel: lang === 'hi' ? 'कोरियर ने पैसा लिया या नहीं' : 'Courier receipt confirmation',
            count: pending?.salaryAwaitingCourierCount ?? 0,
            urgent: (pending?.salaryAwaitingCourierCount ?? 0) > 0,
            Icon: Banknote,
            target: { tab: 'salary' as const },
          },
          {
            key: 'salary-overdue',
            label: t.pendingSalaryOverdueDeposit,
            sublabel: lang === 'hi' ? '2 दिन से अधिक बिना जमा' : 'Deposit slip pending 2+ days',
            count: pending?.salaryOverdueDepositCount ?? 0,
            urgent: (pending?.salaryOverdueDepositCount ?? 0) > 0,
            Icon: Banknote,
            target: { tab: 'salary' as const },
          },
          {
            key: 'salary-mismatch',
            label: t.pendingSalaryMismatch,
            sublabel: lang === 'hi' ? 'जमा राशि और दी गई राशि अलग' : 'Deposited amount differs',
            count: pending?.salaryMismatchCount ?? 0,
            urgent: (pending?.salaryMismatchCount ?? 0) > 0,
            Icon: AlertTriangle,
            target: { tab: 'salary' as const },
          },
          {
            key: 'salary-payee',
            label: t.pendingSalaryAwaitingPayee,
            sublabel: lang === 'hi' ? 'कर्मचारी को पैसा मिलना बाकी' : 'Payee receipt not yet confirmed',
            count: pending?.salaryAwaitingPayeeCount ?? 0,
            urgent: false,
            Icon: Banknote,
            target: { tab: 'salary' as const },
          },
        ]),
    ...((pending?.fuelAmountMismatchCount ?? 0) > 0
      ? [
          {
            key: 'fuel-mismatch',
            label: lang === 'hi' ? 'डीज़ल बिल अंतर (>2%)' : 'Fuel bill mismatch (>2%)',
            sublabel: lang === 'hi' ? 'लीटर × रेट और दर्ज रकम अलग' : 'Entered amount differs from litres × rate',
            count: pending?.fuelAmountMismatchCount ?? 0,
            urgent: true,
            Icon: AlertTriangle,
            target: { tab: 'ops' as const },
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5 pb-12">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900">{t.dailySummaryTitle}</h1>
          {summary ? (
            <div className="text-xs font-mono-num text-slate-500">{summary.today}</div>
          ) : null}
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className="min-h-11 px-3.5 rounded-xl bg-white border border-[#E2DFD7] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{lang === 'hi' ? 'रिफ्रेश' : 'Refresh'}</span>
        </button>
      </div>

      {canCheckOwnerMoney && summary?.ownerMoneyToCheck?.length ? (
        <OwnerMoneyChecks
          lang={lang}
          items={summary.ownerMoneyToCheck}
          total={summary.pending.ownerMoneyToCheckCount ?? summary.ownerMoneyToCheck.length}
          onChanged={onRefresh}
          onPreviewUrl={onPreviewUrl}
        />
      ) : null}

      {/* Pending Action Items */}
      <section className="space-y-2.5">
        <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
          <AlertTriangle className="w-4 h-4 text-amber-600" />
          {t.pendingActionsTitle}
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {pendingCards.map(({ key, label, sublabel, count, urgent, Icon, target }) => (
            <button
              key={key}
              type="button"
              onClick={() => onNavigate(target)}
              className={`text-left p-3.5 rounded-2xl border-2 transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                count > 0
                  ? urgent
                    ? 'bg-orange-50 border-orange-300 hover:bg-orange-100/70'
                    : 'bg-amber-50 border-amber-300 hover:bg-amber-100/70'
                  : 'bg-white border-[#E2DFD7] hover:bg-slate-50'
              }`}
            >
              <div className="min-w-0 flex items-start gap-2.5">
                <Icon className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="font-bold text-sm text-slate-900 leading-tight">{label}</div>
                  <div className="text-[11px] text-slate-600 mt-0.5">{sublabel}</div>
                </div>
              </div>
              <span
                className={`font-mono-num font-extrabold text-lg px-2.5 py-0.5 rounded-xl shrink-0 ${
                  count > 0 ? 'bg-[#1E293B] text-white' : 'bg-slate-100 text-slate-500'
                }`}
              >
                {count}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Per-Supervisor Today's Summary & Net Balance */}
      <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-3">
        <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
          <UserCheck className="w-4 h-4 text-amber-600" />
          {t.todayTotalIn} / {t.todayTotalOut} / {t.netBalanceLabel}
        </h2>
        {!summary || summary.supervisors.length === 0 ? (
          <div className="text-sm text-slate-500">{t.noEntries}</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {summary.supervisors.map((s) => {
              if (s.balanceHidden) {
                return (
                  <div
                    key={s.supervisorId}
                    className="w-full text-left py-3 px-2 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                        <span>{s.supervisorName}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-bold">
                          {s.hasPendingSurprise ? t.surpriseRequestedBadge : t.countOverdueBadge}
                        </span>
                      </div>
                      <div className="text-xs font-bold text-amber-900">
                        {t.balanceHiddenNotice}
                      </div>
                    </div>
                  </div>
                );
              }
              const expectedPaise = s.expectedCashInHandPaise ?? 0;
              const netPaise = s.netBalancePaise ?? expectedPaise;
              const todayCashIn = s.todayCashReceivedPaise ?? 0;
              const todayCashOut = s.todayCashSpentPaise ?? 0;
              const todayIn = s.todayTotalReceivedPaise ?? todayCashIn;
              const todayOut = s.todayTotalSpentPaise ?? todayCashOut;
              const showCashNote =
                expectedPaise !== netPaise || (s.heldSalaryCashPaise ?? 0) > 0;
              return (
                <button
                  key={s.supervisorId}
                  type="button"
                  onClick={() => onNavigate({ tab: 'audit', supervisorId: s.supervisorId })}
                  className="w-full text-left py-3 hover:bg-[#F7F5F0]/60 rounded-xl px-2 transition-colors cursor-pointer space-y-2 overflow-hidden"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1.5">
                    <div className="font-bold text-slate-900 flex items-center gap-1.5 flex-wrap min-w-0">
                      <span className="break-words">{s.supervisorName}</span>
                      {!s.isActive ? (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-100 text-red-800 font-bold">
                          {t.inactive}
                        </span>
                      ) : null}
                      {s.isOverdue ? (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-100 text-red-800 font-bold">
                          {t.countOverdueBadge}
                        </span>
                      ) : null}
                    </div>
                    <div className="text-left sm:text-right min-w-0">
                      <div
                        className={`font-mono-num font-extrabold text-sm flex flex-wrap items-center gap-x-1.5 gap-y-1 sm:justify-end ${
                          netPaise < 0 ? 'text-[#B91C1C]' : 'text-[#1E293B]'
                        }`}
                      >
                        <span className="whitespace-nowrap">
                          {t.netBalanceLabel}: {formatINR(netPaise)}
                        </span>
                        {netPaise < 0 ? (
                          <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-red-100 text-red-800 whitespace-nowrap">
                            {t.reimburseNote} {formatINR(-netPaise)}
                          </span>
                        ) : null}
                      </div>
                      {showCashNote ? (
                        <div className="text-[11px] font-semibold text-slate-600 font-mono-num flex flex-wrap sm:justify-end gap-x-1.5 mt-0.5">
                          <span className="whitespace-nowrap">
                            {t.expectedCashInHand}: {formatINR(expectedPaise)}
                          </span>
                          {(s.heldSalaryCashPaise ?? 0) > 0 ? (
                            <span className="text-amber-800 font-bold whitespace-nowrap">
                              ({t.salarySiteExpectedLine}:{' '}
                              {formatINR(s.siteExpectedCashInHandPaise ?? expectedPaise)} +{' '}
                              {t.salaryHeldCashLine}: {formatINR(s.heldSalaryCashPaise ?? 0)})
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 text-emerald-900 font-semibold min-w-0">
                      <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                        <span>{t.todayTotalIn}:</span>
                        <span className="font-mono-num font-extrabold whitespace-nowrap">
                          +{formatINR(todayIn)}
                        </span>
                        {todayIn !== todayCashIn ? (
                          <span className="text-[10px] text-emerald-800/80 font-mono-num whitespace-nowrap">
                            ({t.cash}: +{formatINR(todayCashIn)})
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <div className="bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5 text-red-900 font-semibold min-w-0">
                      <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                        <span>{t.todayTotalOut}:</span>
                        <span className="font-mono-num font-extrabold whitespace-nowrap">
                          -{formatINR(todayOut)}
                        </span>
                        {todayOut !== todayCashOut ? (
                          <span className="text-[10px] text-red-800/80 font-mono-num whitespace-nowrap">
                            ({t.cash}: -{formatINR(todayCashOut)})
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
