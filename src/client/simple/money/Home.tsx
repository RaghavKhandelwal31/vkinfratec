import {
  ArrowDownLeft,
  ArrowUpRight,
  Calculator,
  Check,
  ChevronRight,
  CloudUpload,
  HandCoins,
  IndianRupee,
  Lock,
  MapPin,
  MessageCircleQuestion,
  PartyPopper,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';
import { todayIST } from '@shared/money';
import { getWaitingCourierJobs } from '../../lib/salaryView';
import { dayLabel, useSimple } from '../context';
import { Btn, Card, inr, NetPill, Note, SectionTitle } from '../kit';
import { EntryRow, hasReplied, isOwnerMoneyWrittenByMe, latestQuestion } from './shared';
import { useState } from 'react';
import { apiJson } from '../../lib/api';
import { errorText } from '../context';

export function TodoRow({
  Icon,
  tone,
  title,
  sub,
  action,
  onClick,
}: {
  Icon: LucideIcon;
  tone: 'amber' | 'out' | 'info' | 'in';
  title: string;
  sub?: string;
  action?: string;
  onClick?: () => void;
}) {
  const ring = { amber: 'bg-amber-soft text-amber-ink', out: 'bg-out-soft text-out', info: 'bg-info-soft text-info', in: 'bg-in-soft text-in' }[tone];
  return (
    <Card className="p-4" onClick={onClick}>
      <span className="flex items-center gap-3">
        <span className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${ring}`}>
          <Icon className="w-7 h-7" strokeWidth={2.2} />
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-[17px] font-bold leading-snug">{title}</span>
          {sub ? <span className="block text-[14px] text-ink-3 leading-snug line-clamp-2">{sub}</span> : null}
        </span>
        {action ? (
          <span className="shrink-0 inline-flex items-center gap-0.5 min-h-10 pl-3 pr-2 rounded-xl bg-ink text-white text-[15px] font-bold font-head">
            {action}
            <ChevronRight className="w-4 h-4" />
          </span>
        ) : null}
      </span>
    </Card>
  );
}

export function SupervisorHome() {
  const app = useSimple();
  const { tr, lang, session } = app;
  const { bootstrap, ledger, handovers, countStatus, outbox } = session;
  const user = bootstrap.user;
  const today = todayIST();
  const txs = ledger?.transactions ?? [];
  const todayTx = txs.filter((t) => t.txnDate === today && !t.cancelledAt);
  const inToday = todayTx.filter((t) => t.type === 'received').reduce((s, t) => s + t.amountPaise, 0);
  const outToday = todayTx.filter((t) => t.type === 'paid').reduce((s, t) => s + t.amountPaise, 0);
  const pendingHandovers = handovers.filter((h) => h.status === 'pending');
  const questions = txs.filter((t) => t.reviewStatus === 'queried' && !t.cancelledAt && !hasReplied(t));
  const countsOn = countStatus ? countStatus.enabled !== false : Boolean(user.cashCountStartAt);
  const countDue = countsOn && Boolean(countStatus?.pendingSurpriseRequest || countStatus?.isOverdue);
  const balanceHidden = Boolean(ledger?.balanceHidden || countStatus?.balanceHidden);
  const unsent = outbox.length;
  const courierWaiting = getWaitingCourierJobs(session.courierJobs).length;
  const firstName = user.name.split(' ')[0] ?? user.name;
  const nothingToDo = !pendingHandovers.length && !questions.length && !countDue && !unsent && !courierWaiting;
  const [busyId, setBusyId] = useState<string | null>(null);

  const confirmHandover = async (id: string) => {
    if (busyId) return;
    setBusyId(id);
    try {
      await apiJson(`/api/ledger/handovers/${id}/confirm`, { method: 'POST' });
      app.showToast(tr('पैसा मिल गया — हिसाब में जुड़ गया ✓', 'Got it — added to your account ✓'));
      await Promise.all([session.reloadHandovers(), session.reloadLedger(), session.reloadCountStatus()]);
    } catch (err) {
      app.showToast(errorText(err, lang), 'warn');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="scroll-area flex-1">
        <div className="bg-ink text-white px-4 pt-3 pb-[76px] relative overflow-hidden">
          <IndianRupee aria-hidden className="absolute -right-6 -top-4 w-44 h-44 text-white/[0.05] rotate-12" strokeWidth={1.5} />
          <div className="flex items-start justify-between gap-2 relative">
            <div className="min-w-0">
              <p className="text-[15px] text-white/70 font-semibold">{tr('नमस्ते', 'Namaste')},</p>
              <h1 className="font-head text-[28px] font-extrabold leading-tight truncate">
                {firstName} {tr('जी', 'ji')}
              </h1>
              <p className="flex items-center gap-1 text-[14px] text-amber font-semibold mt-0.5 min-w-0">
                <MapPin className="w-4 h-4 shrink-0" aria-hidden />
                <span className="truncate">{bootstrap.sites[0]?.name ?? tr('कोई साइट नहीं', 'No site')}</span>
                {bootstrap.sites.length > 1 ? <span className="text-white/60 font-medium">+{bootstrap.sites.length - 1}</span> : null}
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0 pt-1">
              <NetPill onDark />
            </div>
          </div>
        </div>

        <div className="px-4 -mt-[64px] relative">
          {balanceHidden ? (
            <Card className="p-4 border-amber/60">
              <div className="flex items-center gap-3">
                <span className="w-12 h-12 rounded-2xl bg-amber-soft text-amber-ink flex items-center justify-center shrink-0">
                  <Lock className="w-6 h-6" strokeWidth={2.4} />
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-[15px] font-bold text-ink-3">{tr('आपके पास बचा पैसा', 'Money left with you')}</p>
                  <p className="text-[16px] font-bold text-ink leading-snug">{tr('पहले अपना कैश गिनें, फिर दिखेगा', 'Count your cash first to see it')}</p>
                </div>
              </div>
              {countsOn ? (
                <Btn tone="amber" size="md" icon={Calculator} className="w-full mt-3" onClick={() => app.push({ name: 'count' })}>
                  {tr('अभी गिनें', 'Count now')}
                </Btn>
              ) : null}
            </Card>
          ) : (
            <Card className="px-4 pt-3 pb-3.5">
              <p className="text-[15px] font-bold text-ink-3">{tr('आपके पास बचा पैसा', 'Money left with you')}</p>
              <p className="num text-[42px] font-extrabold text-ink leading-tight">{ledger ? inr(ledger.summary.balancePaise) : '—'}</p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-[15px] font-semibold mt-0.5">
                <span className="text-in">
                  {tr('आज आया', 'In today')} {inr(inToday)}
                </span>
                <span className="text-out">
                  {tr('आज गया', 'Out today')} {inr(outToday)}
                </span>
              </div>
            </Card>
          )}

          <div className="grid grid-cols-2 gap-3 mt-4">
            <BigButton kind="in" label={tr('पैसा आया', 'Money In')} sub={tr('किसी से मिला', 'You received')} onClick={() => app.push({ name: 'entry', kind: 'in' })} />
            <BigButton kind="out" label={tr('पैसा गया', 'Money Out')} sub={tr('खर्च किया', 'You spent')} onClick={() => app.push({ name: 'entry', kind: 'out' })} />
          </div>

          <SectionTitle>{tr('ज़रूरी काम', 'To do')}</SectionTitle>
          <div className="space-y-3">
            {pendingHandovers.map((h) => {
              // The supervisor may already have written this money themselves (Money In → From Vikram sir)
              const alreadyWritten = txs.find(
                (t) =>
                  isOwnerMoneyWrittenByMe(t) &&
                  !t.cancelledAt &&
                  t.amountPaise === h.amountPaise &&
                  Math.abs(Date.parse(t.txnDate) - Date.parse(h.handoverDate)) <= 7 * 86_400_000
              );
              return (
                <Card key={h.id} className="overflow-hidden">
                  {alreadyWritten ? (
                    <div className="px-4 pt-4">
                      <Note tone="warn">
                        {tr(
                          `आपने ${inr(alreadyWritten.amountPaise)} (${dayLabel(alreadyWritten.txnDate, lang)}) पहले ही खुद लिख दिया था। अगर यह वही पैसा है, तो "नहीं" दबाएं और "पहले ही लिख दिया था" चुनें।`,
                          `You already wrote ${inr(alreadyWritten.amountPaise)} (${dayLabel(alreadyWritten.txnDate, lang)}) yourself. If this is the same money, tap "No" and choose "I already wrote it".`
                        )}
                      </Note>
                    </div>
                  ) : null}
                  <div className="flex gap-3 p-4 pb-3">
                    <span className="w-12 h-12 rounded-2xl bg-amber-soft text-amber-ink flex items-center justify-center shrink-0">
                      <HandCoins className="w-7 h-7" strokeWidth={2.2} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[17px] font-bold leading-snug">
                        {tr(`विक्रम सर ने ${inr(h.amountPaise)} भेजे`, `Vikram sir sent ${inr(h.amountPaise)}`)}
                      </p>
                      <p className="text-[14px] text-ink-3 leading-snug">
                        {dayLabel(h.handoverDate, lang)} • {h.siteName}
                        {h.note ? ` • ${h.note}` : ''}
                      </p>
                      <p className="text-[15px] font-bold text-ink-2 mt-1">{tr('क्या आपको पूरे पैसे मिल गए?', 'Did you get all of it?')}</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-[1.4fr_1fr] gap-2 px-4 pb-4">
                    <Btn tone="in" size="md" icon={Check} busy={busyId === h.id} disabled={!session.online} onClick={() => void confirmHandover(h.id)}>
                      {tr('हाँ, मिल गए', 'Yes, got it')}
                    </Btn>
                    <Btn tone="white" size="md" icon={X} disabled={!session.online} onClick={() => app.openSheet({ kind: 'handover', id: h.id, problem: true })}>
                      {tr('नहीं', 'No')}
                    </Btn>
                  </div>
                </Card>
              );
            })}

            {countDue ? (
              <TodoRow
                Icon={Calculator}
                tone="amber"
                title={countStatus?.pendingSurpriseRequest ? tr('विक्रम सर ने कैश गिनती माँगी', 'Vikram sir asked for a cash count') : tr('कैश गिनने का दिन है', 'Time for your cash count')}
                sub={tr('हाथ का पूरा नकद गिनकर लिखें', 'Count all the cash you have and enter it')}
                action={tr('गिनें', 'Count')}
                onClick={() => app.push({ name: 'count' })}
              />
            ) : null}

            {questions.map((q) => (
              <TodoRow
                key={q.id}
                Icon={MessageCircleQuestion}
                tone="out"
                title={tr('विक्रम सर का सवाल', "Vikram sir's question")}
                sub={latestQuestion(q) ?? ''}
                action={tr('जवाब दें', 'Reply')}
                onClick={() => app.openSheet({ kind: 'entry', id: q.id })}
              />
            ))}

            {unsent ? (
              <TodoRow
                Icon={CloudUpload}
                tone="info"
                title={tr(`${unsent} एंट्री फोन में रखी हैं`, `${unsent} entries saved on the phone`)}
                sub={session.online ? tr('दबाकर अभी भेजें', 'Tap to send them now') : tr('नेटवर्क आते ही अपने आप चली जाएंगी', 'They go by themselves when the network is back')}
                action={tr('देखें', 'View')}
                onClick={() => app.goTab('entries')}
              />
            ) : null}

            {courierWaiting ? (
              <TodoRow
                Icon={Wallet}
                tone="amber"
                title={tr(`${courierWaiting} सैलरी पहुँचानी है`, `${courierWaiting} salary to deliver`)}
                sub={tr('यह काम अभी पुराने डिज़ाइन में होता है', 'This is done in the current design for now')}
                action={tr('खोलें', 'Open')}
                onClick={() => session.onUseClassic('courier-salary')}
              />
            ) : null}

            {nothingToDo ? (
              <Card className="p-4 flex items-center gap-3">
                <span className="w-12 h-12 rounded-2xl bg-in-soft text-in flex items-center justify-center shrink-0">
                  <PartyPopper className="w-7 h-7" />
                </span>
                <p className="text-[17px] font-bold">{tr('सब काम पूरा है!', 'All done!')}</p>
              </Card>
            ) : null}
          </div>

          <SectionTitle
            right={
              <button type="button" onClick={() => app.goTab('entries')} className="press text-[15px] font-bold text-info flex items-center min-h-[44px] px-1">
                {tr('सब देखें', 'See all')}
                <ChevronRight className="w-5 h-5" />
              </button>
            }
          >
            {tr('आज की एंट्री', "Today's entries")}
          </SectionTitle>
          <Card className="overflow-hidden mb-5 divide-y divide-line">
            {todayTx.slice(0, 3).map((t) => (
              <EntryRow key={t.id} tx={t} onClick={() => app.openSheet({ kind: 'entry', id: t.id })} />
            ))}
            {todayTx.length === 0 ? <p className="p-5 text-center text-ink-3 font-semibold">{tr('आज अभी कोई एंट्री नहीं', 'No entries yet today')}</p> : null}
          </Card>
        </div>
      </div>
    </div>
  );
}

function BigButton({ kind, label, sub, onClick }: { kind: 'in' | 'out'; label: string; sub: string; onClick: () => void }) {
  const Icon = kind === 'in' ? ArrowDownLeft : ArrowUpRight;
  return (
    <button
      type="button"
      onClick={onClick}
      className={`press relative overflow-hidden h-[150px] rounded-[26px] text-white text-left p-4 flex flex-col justify-between ${
        kind === 'in' ? 'bg-in shadow-[0_4px_0_#07432a]' : 'bg-out shadow-[0_4px_0_#7a1f18]'
      }`}
    >
      <IndianRupee aria-hidden className="absolute -right-5 -bottom-6 w-28 h-28 text-white/10" />
      <span className="w-14 h-14 rounded-2xl bg-white/20 flex items-center justify-center">
        <Icon className="w-9 h-9" strokeWidth={2.8} />
      </span>
      <span>
        <span className="block font-head text-[26px] font-extrabold leading-none">{label}</span>
        <span className="block text-[14px] font-semibold text-white/85 mt-1">{sub}</span>
      </span>
    </button>
  );
}
