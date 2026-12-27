import { useState } from 'react';
import { ArrowRight, Banknote, BellRing, Building2, CalendarDays, Check, Landmark, Pencil, RefreshCw, Smartphone, UserRound, WalletCards } from 'lucide-react';
import { type Mode } from '../../data';
import { useApp, useBackHandler, vibrate, type GivePreset } from '../../store';
import { Avatar, Btn, inr, Keypad, ReceiptSlip, Seg, SuccessMark, TopBar, words } from '../../ui/kit';
import { siteName } from '../shared';

type Step = 'who' | 'amount' | 'details' | 'confirm' | 'done';
const ORDER: Step[] = ['who', 'amount', 'details', 'confirm'];

export function GiveFlow({ preset }: { preset?: GivePreset }) {
  const app = useApp();
  const { tr, lang, people } = app;
  const [step, setStep] = useState<Step>(preset?.step ?? 'who');
  const [personId, setPersonId] = useState<string | null>(preset?.personId ?? null);
  const [digits, setDigits] = useState(preset?.paise ? String(preset.paise / 100) : '');
  const [mode, setMode] = useState<Mode>('cash');
  const person = people.find((p) => p.id === personId) ?? null;
  const [siteId, setSiteId] = useState<string>(person?.sites[0] ?? 'rhs');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const paise = Number(digits || '0') * 100;
  const stepIndex = ORDER.indexOf(step);
  const nameOf = (p: { hi: string; en: string }) => (lang === 'hi' ? p.hi : p.en);
  const todayLabel = new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(new Date());

  const back = () => {
    if (step === 'who' || step === 'done') app.pop();
    else setStep(ORDER[Math.max(0, stepIndex - 1)]!);
  };
  useBackHandler(() => {
    if (step === 'who' || step === 'done') return false;
    setStep(ORDER[Math.max(0, stepIndex - 1)]!);
    return true;
  });

  const send = () => {
    if (!person || saving) return;
    setSaving(true);
    window.setTimeout(() => {
      app.giveMoney({ personId: person.id, paise, mode, siteId, note: note.trim() });
      setSaving(false);
      setStep('done');
    }, 650);
  };

  if (step === 'done' && person) {
    return (
      <div className="flex-1 flex flex-col paper anim-screen">
        <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
          <SuccessMark />
          <h1 className="font-display text-[30px] font-extrabold mt-6 leading-tight">{tr('पैसा भेज दिया!', 'Money sent!')}</h1>
          <p className="num text-[30px] font-extrabold mt-1">{inr(paise)}</p>
          <p className="text-[17px] font-semibold text-ink-2">
            {tr('किसको:', 'To:')} {nameOf(person)}
          </p>
          <div className="mt-5 flex items-start gap-3 text-left bg-info-soft text-info rounded-2xl p-4 max-w-sm">
            <BellRing className="w-7 h-7 shrink-0" />
            <p className="text-[16px] font-semibold leading-snug">
              {tr(
                `${nameOf(person).split(' ')[0]} के फोन पर सूचना गई। "मिल गए" दबाते ही उनके हिसाब में जुड़ जाएगा।`,
                `${nameOf(person).split(' ')[0]} got a phone notification. It is added to their cash when they press "Got it".`
              )}
            </p>
          </div>
        </div>
        <div className="p-4 grid gap-3">
          <Btn
            tone="amber"
            icon={RefreshCw}
            onClick={() => {
              setPersonId(null);
              setDigits('');
              setNote('');
              setStep('who');
            }}
          >
            {tr('किसी और को दें', 'Give to someone else')}
          </Btn>
          <Btn tone="white" onClick={() => app.goTab('o-money')}>
            {tr('पैसा पेज पर जाएं', 'Back to Money')}
          </Btn>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 paper anim-screen">
      <div className="h-1.5 shrink-0 bg-amber" />
      <TopBar title={tr('पैसा दें', 'Give money')} sub={tr(`कदम ${stepIndex + 1} / 4`, `Step ${stepIndex + 1} of 4`)} onBack={back} />
      <div className="flex gap-1.5 px-4 pb-2 shrink-0" aria-hidden>
        {ORDER.map((s, i) => (
          <span key={s} className={`h-1.5 flex-1 rounded-full ${i <= stepIndex ? 'bg-amber' : 'bg-ink/10'}`} />
        ))}
      </div>

      {step === 'who' ? (
        <div className="flex-1 scroll-area px-4 pb-4">
          <p className="font-display text-[22px] font-bold text-ink-2 mt-1 mb-3">{tr('किसको देना है?', 'Who are you giving to?')}</p>
          <div className="space-y-2.5">
            {people.map((p) => {
              const can = p.cash && p.active;
              const on = p.id === personId;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={!can}
                  aria-pressed={on}
                  onClick={() => {
                    vibrate(10);
                    setPersonId(p.id);
                    setSiteId(p.sites[0] ?? 'rhs');
                    window.setTimeout(() => setStep('amount'), 200);
                  }}
                  className={`press w-full flex items-center gap-3 px-4 py-3 min-h-[76px] rounded-[22px] border-2 bg-white text-left disabled:opacity-55 ${
                    on ? 'border-amber ring-4 ring-amber/30' : 'border-line'
                  }`}
                >
                  <Avatar name={nameOf(p)} id={p.id} size={48} />
                  <span className="flex-1 min-w-0">
                    <span className="block text-[18px] font-bold leading-tight">{nameOf(p)}</span>
                    <span className="block text-[14px] text-ink-3 font-semibold truncate">
                      {can
                        ? `${tr('अभी पास में', 'Has now')} ${inr(p.id === 'ramesh' ? app.myCash : p.cashPaise)} • ${p.sites.map((s) => siteName(s, lang)).join(', ')}`
                        : tr('पैसे का हिसाब बंद है — टीम में चालू करें', 'Money is turned off — turn it on in Team')}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {step === 'amount' && person ? (
        <>
          <div className="flex-1 scroll-area px-4">
            <p className="font-display text-[22px] font-bold text-ink-2 mt-1">{tr(`${nameOf(person).split(' ')[0]} को कितने रुपये?`, `How much for ${nameOf(person).split(' ')[0]}?`)}</p>
            <div className="ruled bg-white rounded-[22px] border border-line mt-2 px-4 pt-2 pb-3" aria-live="polite">
              <div className={`num text-[54px] font-extrabold leading-none py-2 flex items-baseline gap-1 ${digits ? 'text-ink' : 'text-ink/25'}`}>
                <span className="text-[34px]">₹</span>
                <span>{digits ? Number(digits).toLocaleString('en-IN') : '0'}</span>
                <span className="w-[3px] h-[44px] bg-ink/60 self-center ml-1 animate-pulse" aria-hidden />
              </div>
              <p className="text-[15px] font-semibold text-ink-2 min-h-[22px]">{paise ? words(paise, lang) : tr('रकम लिखें', 'Type the amount')}</p>
            </div>
            <p className="text-[15px] font-bold text-ink-3 mt-4 mb-2">{tr('कैसे दे रहे हैं?', 'How are you giving it?')}</p>
            <Seg<Mode>
              value={mode}
              onChange={setMode}
              options={[
                { value: 'cash', label: tr('नकद', 'Cash'), Icon: Banknote },
                { value: 'upi', label: 'UPI', Icon: Smartphone },
                { value: 'bank', label: tr('बैंक', 'Bank'), Icon: Landmark },
              ]}
            />
            <div className="h-3" />
          </div>
          <div className="shrink-0">
            <Keypad onDigit={(d) => setDigits((v) => (v + d).replace(/^0+/, '').slice(0, 8))} onDelete={() => setDigits((v) => v.slice(0, -1))} />
            <div className="px-3 pb-3 bg-paper-2">
              <Btn tone="ink" className="w-full" disabled={!paise} onClick={() => setStep('details')} icon={ArrowRight}>
                {tr('आगे', 'Next')}
              </Btn>
            </div>
          </div>
        </>
      ) : null}

      {step === 'details' && person ? (
        <>
          <div className="flex-1 scroll-area px-4 pb-4">
            <p className="font-display text-[22px] font-bold text-ink-2 mt-1 mb-3">{tr('किस साइट के लिए?', 'For which site?')}</p>
            <Seg value={siteId} onChange={setSiteId} options={person.sites.map((id) => ({ value: id, label: siteName(id, lang), Icon: Building2 }))} />
            <p className="text-[15px] font-bold text-ink-3 mt-5 mb-2">{tr('किस काम के लिए? (ज़रूरी नहीं)', 'What is it for? (optional)')}</p>
            <div className="flex flex-wrap gap-2">
              {[tr('डीज़ल के लिए', 'For diesel'), tr('मज़दूरी के लिए', 'For labour'), tr('साइट खर्च', 'Site expenses')].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setNote(q)}
                  className={`press min-h-[48px] px-4 rounded-2xl border-2 text-[16px] font-bold ${note === q ? 'bg-ink text-white border-ink' : 'bg-white border-line'}`}
                >
                  {q}
                </button>
              ))}
            </div>
            <label className="block mt-3">
              <span className="sr-only">{tr('नोट', 'Note')}</span>
              <div className="flex items-start gap-2 bg-white border-2 border-line focus-within:border-amber rounded-2xl px-4 py-3">
                <Pencil className="w-5 h-5 text-ink-3 mt-1" aria-hidden />
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={2}
                  placeholder={tr('या खुद लिखें…', 'Or write your own…')}
                  className="flex-1 bg-transparent text-[17px] font-semibold outline-none resize-none"
                />
              </div>
            </label>
          </div>
          <div className="shrink-0 p-4 pt-2">
            <Btn tone="ink" className="w-full" onClick={() => setStep('confirm')} icon={ArrowRight}>
              {tr('आगे', 'Next')}
            </Btn>
          </div>
        </>
      ) : null}

      {step === 'confirm' && person ? (
        <>
          <div className="flex-1 scroll-area px-4 pb-4">
            <p className="font-display text-[22px] font-bold text-ink-2 mt-1 mb-3">{tr('एक बार देख लें', 'Please check once')}</p>
            <ReceiptSlip
              tone="ink"
              label={tr('पैसा दिया', 'Money given')}
              paise={paise}
              lang={lang}
              rows={[
                { k: tr('किसको', 'To'), v: nameOf(person), Icon: UserRound, onEdit: () => setStep('who') },
                { k: tr('कैसे', 'How'), v: mode === 'cash' ? tr('नकद', 'Cash') : mode === 'upi' ? 'UPI' : tr('बैंक', 'Bank'), Icon: WalletCards, onEdit: () => setStep('amount') },
                { k: tr('साइट', 'Site'), v: siteName(siteId, lang), Icon: Building2, onEdit: () => setStep('details') },
                { k: tr('तारीख', 'Date'), v: `${tr('आज', 'Today')}, ${todayLabel}`, Icon: CalendarDays },
                ...(note.trim() ? [{ k: tr('किसलिए', 'For'), v: note.trim(), Icon: Pencil, onEdit: () => setStep('details') }] : []),
              ]}
            />
            <p className="mt-4 text-[14px] text-ink-3 font-semibold text-center px-4">
              {tr('भेजने के बाद उनके फोन पर "पैसा मिला?" पूछा जाएगा', 'After sending, their phone asks "Did you get the money?"')}
            </p>
          </div>
          <div className="shrink-0 p-4 pt-2">
            <Btn tone="ink" className="w-full" onClick={send} disabled={saving} icon={saving ? undefined : Check}>
              {saving ? (
                <span className="inline-flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full border-[3px] border-white/40 border-t-white animate-spin" />
                  {tr('भेज रहे हैं…', 'Sending…')}
                </span>
              ) : (
                tr('हाँ, सही है — भेजें', 'Yes, correct — Send')
              )}
            </Btn>
          </div>
        </>
      ) : null}
    </div>
  );
}
