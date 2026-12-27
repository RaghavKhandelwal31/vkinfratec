import { Check, ChevronRight, Clock, HandCoins, Phone, TriangleAlert, Wallet } from 'lucide-react';
import type { Handover } from '../../data';
import { useApp } from '../../store';
import { Avatar, Btn, Card, Chip, inr, SectionTitle, TopBar } from '../../ui/kit';
import { siteName } from '../shared';

export function OwnerMoney() {
  const app = useApp();
  const { tr, handovers } = app;
  const problems = handovers.filter((h) => h.status === 'problem');
  const rest = handovers.filter((h) => h.status !== 'problem');
  return (
    <div className="flex-1 flex flex-col min-h-0 paper">
      <TopBar title={tr('पैसा', 'Money')} />
      <div className="flex-1 scroll-area px-4 pb-6">
        <button
          type="button"
          onClick={() => app.push({ name: 'give' })}
          className="press w-full relative overflow-hidden rounded-[26px] bg-amber text-ink text-left p-4 shadow-[0_4px_0_#b47d00] flex items-center gap-4 min-h-[112px]"
        >
          <span className="w-16 h-16 rounded-2xl bg-white/45 flex items-center justify-center shrink-0">
            <HandCoins className="w-10 h-10" strokeWidth={2.2} />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block font-display text-[26px] font-extrabold leading-none">{tr('पैसा दें', 'Give money')}</span>
            <span className="block text-[15px] font-semibold text-ink/75 mt-1.5">{tr('किसी को नकद या UPI से', 'To anyone, cash or UPI')}</span>
          </span>
          <ChevronRight className="w-8 h-8 shrink-0" />
        </button>

        {problems.length ? (
          <>
            <SectionTitle>{tr('दिक्कत है', 'Problems')}</SectionTitle>
            <div className="space-y-3">
              {problems.map((h) => (
                <ProblemCard key={h.id} h={h} />
              ))}
            </div>
          </>
        ) : null}

        <SectionTitle>{tr('भेजा गया पैसा', 'Money sent')}</SectionTitle>
        <Card className="overflow-hidden divide-y divide-line">
          {rest.map((h) => (
            <HandoverRow key={h.id} h={h} />
          ))}
        </Card>

        <Card className="mt-4 p-4" onClick={() => app.showToast(tr('सैलरी वाला पेज अगले चरण में', 'Salary page comes in the next step'), 'info')}>
          <div className="flex items-center gap-3">
            <span className="w-12 h-12 rounded-2xl bg-info-soft text-info flex items-center justify-center shrink-0">
              <Wallet className="w-6 h-6" />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-[17px] font-bold">{tr('सैलरी', 'Salary')}</span>
              <span className="block text-[14px] text-ink-3 font-semibold">{tr('दिसंबर: 3 लोगों की बाकी', 'December: 3 people pending')}</span>
            </span>
            <ChevronRight className="w-6 h-6 text-ink-3" />
          </div>
        </Card>
      </div>
    </div>
  );
}

function usePersonName() {
  const { people, lang } = useApp();
  return (id: string) => {
    const p = people.find((x) => x.id === id);
    return p ? (lang === 'hi' ? p.hi : p.en) : id;
  };
}

function HandoverRow({ h }: { h: Handover }) {
  const { tr, lang } = useApp();
  const nameOf = usePersonName();
  return (
    <div className="flex items-center gap-3 px-4 py-3.5 bg-white">
      <Avatar name={nameOf(h.to)} id={h.to} size={44} />
      <div className="flex-1 min-w-0">
        <p className="text-[17px] font-bold leading-tight truncate">{nameOf(h.to)}</p>
        <p className="text-[14px] text-ink-3 font-semibold truncate">
          {lang === 'hi' ? h.whenHi : h.whenEn} • {h.mode === 'cash' ? tr('नकद', 'Cash') : h.mode === 'upi' ? 'UPI' : tr('बैंक', 'Bank')} • {siteName(h.siteId, lang)}
        </p>
        <span className="inline-block mt-1">
          {h.status === 'got' ? (
            <Chip tone="in" icon={Check}>
              {tr('मिल गया', 'Received')}
            </Chip>
          ) : (
            <Chip tone="amber" icon={Clock}>
              {tr('"मिला" दबाना बाकी', 'Not confirmed yet')}
            </Chip>
          )}
        </span>
      </div>
      <p className="num text-[20px] font-bold whitespace-nowrap">{inr(h.paise)}</p>
    </div>
  );
}

function ProblemCard({ h }: { h: Handover }) {
  const app = useApp();
  const { tr, lang } = app;
  const nameOf = usePersonName();
  return (
    <Card className="p-4 border-out/40">
      <div className="flex items-center gap-3">
        <span className="w-12 h-12 rounded-2xl bg-out-soft text-out flex items-center justify-center shrink-0">
          <TriangleAlert className="w-7 h-7" />
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-[17px] font-bold leading-snug">{tr(`${nameOf(h.to)} ने कहा: पैसा नहीं मिला`, `${nameOf(h.to)} says: money not received`)}</p>
          <p className="text-[14px] text-ink-3 font-semibold">
            {inr(h.paise)} • {lang === 'hi' ? h.whenHi : h.whenEn}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 mt-3">
        <Btn tone="white" size="md" icon={Phone} onClick={() => app.showToast(tr('फोन पर कॉल खुलेगी', 'This opens a phone call'), 'info')}>
          {tr('कॉल करें', 'Call')}
        </Btn>
        <Btn tone="ink" size="md" onClick={() => app.showToast(tr('पैसा वापस आपके हिसाब में', 'Money moved back to your account'), 'info')}>
          {tr('रद्द करें', 'Cancel it')}
        </Btn>
      </div>
    </Card>
  );
}
