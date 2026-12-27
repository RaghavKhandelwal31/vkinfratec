import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Banknote,
  Building2,
  CalendarDays,
  Camera,
  Check,
  CircleAlert,
  CloudOff,
  Image as ImageIcon,
  Landmark,
  Mic,
  Pencil,
  RefreshCw,
  Smartphone,
  Tag,
  UserRound,
  WalletCards,
} from 'lucide-react';
import { HEADS, headById, ME_ID, personById, RECENT_PAYERS, SITES, type EntryKind, type Mode } from '../../data';
import { useApp, useBackHandler, vibrate, type EntryPreset } from '../../store';
import { BillThumb, Btn, Chip, HeadIcon, inr, Keypad, ReceiptSlip, Seg, SuccessMark, TopBar, words } from '../../ui/kit';
import { siteName } from '../shared';

type Step = 'amount' | 'what' | 'photo' | 'confirm' | 'done';
const ORDER: Step[] = ['amount', 'what', 'photo', 'confirm'];
const FREQUENT = ['diesel', 'labour', 'food'];
const BIG_EXPENSE_PAISE = 500_000;

export function EntryFlow({ kind, preset }: { kind: EntryKind; preset?: EntryPreset }) {
  const app = useApp();
  const { tr, lang, online } = app;
  const me = personById(ME_ID);
  const [step, setStep] = useState<Step>(preset?.step ?? 'amount');
  const [digits, setDigits] = useState(preset?.paise ? String(preset.paise / 100) : '');
  const [mode, setMode] = useState<Mode>('cash');
  const [siteId, setSiteId] = useState(me.sites[0]!);
  const [headId, setHeadId] = useState<string | null>(preset?.headId ?? (kind === 'in' ? 'party' : null));
  const [payer, setPayer] = useState(preset?.payer ?? '');
  const [photo, setPhoto] = useState(Boolean(preset?.photo));
  const [note, setNote] = useState(preset?.note ?? '');
  const [saving, setSaving] = useState(false);
  const [camOpen, setCamOpen] = useState(false);

  const paise = Number(digits || '0') * 100;
  const head = headId ? headById(headId) : null;
  const isIn = kind === 'in';
  const color = isIn ? 'in' : 'out';
  const title = isIn ? tr('पैसा आया', 'Money In') : tr('पैसा गया', 'Money Out');
  const stepIndex = ORDER.indexOf(step);
  const todayLabel = useMemo(
    () => new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(new Date()),
    [lang]
  );

  useEffect(() => {
    if (!camOpen) return;
    const t = window.setTimeout(() => {
      setPhoto(true);
      setCamOpen(false);
      vibrate(30);
    }, 900);
    return () => window.clearTimeout(t);
  }, [camOpen]);

  const back = () => {
    if (step === 'amount' || step === 'done') app.pop();
    else setStep(ORDER[Math.max(0, stepIndex - 1)]!);
  };

  // Android back button: one step back, so a typed amount is not lost
  useBackHandler(() => {
    if (step === 'amount' || step === 'done') return false;
    setStep(ORDER[Math.max(0, stepIndex - 1)]!);
    return true;
  });

  const save = () => {
    if (saving || !head) return;
    setSaving(true);
    window.setTimeout(() => {
      app.addEntry({ kind, paise, headId: head.id, mode, siteId, note: note.trim(), payer: isIn ? payer.trim() : undefined, photo });
      setSaving(false);
      setStep('done');
    }, 650);
  };

  const resetForAnother = () => {
    setDigits('');
    setHeadId(isIn ? 'party' : null);
    setPayer('');
    setPhoto(false);
    setNote('');
    setStep('amount');
  };

  if (step === 'done') {
    return (
      <div className="flex-1 flex flex-col paper anim-screen">
        <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
          <SuccessMark tone={online ? 'in' : 'amber'} />
          <h1 className="font-display text-[32px] font-extrabold mt-6 leading-tight">{tr('सेव हो गया!', 'Saved!')}</h1>
          <p className={`num text-[30px] font-extrabold mt-1 ${isIn ? 'text-in' : 'text-out'}`}>
            {isIn ? '+' : '−'}
            {inr(paise)}
          </p>
          <p className="text-[17px] font-semibold text-ink-2">{isIn ? payer || title : lang === 'hi' ? head?.hi : head?.en}</p>
          {!online ? (
            <div className="mt-5 flex items-start gap-3 text-left bg-amber-soft text-amber-ink rounded-2xl p-4 max-w-sm">
              <CloudOff className="w-7 h-7 shrink-0" />
              <p className="text-[16px] font-semibold leading-snug">
                {tr('नेटवर्क नहीं है। एंट्री फोन में सुरक्षित है — नेटवर्क आते ही अपने आप चली जाएगी।', 'No network. The entry is safe on your phone and will upload by itself when network returns.')}
              </p>
            </div>
          ) : (
            <p className="mt-3 text-[15px] text-ink-3 font-semibold">{tr('विक्रम सर को दिख जाएगी', 'Vikram sir can see it now')}</p>
          )}
        </div>
        <div className="p-4 grid gap-3">
          <Btn tone={isIn ? 'in' : 'out'} onClick={resetForAnother} icon={RefreshCw}>
            {tr('एक और एंट्री', 'Add another')}
          </Btn>
          <Btn tone="white" onClick={() => app.goTab('home')}>
            {tr('होम पर जाएं', 'Go home')}
          </Btn>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 paper anim-screen">
      <div className={`h-1.5 shrink-0 ${isIn ? 'bg-in' : 'bg-out'}`} />
      <TopBar title={title} sub={tr(`कदम ${stepIndex + 1} / 4`, `Step ${stepIndex + 1} of 4`)} onBack={back} helpTopic="entry" />
      <div className="flex gap-1.5 px-4 pb-2 shrink-0" aria-hidden>
        {ORDER.map((s, i) => (
          <span key={s} className={`h-1.5 flex-1 rounded-full ${i <= stepIndex ? (isIn ? 'bg-in' : 'bg-out') : 'bg-ink/10'}`} />
        ))}
      </div>

      {step === 'amount' ? (
        <>
          <div className="flex-1 scroll-area px-4">
            <p className="font-display text-[22px] font-bold text-ink-2 mt-1">{tr('कितने रुपये?', 'How much?')}</p>
            <div className="ruled bg-white rounded-[22px] border border-line mt-2 px-4 pt-2 pb-3" aria-live="polite">
              <div className={`num text-[54px] font-extrabold leading-none py-2 flex items-baseline gap-1 ${digits ? (isIn ? 'text-in' : 'text-out') : 'text-ink/25'}`}>
                <span className="text-[34px]">₹</span>
                <span>{digits ? Number(digits).toLocaleString('en-IN') : '0'}</span>
                <span className="w-[3px] h-[44px] bg-ink/60 self-center ml-1 animate-pulse" aria-hidden />
              </div>
              <p className="text-[15px] font-semibold text-ink-2 min-h-[22px]">{paise ? words(paise, lang) : tr('रकम लिखें', 'Type the amount')}</p>
            </div>
            {!isIn && paise > BIG_EXPENSE_PAISE ? (
              <p className="mt-2 flex items-center gap-2 text-[15px] font-semibold text-amber-ink bg-amber-soft rounded-xl px-3 py-2">
                <CircleAlert className="w-5 h-5 shrink-0" />
                {tr('बड़ा खर्च — बिल की फोटो ज़रूर लगाएं', 'Big expense — please add the bill photo')}
              </p>
            ) : null}
            <p className="text-[15px] font-bold text-ink-3 mt-4 mb-2">{isIn ? tr('कैसे मिला?', 'How did you get it?') : tr('कैसे दिया?', 'How did you pay?')}</p>
            <Seg<Mode>
              value={mode}
              onChange={setMode}
              options={[
                { value: 'cash', label: tr('नकद', 'Cash'), Icon: Banknote },
                { value: 'upi', label: 'UPI', Icon: Smartphone },
                { value: 'bank', label: tr('बैंक', 'Bank'), Icon: Landmark },
              ]}
            />
            {me.sites.length > 1 ? (
              <>
                <p className="text-[15px] font-bold text-ink-3 mt-4 mb-2">{tr('कौन सी साइट?', 'Which site?')}</p>
                <Seg value={siteId} onChange={setSiteId} options={me.sites.map((id) => ({ value: id, label: siteName(id, lang), Icon: Building2 }))} />
              </>
            ) : null}
            <div className="h-3" />
          </div>
          <div className="shrink-0">
            <Keypad
              onDigit={(d) => setDigits((v) => (v + d).replace(/^0+/, '').slice(0, 8))}
              onDelete={() => setDigits((v) => v.slice(0, -1))}
            />
            <div className="px-3 pb-3 bg-paper-2">
              <Btn tone={isIn ? 'in' : 'out'} className="w-full" disabled={!paise} onClick={() => setStep('what')} icon={ArrowRight}>
                {tr('आगे', 'Next')}
              </Btn>
            </div>
          </div>
        </>
      ) : null}

      {step === 'what' && !isIn ? (
        <div className="flex-1 scroll-area px-4 pb-4">
          <p className="font-display text-[22px] font-bold text-ink-2 mt-1 mb-3">{tr('किस पर खर्च किया?', 'What was it for?')}</p>
          <div className="grid grid-cols-3 gap-2.5">
            {[...FREQUENT.map((id) => headById(id)), ...HEADS.filter((h) => !FREQUENT.includes(h.id))].map((h) => {
              const on = h.id === headId;
              return (
                <button
                  key={h.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    vibrate(10);
                    setHeadId(h.id);
                    window.setTimeout(() => setStep('photo'), 220);
                  }}
                  className={`press min-h-[112px] rounded-[20px] border-2 bg-white flex flex-col items-center justify-center gap-2 px-1 py-2 ${
                    on ? 'border-amber ring-4 ring-amber/30' : 'border-line'
                  }`}
                >
                  <HeadIcon head={h} size={54} />
                  <span className="text-[15px] font-bold leading-tight text-center">{lang === 'hi' ? h.hi : h.en}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {step === 'what' && isIn ? (
        <>
          <div className="flex-1 scroll-area px-4 pb-4">
            <p className="font-display text-[22px] font-bold text-ink-2 mt-1">{tr('किससे मिला?', 'Who gave it?')}</p>
            <label className="block mt-3">
              <span className="sr-only">{tr('देने वाले का नाम', 'Payer name')}</span>
              <div className="flex items-center gap-2 bg-white border-2 border-line focus-within:border-amber rounded-2xl px-4">
                <UserRound className="w-6 h-6 text-ink-3" aria-hidden />
                <input
                  value={payer}
                  onChange={(e) => setPayer(e.target.value)}
                  placeholder={tr('नाम लिखें', 'Type a name')}
                  className="flex-1 min-h-[60px] bg-transparent text-[19px] font-semibold outline-none"
                />
                <Mic className="w-6 h-6 text-ink-3" aria-hidden />
              </div>
            </label>
            <p className="text-[15px] font-bold text-ink-3 mt-4 mb-2">{tr('पहले वाले', 'Recent')}</p>
            <div className="flex flex-wrap gap-2">
              {RECENT_PAYERS.map((p) => {
                const name = lang === 'hi' ? p.hi : p.en;
                return (
                  <button
                    key={p.en}
                    type="button"
                    onClick={() => setPayer(name)}
                    className={`press min-h-[48px] px-4 rounded-2xl border-2 text-[16px] font-bold ${payer === name ? 'bg-ink text-white border-ink' : 'bg-white border-line'}`}
                  >
                    {name}
                  </button>
                );
              })}
            </div>
            <p className="text-[15px] font-bold text-ink-3 mt-5 mb-2">{tr('किस बात का?', 'For what?')}</p>
            <div className="grid grid-cols-3 gap-2">
              {['party', 'transfer', 'others'].map((id) => {
                const h = headById(id);
                const on = headId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setHeadId(id)}
                    className={`press min-h-[96px] rounded-[20px] border-2 bg-white flex flex-col items-center justify-center gap-1.5 ${on ? 'border-amber ring-4 ring-amber/30' : 'border-line'}`}
                  >
                    <HeadIcon head={h} size={44} />
                    <span className="text-[14px] font-bold text-center leading-tight">{lang === 'hi' ? h.hi : h.en}</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-4 text-[14px] text-ink-3 font-semibold bg-white/70 rounded-xl p-3 border border-line">
              {tr('विक्रम सर से मिला पैसा यहाँ न लिखें — वह "ज़रूरी काम" में अपने आप आता है।', 'Money from Vikram sir is not entered here — it appears in "To do" by itself.')}
            </p>
          </div>
          <div className="shrink-0 p-4 pt-2">
            <Btn tone="in" className="w-full" disabled={payer.trim().length < 2} onClick={() => setStep('photo')} icon={ArrowRight}>
              {tr('आगे', 'Next')}
            </Btn>
          </div>
        </>
      ) : null}

      {step === 'photo' ? (
        <>
          <div className="flex-1 scroll-area px-4 pb-4">
            <p className="font-display text-[22px] font-bold text-ink-2 mt-1">
              {isIn ? tr('रसीद या UPI की फोटो', 'Receipt or UPI photo') : tr('बिल की फोटो', 'Bill photo')}
            </p>
            <div className="bg-white rounded-[22px] border border-line mt-3 p-5 flex flex-col items-center text-center">
              {camOpen ? (
                <div className="w-full h-[168px] rounded-2xl bg-ink flex flex-col items-center justify-center text-white gap-2 anim-fade">
                  <Camera className="w-10 h-10 anim-bob" />
                  <span className="text-[16px] font-semibold">{tr('कैमरा खुल रहा है…', 'Opening camera…')}</span>
                </div>
              ) : photo ? (
                <div className="flex items-center gap-4 w-full anim-pop">
                  <BillThumb size={78} />
                  <div className="text-left flex-1">
                    <p className="flex items-center gap-1.5 text-[18px] font-bold text-in">
                      <Check className="w-6 h-6" strokeWidth={3} />
                      {tr('फोटो लग गई', 'Photo added')}
                    </p>
                    <button type="button" onClick={() => setCamOpen(true)} className="press mt-2 min-h-[44px] text-[15px] font-bold text-info">
                      {tr('दोबारा खींचें', 'Take again')}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setCamOpen(true)}
                    className="press w-[128px] h-[128px] rounded-full bg-amber text-ink flex flex-col items-center justify-center gap-1 shadow-[0_4px_0_#b47d00] anim-pulse"
                  >
                    <Camera className="w-12 h-12" strokeWidth={2.2} />
                    <span className="font-display font-bold text-[16px]">{tr('फोटो खींचें', 'Take photo')}</span>
                  </button>
                  <p className="text-[14px] text-ink-3 font-semibold mt-3">{tr('बिल साफ़ दिखे, पूरा फ्रेम में हो', 'Keep the whole bill clear in the frame')}</p>
                </>
              )}
            </div>
            <label className="block mt-4">
              <span className="text-[15px] font-bold text-ink-3">{tr('कुछ लिखना है? (ज़रूरी नहीं)', 'Anything to note? (optional)')}</span>
              <div className="mt-2 flex items-start gap-2 bg-white border-2 border-line focus-within:border-amber rounded-2xl px-4 py-3">
                <Pencil className="w-5 h-5 text-ink-3 mt-1" aria-hidden />
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={2}
                  placeholder={tr('जैसे: गाड़ी नंबर, किसको दिया', 'e.g. vehicle number, paid to whom')}
                  className="flex-1 bg-transparent text-[17px] font-semibold outline-none resize-none"
                />
              </div>
              <span className="mt-1.5 flex items-center gap-1.5 text-[13px] text-ink-3 font-semibold">
                <Mic className="w-4 h-4" aria-hidden />
                {tr('कीबोर्ड का माइक दबाकर बोलकर भी लिख सकते हैं', 'You can also speak using the keyboard mic')}
              </span>
            </label>
          </div>
          <div className="shrink-0 p-4 pt-2 grid gap-2">
            <Btn tone={isIn ? 'in' : 'out'} className="w-full" onClick={() => setStep('confirm')} icon={ArrowRight}>
              {photo ? tr('आगे', 'Next') : isIn ? tr('फोटो के बिना आगे', 'Next without photo') : tr('बिल नहीं है, आगे', 'No bill, next')}
            </Btn>
          </div>
        </>
      ) : null}

      {step === 'confirm' && head ? (
        <>
          <div className="flex-1 scroll-area px-4 pb-4">
            <p className="font-display text-[22px] font-bold text-ink-2 mt-1 mb-3">{tr('एक बार देख लें', 'Please check once')}</p>
            <ReceiptSlip
              tone={color}
              label={isIn ? tr('पैसा आया', 'Money in') : tr('पैसा गया', 'Money out')}
              paise={paise}
              lang={lang}
              rows={[
                ...(isIn ? [{ k: tr('किससे', 'From'), v: payer, Icon: UserRound, onEdit: () => setStep('what') }] : []),
                {
                  k: isIn ? tr('किस बात का', 'For') : tr('किस पर', 'For'),
                  v: (
                    <span className="inline-flex items-center gap-2">
                      <HeadIcon head={head} size={30} />
                      {lang === 'hi' ? head.hi : head.en}
                    </span>
                  ),
                  Icon: Tag,
                  onEdit: () => setStep('what'),
                },
                { k: tr('कैसे', 'How'), v: mode === 'cash' ? tr('नकद', 'Cash') : mode === 'upi' ? 'UPI' : tr('बैंक', 'Bank'), Icon: WalletCards, onEdit: () => setStep('amount') },
                { k: tr('साइट', 'Site'), v: siteName(siteId, lang), Icon: Building2 },
                { k: tr('तारीख', 'Date'), v: `${tr('आज', 'Today')}, ${todayLabel}`, Icon: CalendarDays },
                {
                  k: tr('फोटो', 'Photo'),
                  v: photo ? (
                    <Chip tone="in" icon={Check}>{tr('लगी है', 'Added')}</Chip>
                  ) : (
                    <Chip tone="amber" icon={ImageIcon}>{tr('नहीं लगी', 'Not added')}</Chip>
                  ),
                  Icon: Camera,
                  onEdit: () => setStep('photo'),
                },
                ...(note.trim() ? [{ k: tr('नोट', 'Note'), v: note.trim(), Icon: Pencil, onEdit: () => setStep('photo') }] : []),
              ]}
            />
          </div>
          <div className="shrink-0 p-4 pt-2 grid gap-2">
            <Btn tone={isIn ? 'in' : 'out'} className="w-full" onClick={save} disabled={saving} icon={saving ? undefined : Check}>
              {saving ? (
                <span className="inline-flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full border-[3px] border-white/40 border-t-white animate-spin" />
                  {tr('सेव हो रहा है…', 'Saving…')}
                </span>
              ) : (
                tr('हाँ, सही है — सेव करें', 'Yes, correct — Save')
              )}
            </Btn>
          </div>
        </>
      ) : null}
    </div>
  );
}

export const SITE_LIST = SITES;
