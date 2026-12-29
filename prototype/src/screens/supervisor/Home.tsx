import {
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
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
  X,
} from 'lucide-react';
import { ME_ID, personById } from '../../data';
import { useApp } from '../../store';
import { Btn, Card, IconBtn, inr, NetPill, SectionTitle } from '../../ui/kit';
import { EntryRow, siteName, TodoRow } from '../shared';

export function SupervisorHome() {
  const app = useApp();
  const { tr, lang, entries, handovers, countDue, myCash, notices, online } = app;
  const me = personById(ME_ID);
  const today = entries.filter((e) => e.day === 0);
  const inToday = today.filter((e) => e.kind === 'in').reduce((s, e) => s + e.paise, 0);
  const outToday = today.filter((e) => e.kind === 'out').reduce((s, e) => s + e.paise, 0);
  const pendingHandovers = handovers.filter((h) => h.to === ME_ID && h.status === 'waiting');
  const questions = entries.filter((e) => e.review === 'question');
  const waiting = entries.filter((e) => e.sync === 'waiting').length;
  const unread = notices.filter((n) => n.unread).length;
  const firstName = lang === 'hi' ? me.hi.split(' ')[0] : me.en.split(' ')[0];

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="scroll-area flex-1">
        {/* Ink header with greeting, site, and status */}
        <div className="bg-ink text-white px-4 pt-3 pb-[76px] relative overflow-hidden">
          <IndianRupee aria-hidden className="absolute -right-6 -top-4 w-44 h-44 text-white/[0.05] rotate-12" strokeWidth={1.5} />
          <div className="flex items-start justify-between gap-2 relative">
            <div className="min-w-0">
              <p className="text-[15px] text-white/70 font-semibold">{tr('नमस्ते', 'Namaste')},</p>
              <h1 className="font-display text-[28px] font-extrabold leading-tight truncate">
                {firstName} {tr('जी', 'ji')}
              </h1>
              <p className="flex items-center gap-1 text-[14px] text-amber font-semibold mt-0.5">
                <MapPin className="w-4 h-4" aria-hidden />
                {siteName(me.sites[0]!, lang)}
                {me.sites.length > 1 ? <span className="text-white/60 font-medium">+{me.sites.length - 1}</span> : null}
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <NetPill onDark />
              <IconBtn label={tr('सूचनाएं', 'Notifications')} onClick={() => app.push({ name: 'notifications' })} className="bg-white/10">
                <Bell className="w-6 h-6" />
                {unread ? (
                  <span className="absolute top-1.5 right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-out text-white text-[11px] font-bold flex items-center justify-center ring-2 ring-ink">
                    {unread}
                  </span>
                ) : null}
              </IconBtn>
            </div>
          </div>
        </div>

        <div className="px-4 -mt-[64px] relative">
          {/* Cash in hand */}
          {countDue ? (
            <Card className="p-4 border-amber/60">
              <div className="flex items-center gap-3">
                <span className="w-12 h-12 rounded-2xl bg-amber-soft text-amber-ink flex items-center justify-center shrink-0">
                  <Lock className="w-6 h-6" strokeWidth={2.4} />
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-[15px] font-bold text-ink-3">{tr('आपके पास नकद', 'Cash with you')}</p>
                  <p className="text-[16px] font-bold text-ink leading-snug">{tr('पहले अपना कैश गिनें, फिर दिखेगा', 'Count your cash first to see it')}</p>
                </div>
              </div>
              <Btn tone="amber" size="md" icon={Calculator} className="w-full mt-3" onClick={() => app.push({ name: 'count' })}>
                {tr('अभी गिनें', 'Count now')}
              </Btn>
            </Card>
          ) : (
            <Card className="px-4 pt-3 pb-3.5">
              <p className="text-[15px] font-bold text-ink-3">{tr('आपके पास नकद', 'Cash with you')}</p>
              <p className="num text-[44px] font-extrabold text-ink leading-tight">{inr(myCash)}</p>
              <div className="flex items-center gap-4 text-[15px] font-semibold mt-0.5">
                <span className="text-in">
                  {tr('आज आया', 'In today')} {inr(inToday)}
                </span>
                <span className="text-out">
                  {tr('आज गया', 'Out today')} {inr(outToday)}
                </span>
              </div>
            </Card>
          )}

          {/* The two big buttons */}
          <div className="grid grid-cols-2 gap-3 mt-4">
            <button
              type="button"
              onClick={() => app.push({ name: 'entry', kind: 'in' })}
              className="press relative overflow-hidden h-[150px] rounded-[26px] bg-in text-white text-left p-4 shadow-[0_4px_0_#07432a] flex flex-col justify-between"
            >
              <IndianRupee aria-hidden className="absolute -right-5 -bottom-6 w-28 h-28 text-white/10" />
              <span className="w-14 h-14 rounded-2xl bg-white/20 flex items-center justify-center">
                <ArrowDownLeft className="w-9 h-9" strokeWidth={2.8} />
              </span>
              <span>
                <span className="block font-display text-[26px] font-extrabold leading-none">{tr('पैसा आया', 'Money In')}</span>
                <span className="block text-[14px] font-semibold text-white/85 mt-1">{tr('किसी से मिला', 'You received')}</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => app.push({ name: 'entry', kind: 'out' })}
              className="press relative overflow-hidden h-[150px] rounded-[26px] bg-out text-white text-left p-4 shadow-[0_4px_0_#7a1f18] flex flex-col justify-between"
            >
              <IndianRupee aria-hidden className="absolute -right-5 -bottom-6 w-28 h-28 text-white/10" />
              <span className="w-14 h-14 rounded-2xl bg-white/20 flex items-center justify-center">
                <ArrowUpRight className="w-9 h-9" strokeWidth={2.8} />
              </span>
              <span>
                <span className="block font-display text-[26px] font-extrabold leading-none">{tr('पैसा गया', 'Money Out')}</span>
                <span className="block text-[14px] font-semibold text-white/85 mt-1">{tr('खर्च किया', 'You spent')}</span>
              </span>
            </button>
          </div>

          {/* To-do: everything that needs this person, in one place (future notifications open these) */}
          <SectionTitle>{tr('ज़रूरी काम', 'To do')}</SectionTitle>
          <div className="space-y-3">
            {pendingHandovers.map((h) => (
              <Card key={h.id} className="overflow-hidden">
                <div className="flex gap-3 p-4 pb-3">
                  <span className="w-12 h-12 rounded-2xl bg-amber-soft text-amber-ink flex items-center justify-center shrink-0">
                    <HandCoins className="w-7 h-7" strokeWidth={2.2} />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[17px] font-bold leading-snug">
                      {tr(`विक्रम सर ने ${inr(h.paise)} भेजे`, `Vikram sir sent ${inr(h.paise)}`)}
                    </p>
                    <p className="text-[14px] text-ink-3 leading-snug">
                      {lang === 'hi' ? h.whenHi : h.whenEn}
                      {h.note ? ` • ${h.note}` : ''}
                    </p>
                    <p className="text-[15px] font-bold text-ink-2 mt-1">{tr('क्या आपको मिल गए?', 'Did you get it?')}</p>
                  </div>
                </div>
                <div className="grid grid-cols-[1.4fr_1fr] gap-2 px-4 pb-4">
                  <Btn
                    tone="in"
                    size="md"
                    icon={Check}
                    onClick={() => {
                      app.confirmHandover(h.id);
                      app.showToast(tr('पैसा मिल गया — हिसाब में जुड़ गया', 'Got it — added to your cash'));
                    }}
                  >
                    {tr('हाँ, मिल गए', 'Yes, got it')}
                  </Btn>
                  <Btn tone="white" size="md" icon={X} onClick={() => app.openSheet({ kind: 'handover', id: h.id, problem: true })}>
                    {tr('नहीं', 'No')}
                  </Btn>
                </div>
              </Card>
            ))}

            {countDue ? (
              <TodoRow
                Icon={Calculator}
                tone="amber"
                title={tr('विक्रम सर ने कैश गिनती माँगी', 'Vikram sir asked for a cash count')}
                sub={tr('हाथ का पूरा नकद गिनकर लिखें', 'Count all the cash you have')}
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
                sub={q.question ?? ''}
                action={tr('जवाब दें', 'Reply')}
                onClick={() => app.openSheet({ kind: 'reply', entryId: q.id })}
              />
            ))}

            {waiting ? (
              <TodoRow
                Icon={CloudUpload}
                tone="info"
                title={tr(`${waiting} एंट्री फोन में रखी हैं`, `${waiting} entries saved on phone`)}
                sub={online ? tr('अभी भेज रहे हैं', 'Uploading now') : tr('नेटवर्क आते ही अपने आप चली जाएंगी', 'They upload by themselves when network returns')}
              />
            ) : null}

            {!pendingHandovers.length && !questions.length && !countDue && !waiting ? (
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
            {today.slice(0, 3).map((e) => (
              <EntryRow key={e.id} e={e} onClick={() => app.openSheet({ kind: 'entry', entryId: e.id })} />
            ))}
            {today.length === 0 ? <p className="p-5 text-center text-ink-3 font-semibold">{tr('आज अभी कोई एंट्री नहीं', 'No entries yet today')}</p> : null}
          </Card>
        </div>
      </div>
    </div>
  );
}

