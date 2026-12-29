import { useMemo } from 'react';
import {
  Calculator,
  ChevronRight,
  ClipboardCheck,
  Clock,
  HandCoins,
  IndianRupee,
  MessageSquareText,
  PartyPopper,
} from 'lucide-react';
import { initialReviewQueue, ME_ID, SITES } from '../../data';
import { useApp } from '../../store';
import { Avatar, Card, Chip, inr, NetPill, SectionTitle } from '../../ui/kit';
import { siteName, TodoRow } from '../shared';

export function OwnerToday() {
  const app = useApp();
  const { tr, lang, people, queue, handovers, entries, myCash } = app;

  // Other people's entries for today (Ramesh's come from the live list, so new entries show up here)
  const others = useMemo(() => initialReviewQueue().filter((e) => e.by !== ME_ID), []);
  // Money Vikram sir hands over is a transfer inside the team, not money in or out
  const today = [...entries.filter((e) => e.day === 0), ...others].filter((e) => e.headId !== 'transfer');
  const inToday = today.filter((e) => e.kind === 'in').reduce((s, e) => s + e.paise, 0);
  const outToday = today.filter((e) => e.kind === 'out').reduce((s, e) => s + e.paise, 0);
  const cashOf = (id: string, fallback: number) => (id === ME_ID ? myCash : fallback);
  const holders = people.filter((p) => p.cash && p.active);
  const teamCash = holders.reduce((s, p) => s + cashOf(p.id, p.cashPaise), 0);
  const name = (id: string) => {
    const p = people.find((x) => x.id === id);
    return p ? (lang === 'hi' ? p.hi.split(' ')[0] : p.en.split(' ')[0]) : id;
  };

  const big = queue.filter((e) => e.big).length;
  const noBill = queue.filter((e) => !e.photo && e.kind === 'out').length;
  const replies = queue.filter((e) => e.review === 'replied');
  const problems = handovers.filter((h) => h.status === 'problem');
  const waiting = handovers.filter((h) => h.status === 'waiting');
  const overdue = people.filter((p) => p.countOverdue && p.cash);
  const bySite = SITES.map((s) => ({ site: s, out: today.filter((e) => e.kind === 'out' && e.siteId === s.id).reduce((a, e) => a + e.paise, 0) }));
  const maxSite = Math.max(1, ...bySite.map((x) => x.out));
  const dateLabel = new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(new Date());
  const nothingToDo = !queue.length && !problems.length && !waiting.length && !overdue.length;

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="scroll-area flex-1">
        <div className="bg-ink text-white px-4 pt-3 pb-[84px] relative overflow-hidden">
          <IndianRupee aria-hidden className="absolute -right-6 -top-4 w-44 h-44 text-white/[0.05] rotate-12" strokeWidth={1.5} />
          <div className="flex items-start justify-between gap-2 relative">
            <div className="min-w-0">
              <p className="text-[15px] text-white/70 font-semibold">{tr('नमस्ते', 'Namaste')},</p>
              <h1 className="font-display text-[28px] font-extrabold leading-tight">{tr('विक्रम सर', 'Vikram sir')}</h1>
              <p className="text-[14px] text-amber font-semibold mt-0.5">{dateLabel}</p>
            </div>
            <NetPill onDark />
          </div>
        </div>

        <div className="px-4 -mt-[72px] relative">
          <Card className="px-4 pt-3 pb-4">
            <p className="text-[15px] font-bold text-ink-3">{tr('टीम के पास कुल नकद', 'Cash with the team')}</p>
            <p className="num text-[44px] font-extrabold text-ink leading-tight">{inr(teamCash)}</p>
            <p className="text-[14px] text-ink-3 font-semibold">{tr(`${holders.length} लोगों के पास`, `Held by ${holders.length} people`)}</p>
            <div className="grid grid-cols-2 gap-2 mt-3">
              <div className="rounded-2xl bg-in-soft px-3 py-2.5">
                <p className="text-[14px] font-bold text-in-dark">{tr('आज आया', 'In today')}</p>
                <p className="num text-[24px] font-extrabold text-in leading-tight">+{inr(inToday)}</p>
              </div>
              <div className="rounded-2xl bg-out-soft px-3 py-2.5">
                <p className="text-[14px] font-bold text-out-dark">{tr('आज गया', 'Out today')}</p>
                <p className="num text-[24px] font-extrabold text-out leading-tight">−{inr(outToday)}</p>
              </div>
            </div>
          </Card>

          <SectionTitle>{tr('आज ध्यान दें', 'Needs you today')}</SectionTitle>
          <div className="space-y-3">
            {queue.length ? (
              <TodoRow
                Icon={ClipboardCheck}
                tone="amber"
                title={tr(`${queue.length} एंट्री जाँचनी हैं`, `${queue.length} entries to check`)}
                sub={
                  [
                    big ? (big === 1 ? tr('1 बड़ा खर्च', '1 big expense') : tr(`${big} बड़े खर्च`, `${big} big expenses`)) : '',
                    noBill ? tr(`${noBill} बिना बिल`, `${noBill} without a bill`) : '',
                  ]
                    .filter(Boolean)
                    .join(' • ') || tr('सब छोटे खर्च', 'All small expenses')
                }
                action={tr('देखें', 'View')}
                onClick={() => app.goTab('o-check')}
              />
            ) : null}
            {replies.map((e) => (
              <TodoRow
                key={e.id}
                Icon={MessageSquareText}
                tone="info"
                title={tr(`${name(e.by)} ने जवाब दिया`, `${name(e.by)} replied`)}
                sub={`"${e.reply ?? ''}"`}
                action={tr('देखें', 'View')}
                onClick={() => app.goTab('o-check')}
              />
            ))}
            {problems.map((h) => (
              <TodoRow
                key={h.id}
                Icon={HandCoins}
                tone="out"
                title={tr(`${name(h.to)}: पैसा नहीं मिला`, `${name(h.to)}: money not received`)}
                sub={`${inr(h.paise)} • ${lang === 'hi' ? h.whenHi : h.whenEn}`}
                action={tr('देखें', 'View')}
                onClick={() => app.goTab('o-money')}
              />
            ))}
            {overdue.map((p) => (
              <TodoRow
                key={p.id}
                Icon={Calculator}
                tone="amber"
                title={tr(`${name(p.id)} की कैश गिनती बाकी`, `${name(p.id)}'s cash count is pending`)}
                sub={tr('गिनती माँगी है, अभी तक नहीं भरी', 'Requested, not filled yet')}
                action={tr('याद दिलाएं', 'Remind')}
                onClick={() => app.showToast(tr(`${name(p.id)} को याद दिला दिया`, `Reminded ${name(p.id)}`), 'info')}
              />
            ))}
            {waiting.map((h) => (
              <TodoRow
                key={h.id}
                Icon={Clock}
                tone="info"
                title={tr(`${inr(h.paise)} भेजे — ${name(h.to)} ने अभी "मिला" नहीं दबाया`, `Sent ${inr(h.paise)} — ${name(h.to)} has not confirmed yet`)}
                sub={lang === 'hi' ? h.whenHi : h.whenEn}
                onClick={() => app.goTab('o-money')}
              />
            ))}
            {nothingToDo ? (
              <Card className="p-4 flex items-center gap-3">
                <span className="w-12 h-12 rounded-2xl bg-in-soft text-in flex items-center justify-center shrink-0">
                  <PartyPopper className="w-7 h-7" />
                </span>
                <p className="text-[17px] font-bold">{tr('आज का सब काम पूरा है!', 'Everything is done for today!')}</p>
              </Card>
            ) : null}
          </div>

          <SectionTitle
            right={
              <button type="button" onClick={() => app.goTab('o-team')} className="press text-[15px] font-bold text-info flex items-center min-h-[44px] px-1">
                {tr('टीम', 'Team')}
                <ChevronRight className="w-5 h-5" />
              </button>
            }
          >
            {tr('किसके पास कितना नकद', 'Who holds how much')}
          </SectionTitle>
          <Card className="overflow-hidden divide-y divide-line">
            {holders.map((p) => (
              <button key={p.id} type="button" onClick={() => app.openSheet({ kind: 'person', personId: p.id })} className="press w-full flex items-center gap-3 px-4 py-3 text-left bg-white">
                <Avatar name={lang === 'hi' ? p.hi : p.en} id={p.id} size={44} />
                <span className="flex-1 min-w-0">
                  <span className="block text-[17px] font-bold leading-tight truncate">{lang === 'hi' ? p.hi : p.en}</span>
                  <span className="block text-[14px] text-ink-3 font-semibold truncate">{p.sites.map((s) => siteName(s, lang)).join(', ')}</span>
                  {p.countOverdue ? (
                    <span className="block mt-1">
                      <Chip tone="amber" icon={Calculator}>
                        {tr('गिनती बाकी', 'Count pending')}
                      </Chip>
                    </span>
                  ) : null}
                </span>
                <span className="num text-[20px] font-bold text-ink whitespace-nowrap">{inr(cashOf(p.id, p.cashPaise))}</span>
              </button>
            ))}
          </Card>

          <SectionTitle>{tr('आज किस साइट पर कितना खर्च', 'Spent today, by site')}</SectionTitle>
          <Card className="p-4 space-y-3 mb-5">
            {bySite.map(({ site, out }) => (
              <div key={site.id}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[16px] font-bold">{lang === 'hi' ? site.hi : site.en}</span>
                  <span className="num text-[18px] font-bold text-out">{inr(out)}</span>
                </div>
                <div className="h-3 rounded-full bg-paper-2 mt-1.5 overflow-hidden">
                  <div className="h-full rounded-full bg-out/80" style={{ width: `${Math.round((out / maxSite) * 100)}%` }} />
                </div>
              </div>
            ))}
          </Card>
        </div>
      </div>
    </div>
  );
}
