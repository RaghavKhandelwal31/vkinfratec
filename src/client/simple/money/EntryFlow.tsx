import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Banknote,
  Building2,
  CalendarDays,
  Camera,
  Check,
  CircleAlert,
  Clock,
  CloudOff,
  HandCoins,
  Image as ImageIcon,
  Landmark,
  Pencil,
  RefreshCw,
  Smartphone,
  Tag,
  UserRound,
  WalletCards,
  type LucideIcon,
} from 'lucide-react';
import { todayIST } from '@shared/money';
import type { CreateTransactionInput, PaymentMode } from '@shared/schemas';
import type { HeadItem } from '../../lib/api';
import {
  applySubmitFailureToEntry,
  enqueueOutbox,
  removeOutbox,
  submitTransactionToServer,
  type OutboxEntry,
} from '../../lib/offlineQueue';
import { dayLabel, newRequestKey, plainServerMessage, useBackHandler, useSimple, vibrate } from '../context';
import { FREQUENT_HEADS, headLook, headName, IN_COLOR, RECEIVED_HEADS } from '../heads';
import { Btn, Busy, Chip, IconTile, inr, Keypad, Note, PhotoButton, ReceiptSlip, Seg, StepBar, SuccessMark, TopBar, typeNumber, words } from '../kit';
import { modeLabel } from './shared';

type Step = 'amount' | 'what' | 'photo' | 'confirm' | 'done';
const ORDER: Step[] = ['amount', 'what', 'photo', 'confirm'];
/** Hint only; the server applies Vikram sir's real limit */
const BIG_EXPENSE_HINT_PAISE = 500_000;

interface Photo {
  blob: Blob;
  contentType: string;
  previewUrl: string;
}

type Result = { kind: 'online' } | { kind: 'offline' } | { kind: 'photo-pending' } | { kind: 'rejected'; message: string; photoOnly: boolean };

export function EntryFlow({ kind }: { kind: 'in' | 'out' }) {
  const app = useSimple();
  const { tr, lang, session } = app;
  const { bootstrap } = session;
  const isIn = kind === 'in';
  const [step, setStep] = useState<Step>('amount');
  const [digits, setDigits] = useState('');
  const [mode, setMode] = useState<PaymentMode>('cash');
  // Start on the site of the latest entry of this kind, so a two-site supervisor rarely has to change it
  const [siteId, setSiteId] = useState(() => {
    const assigned = (t: { siteId: string; cancelledAt?: number | null }) => !t.cancelledAt && bootstrap.sites.some((s) => s.id === t.siteId);
    const txs = session.ledger?.transactions ?? [];
    const recent = txs.find((t) => assigned(t) && t.type === (isIn ? 'received' : 'paid')) ?? txs.find(assigned);
    return recent?.siteId ?? bootstrap.sites[0]?.id ?? '';
  });
  const [headId, setHeadId] = useState<string | null>(isIn ? (bootstrap.heads.find((h) => h.id === 'hd_party_payment')?.id ?? null) : null);
  const [payer, setPayer] = useState('');
  /** Money In only: from Vikram sir (he ticks it later) or from a party / client */
  const [fromOwner, setFromOwner] = useState<boolean | null>(null);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const autoNext = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(autoNext.current), []);
  useEffect(() => () => (photo ? URL.revokeObjectURL(photo.previewUrl) : undefined), [photo]);

  const paise = Number(digits || '0') * 100;
  const ownerMoney = isIn && fromOwner === true;
  const transferHead = bootstrap.heads.find((h) => h.id === 'hd_transfer') ?? null;
  const head = ownerMoney ? transferHead : (bootstrap.heads.find((h) => h.id === headId) ?? null);
  // Vikram sir already wrote this money himself: it is waiting on Home for a "Yes, got it"
  const waitingHandover = ownerMoney ? session.handovers.find((h) => h.status === 'pending' && h.amountPaise === paise) : undefined;
  const site = bootstrap.sites.find((s) => s.id === siteId) ?? null;
  const title = isIn ? tr('पैसा आया', 'Money In') : tr('पैसा गया', 'Money Out');
  const stepIndex = ORDER.indexOf(step);
  const today = todayIST();

  const headChoices: HeadItem[] = useMemo(() => {
    if (isIn) {
      const picked = RECEIVED_HEADS.map((id) => bootstrap.heads.find((h) => h.id === id)).filter((h): h is HeadItem => Boolean(h));
      return picked.length ? picked : bootstrap.heads;
    }
    const frequent = FREQUENT_HEADS.map((id) => bootstrap.heads.find((h) => h.id === id)).filter((h): h is HeadItem => Boolean(h));
    return [...frequent, ...bootstrap.heads.filter((h) => !FREQUENT_HEADS.includes(h.id))];
  }, [bootstrap.heads, isIn]);

  const recentPayers = useMemo(() => {
    const seen = new Set<string>();
    for (const t of session.ledger?.transactions ?? []) {
      // Money from Vikram sir arrives as a handover, so never suggest him as a payer here
      const fromOwner = t.receivedSource === 'owner_handover' || t.receivedSource === 'owner_direct';
      if (t.type === 'received' && !fromOwner && !t.cancelledAt && t.payerName && !seen.has(t.payerName)) seen.add(t.payerName);
      if (seen.size >= 4) break;
    }
    return [...seen];
  }, [session.ledger]);

  const goBackStep = () => {
    if (step === 'amount' || step === 'done') return false;
    setStep(ORDER[Math.max(0, stepIndex - 1)]!);
    return true;
  };
  useBackHandler(goBackStep);

  if (!site) {
    return (
      <div className="flex-1 flex flex-col min-h-0 paper anim-screen">
        <TopBar title={title} onBack={app.pop} />
        <div className="px-4">
          <Note tone="warn">{tr('आपके नाम पर कोई साइट नहीं है। विक्रम सर से साइट जुड़वाएं।', 'No site is assigned to you. Ask Vikram sir to add one.')}</Note>
        </div>
      </div>
    );
  }

  const save = async () => {
    if (saving || !head || !paise) return;
    setSaving(true);
    const payload: CreateTransactionInput = {
      clientMutationId: newRequestKey(),
      siteId: site.id,
      type: isIn ? 'received' : 'paid',
      amountPaise: paise,
      mode,
      txnDate: todayIST(),
      categoryId: head.categoryId,
      headId: head.id,
      details: note.trim().slice(0, 200),
      ...(ownerMoney
        ? { receivedSource: 'owner_handover' as const }
        : isIn
          ? { receivedSource: 'party_client' as const, payerName: payer.trim() }
          : {}),
    };
    const entry: OutboxEntry = {
      clientMutationId: payload.clientMutationId,
      userId: bootstrap.user.id,
      payload,
      receiptBlob: photo?.blob,
      receiptContentType: photo?.contentType,
      createdAt: Date.now(),
      status: 'pending',
    };
    let outcome: Result = { kind: 'offline' };
    try {
      // Always keep it on the phone first, so a bad network never loses the entry
      await enqueueOutbox(entry);
      if (navigator.onLine) {
        try {
          await submitTransactionToServer(entry);
          await removeOutbox(entry.clientMutationId);
          outcome = { kind: 'online' };
        } catch (err) {
          const failed = applySubmitFailureToEntry(entry, err);
          await enqueueOutbox(failed.updatedEntry);
          if (failed.disposition === 'auth') {
            outcome = { kind: 'offline' };
            session.onAuthExpired();
          } else if (failed.disposition === 'rejected') {
            outcome = { kind: 'rejected', message: failed.message, photoOnly: failed.rejectionScope === 'receipt' };
          } else {
            outcome = failed.updatedEntry.entrySavedOnServer ? { kind: 'photo-pending' } : { kind: 'offline' };
          }
        }
      }
    } finally {
      setSaving(false);
    }
    setResult(outcome);
    setStep('done');
    vibrate(30);
    void session.onEntrySaved();
  };

  const resetForAnother = () => {
    setDigits('');
    setHeadId(isIn ? (bootstrap.heads.find((h) => h.id === 'hd_party_payment')?.id ?? null) : null);
    setPayer('');
    setFromOwner(null);
    setPhoto(null);
    setNote('');
    setResult(null);
    setStep('amount');
  };

  if (step === 'done' && result) {
    const good = result.kind === 'online' || result.kind === 'photo-pending';
    return (
      <div className="flex-1 flex flex-col paper anim-screen">
        <div className="flex-1 scroll-area flex flex-col items-center justify-center px-6 text-center">
          {result.kind === 'rejected' && !result.photoOnly ? (
            <span className="w-[120px] h-[120px] rounded-full bg-out text-white flex items-center justify-center anim-pop">
              <CircleAlert className="w-16 h-16" />
            </span>
          ) : (
            <SuccessMark tone={good ? 'in' : 'amber'} />
          )}
          <h1 className="font-head text-[30px] font-extrabold mt-6 leading-tight">
            {result.kind === 'rejected' && !result.photoOnly
              ? tr('एंट्री नहीं गई', 'Entry not accepted')
              : result.kind === 'offline'
                ? tr('फोन में सेव हो गया', 'Saved on the phone')
                : tr('सेव हो गया!', 'Saved!')}
          </h1>
          <p className={`num text-[30px] font-extrabold mt-1 ${isIn ? 'text-in' : 'text-out'}`}>
            {isIn ? '+' : '−'}
            {inr(paise)}
          </p>
          <p className="text-[17px] font-semibold text-ink-2">{ownerMoney ? tr('विक्रम सर से', 'From Vikram sir') : isIn ? payer : head ? headName(head, lang) : ''}</p>
          <div className="mt-5 max-w-sm w-full text-left">
            {result.kind === 'online' ? (
              <p className="text-center text-[15px] text-ink-3 font-semibold">
                {ownerMoney
                  ? tr('हिसाब में जुड़ गया। विक्रम सर देखकर ✓ करेंगे।', 'Added to your account. Vikram sir will check and tick it.')
                  : tr('विक्रम सर को दिख जाएगी', 'Vikram sir can see it now')}
              </p>
            ) : result.kind === 'offline' ? (
              <Note tone="warn">
                <span className="inline-flex items-start gap-2">
                  <CloudOff className="w-5 h-5 shrink-0 mt-0.5" aria-hidden />
                  {tr('नेटवर्क नहीं है। एंट्री फोन में सुरक्षित है — नेटवर्क आते ही अपने आप चली जाएगी।', 'No network. The entry is safe on your phone and will go by itself when the network is back.')}
                </span>
              </Note>
            ) : result.kind === 'photo-pending' ? (
              <Note tone="warn">{tr('एंट्री चली गई। बिल की फोटो नेटवर्क आने पर जाएगी।', 'The entry was sent. The bill photo will go when the network is better.')}</Note>
            ) : (
              <Note tone="error">
                {result.photoOnly
                  ? tr('एंट्री चली गई, पर फोटो नहीं गई:', 'The entry was sent, but the photo was not accepted:')
                  : tr('यह एंट्री सर्वर ने नहीं ली:', 'The server did not accept this entry:')}{' '}
                {plainServerMessage(result.message, lang)}
              </Note>
            )}
          </div>
        </div>
        <div className="p-4 grid gap-3 shrink-0">
          <Btn tone={isIn ? 'in' : 'out'} onClick={resetForAnother} icon={RefreshCw}>
            {tr('एक और एंट्री', 'Add another')}
          </Btn>
          <Btn tone="white" onClick={() => (result.kind === 'rejected' ? app.goTab('entries') : app.goTab('home'))}>
            {result.kind === 'rejected' ? tr('मेरा हिसाब देखें', 'See my entries') : tr('होम पर जाएं', 'Go home')}
          </Btn>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 paper anim-screen">
      <div className={`h-1.5 shrink-0 ${isIn ? 'bg-in' : 'bg-out'}`} />
      <TopBar title={title} sub={tr(`कदम ${stepIndex + 1} / 4`, `Step ${stepIndex + 1} of 4`)} onBack={() => (goBackStep() ? undefined : app.pop())} helpTopic="entry" />
      <StepBar count={4} index={stepIndex} tone={isIn ? 'in' : 'out'} />

      {step === 'amount' ? (
        <>
          <div className="flex-1 scroll-area px-4">
            <p className="font-head text-[22px] font-bold text-ink-2 mt-1">{tr('कितने रुपये?', 'How much?')}</p>
            <div className="ruled bg-white rounded-[22px] border border-line mt-2 px-4 pt-2 pb-3" aria-live="polite">
              <div className={`num text-[52px] font-extrabold leading-none py-2 flex items-baseline gap-1 ${digits ? (isIn ? 'text-in' : 'text-out') : 'text-ink/25'}`}>
                <span className="text-[32px]">₹</span>
                <span>{digits ? Number(digits).toLocaleString('en-IN') : '0'}</span>
                <span className="w-[3px] h-[42px] bg-ink/60 self-center ml-1 animate-pulse" aria-hidden />
              </div>
              <p className="text-[15px] font-semibold text-ink-2 min-h-[22px]">{paise ? words(paise, lang) : tr('रकम लिखें', 'Type the amount')}</p>
            </div>
            {!isIn && paise > BIG_EXPENSE_HINT_PAISE ? (
              <div className="mt-2">
                <Note tone="warn">{tr('बड़ा खर्च — बिल की फोटो ज़रूर लगाएं', 'Big expense — please add the bill photo')}</Note>
              </div>
            ) : null}
            <p className="text-[15px] font-bold text-ink-3 mt-4 mb-2">{isIn ? tr('कैसे मिला?', 'How did you get it?') : tr('कैसे दिया?', 'How did you pay?')}</p>
            <Seg<PaymentMode>
              value={mode}
              onChange={setMode}
              options={[
                { value: 'cash', label: tr('नकद', 'Cash'), Icon: Banknote },
                { value: 'upi', label: 'UPI', Icon: Smartphone },
                { value: 'bank', label: tr('बैंक', 'Bank'), Icon: Landmark },
              ]}
            />
            {bootstrap.sites.length > 1 ? (
              <>
                <p className="text-[15px] font-bold text-ink-3 mt-4 mb-2">{tr('कौन सी साइट?', 'Which site?')}</p>
                <Seg value={siteId} onChange={setSiteId} options={bootstrap.sites.map((s) => ({ value: s.id, label: s.name, Icon: Building2 }))} />
              </>
            ) : null}
            <div className="h-3" />
          </div>
          <div className="shrink-0">
            <Keypad onDigit={(d) => setDigits((v) => typeNumber(v, d, { decimals: 0, maxLength: 8 }))} onDelete={() => setDigits((v) => v.slice(0, -1))} />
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
          <p className="font-head text-[22px] font-bold text-ink-2 mt-1 mb-3">{tr('किस पर खर्च किया?', 'What was it for?')}</p>
          <div className="grid grid-cols-3 gap-2.5">
            {headChoices.map((h) => {
              const on = h.id === headId;
              const look = headLook(h.id);
              return (
                <button
                  key={h.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    vibrate(10);
                    setHeadId(h.id);
                    window.clearTimeout(autoNext.current);
                    autoNext.current = window.setTimeout(() => setStep('photo'), 220);
                  }}
                  className={`press min-h-[112px] rounded-[20px] border-2 bg-white flex flex-col items-center justify-center gap-2 px-1 py-2 ${on ? 'border-amber ring-4 ring-amber/30' : 'border-line'}`}
                >
                  <IconTile Icon={look.Icon} color={look.color} size={52} />
                  <span className="text-[15px] font-bold leading-tight text-center">{headName(h, lang)}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {step === 'what' && isIn ? (
        <>
          <div className="flex-1 scroll-area px-4 pb-4">
            <p className="font-head text-[22px] font-bold text-ink-2 mt-1">{tr('किससे मिला?', 'Who gave it?')}</p>
            <div className="grid grid-cols-2 gap-3 mt-3" role="radiogroup" aria-label={tr('किससे मिला?', 'Who gave it?')}>
              <SourceTile on={fromOwner === true} Icon={HandCoins} label={tr('विक्रम सर से', 'From Vikram sir')} onClick={() => setFromOwner(true)} />
              <SourceTile on={fromOwner === false} Icon={UserRound} label={tr('किसी और से', 'From someone else')} sub={tr('पार्टी / ग्राहक', 'Party / client')} onClick={() => setFromOwner(false)} />
            </div>
            {fromOwner === true ? (
              waitingHandover ? (
                <div className="mt-4 space-y-3">
                  <Note tone="warn">
                    {tr(
                      `विक्रम सर ने ${inr(paise)} पहले ही लिख दिया है। दोबारा न लिखें — होम पर "हाँ, मिल गए" दबाएं।`,
                      `Vikram sir already wrote ${inr(paise)}. Do not write it again — tap "Yes, got it" on Home.`
                    )}
                  </Note>
                  <Btn tone="ink" size="md" className="w-full" onClick={() => app.goTab('home')}>
                    {tr('होम पर जाएं', 'Go home')}
                  </Btn>
                </div>
              ) : (
                <div className="mt-4">
                  <Note>{tr('पैसा अभी से आपके हिसाब में जुड़ जाएगा। विक्रम सर बाद में देखकर ✓ करेंगे।', 'The money is added to your account now. Vikram sir will check it and tick it later.')}</Note>
                </div>
              )
            ) : null}
            {fromOwner === false ? (
              <>
                <label className="block mt-4">
                  <span className="sr-only">{tr('देने वाले का नाम', 'Payer name')}</span>
                  <span className="flex items-center gap-2 bg-white border-2 border-line focus-within:border-amber rounded-2xl px-4">
                    <UserRound className="w-6 h-6 text-ink-3" aria-hidden />
                    <input
                      value={payer}
                      maxLength={120}
                      onChange={(e) => setPayer(e.target.value)}
                      placeholder={tr('नाम लिखें', 'Type a name')}
                      className="flex-1 min-h-[60px] bg-transparent text-[19px] font-semibold outline-none"
                    />
                  </span>
                </label>
                {recentPayers.length ? (
                  <>
                    <p className="text-[15px] font-bold text-ink-3 mt-4 mb-2">{tr('पहले वाले', 'Recent')}</p>
                    <div className="flex flex-wrap gap-2">
                      {recentPayers.map((name) => (
                        <button
                          key={name}
                          type="button"
                          onClick={() => setPayer(name)}
                          className={`press min-h-[48px] px-4 rounded-2xl border-2 text-[16px] font-bold ${payer === name ? 'bg-ink text-white border-ink' : 'bg-white border-line'}`}
                        >
                          {name}
                        </button>
                      ))}
                    </div>
              </>
            ) : null}
            <p className="text-[15px] font-bold text-ink-3 mt-5 mb-2">{tr('किस बात का?', 'For what?')}</p>
            <div className="grid grid-cols-3 gap-2">
              {headChoices.map((h) => {
                const on = headId === h.id;
                const look = headLook(h.id);
                return (
                  <button
                    key={h.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setHeadId(h.id)}
                    className={`press min-h-[96px] rounded-[20px] border-2 bg-white flex flex-col items-center justify-center gap-1.5 px-1 ${on ? 'border-amber ring-4 ring-amber/30' : 'border-line'}`}
                  >
                    <IconTile Icon={look.Icon} color={look.color} size={44} />
                    <span className="text-[14px] font-bold text-center leading-tight">{headName(h, lang)}</span>
                  </button>
                );
              })}
            </div>
              </>
            ) : null}
          </div>
          <div className="shrink-0 p-4 pt-2">
            <Btn
              tone="in"
              className="w-full"
              disabled={fromOwner === null || (fromOwner ? Boolean(waitingHandover) || !transferHead : payer.trim().length < 2 || !headId)}
              onClick={() => setStep('photo')}
              icon={ArrowRight}
            >
              {tr('आगे', 'Next')}
            </Btn>
          </div>
        </>
      ) : null}

      {step === 'photo' ? (
        <>
          <div className="flex-1 scroll-area px-4 pb-4">
            <p className="font-head text-[22px] font-bold text-ink-2 mt-1">
              {ownerMoney
                ? mode === 'cash'
                  ? tr('फोटो (ज़रूरी नहीं)', 'Photo (optional)')
                  : tr('UPI या बैंक की पर्ची की फोटो', 'Photo of the UPI or bank slip')
                : isIn
                  ? tr('रसीद या UPI की फोटो', 'Receipt or UPI photo')
                  : tr('बिल की फोटो', 'Bill photo')}
            </p>
            {ownerMoney && mode !== 'cash' ? (
              <p className="text-[14px] font-semibold text-ink-3">{tr('फोटो से विक्रम सर को ✓ करना आसान होगा', 'A photo makes it easy for Vikram sir to tick it')}</p>
            ) : null}
            <div className="bg-white rounded-[22px] border border-line mt-3 p-5 flex flex-col items-center text-center">
              {photo ? (
                <div className="flex items-center gap-4 w-full anim-pop">
                  <img src={photo.previewUrl} alt={tr('खींची गई फोटो', 'Photo taken')} className="w-[84px] h-[104px] object-cover rounded-xl shadow-md" />
                  <div className="text-left flex-1">
                    <p className="flex items-center gap-1.5 text-[18px] font-bold text-in">
                      <Check className="w-6 h-6" strokeWidth={3} />
                      {tr('फोटो लग गई', 'Photo added')}
                    </p>
                    <div className="mt-2">
                      <PhotoButton tone="white" label={tr('दोबारा खींचें', 'Take again')} onPhoto={setPhoto} />
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  <PhotoButton big label={tr('फोटो खींचें', 'Take photo')} onPhoto={setPhoto} />
                  <p className="text-[14px] text-ink-3 font-semibold mt-3">{tr('बिल साफ़ दिखे, पूरा फ्रेम में हो', 'Keep the whole bill clear in the frame')}</p>
                </>
              )}
            </div>
            <label className="block mt-4">
              <span className="text-[15px] font-bold text-ink-3">{tr('कुछ लिखना है? (ज़रूरी नहीं)', 'Anything to note? (optional)')}</span>
              <span className="mt-2 flex items-start gap-2 bg-white border-2 border-line focus-within:border-amber rounded-2xl px-4 py-3">
                <Pencil className="w-5 h-5 text-ink-3 mt-1" aria-hidden />
                <textarea
                  value={note}
                  maxLength={200}
                  onChange={(e) => setNote(e.target.value)}
                  rows={2}
                  placeholder={tr('जैसे: गाड़ी नंबर, किसको दिया', 'e.g. vehicle number, paid to whom')}
                  className="flex-1 bg-transparent text-[17px] font-semibold outline-none resize-none"
                />
              </span>
            </label>
          </div>
          <div className="shrink-0 p-4 pt-2">
            <Btn tone={isIn ? 'in' : 'out'} className="w-full" onClick={() => setStep('confirm')} icon={ArrowRight}>
              {photo ? tr('आगे', 'Next') : isIn ? tr('फोटो के बिना आगे', 'Next without photo') : tr('बिल नहीं है, आगे', 'No bill, next')}
            </Btn>
          </div>
        </>
      ) : null}

      {step === 'confirm' && head ? (
        <>
          <div className="flex-1 scroll-area px-4 pb-4">
            <p className="font-head text-[22px] font-bold text-ink-2 mt-1 mb-3">{tr('एक बार देख लें', 'Please check once')}</p>
            <ReceiptSlip
              tone={isIn ? 'in' : 'out'}
              label={title}
              big={inr(paise)}
              bigSub={words(paise, lang)}
              rows={[
                ...(isIn ? [{ k: tr('किससे', 'From'), v: ownerMoney ? tr('विक्रम सर', 'Vikram sir') : payer, Icon: UserRound, onEdit: () => setStep('what') }] : []),
                ...(ownerMoney
                  ? [
                      {
                        k: tr('जाँच', 'Check'),
                        v: <Chip tone="amber" icon={Clock}>{tr('विक्रम सर देखेंगे', 'Vikram sir will check')}</Chip>,
                        Icon: HandCoins,
                      },
                    ]
                  : [
                      {
                        k: isIn ? tr('किस बात का', 'For') : tr('किस पर', 'For'),
                        v: (
                          <span className="inline-flex items-center gap-2">
                            <IconTile Icon={headLook(head.id).Icon} color={isIn ? IN_COLOR : headLook(head.id).color} size={30} />
                            {headName(head, lang)}
                          </span>
                        ),
                        Icon: Tag,
                        onEdit: () => setStep('what'),
                      },
                    ]),
                { k: tr('कैसे', 'How'), v: modeLabel(mode, lang), Icon: WalletCards, onEdit: () => setStep('amount') },
                { k: tr('साइट', 'Site'), v: site.name, Icon: Building2, ...(bootstrap.sites.length > 1 ? { onEdit: () => setStep('amount') } : {}) },
                { k: tr('तारीख', 'Date'), v: `${tr('आज', 'Today')}, ${dayLabel(today, lang)}`, Icon: CalendarDays },
                {
                  k: tr('फोटो', 'Photo'),
                  v: photo ? <Chip tone="in" icon={Check}>{tr('लगी है', 'Added')}</Chip> : <Chip tone="amber" icon={ImageIcon}>{tr('नहीं लगी', 'Not added')}</Chip>,
                  Icon: Camera,
                  onEdit: () => setStep('photo'),
                },
                ...(note.trim() ? [{ k: tr('नोट', 'Note'), v: note.trim(), Icon: Pencil, onEdit: () => setStep('photo') }] : []),
              ]}
            />
          </div>
          <div className="shrink-0 p-4 pt-2">
            <Btn tone={isIn ? 'in' : 'out'} className="w-full" onClick={() => void save()} disabled={saving} icon={saving ? undefined : Check}>
              {saving ? <Busy text={tr('सेव हो रहा है…', 'Saving…')} /> : tr('हाँ, सही है — सेव करें', 'Yes, correct — Save')}
            </Btn>
          </div>
        </>
      ) : null}
    </div>
  );
}

/** One of the two big "who gave it?" choices in Money In */
function SourceTile({ on, Icon, label, sub, onClick }: { on: boolean; Icon: LucideIcon; label: string; sub?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={() => {
        vibrate(10);
        onClick();
      }}
      className={`press min-h-[112px] rounded-[22px] border-2 bg-white flex flex-col items-center justify-center gap-2 px-2 py-3 ${on ? 'border-in ring-4 ring-in/25' : 'border-line'}`}
    >
      <IconTile Icon={Icon} color={IN_COLOR} size={52} />
      <span className="font-head text-[18px] font-bold leading-tight text-center">{label}</span>
      {sub ? <span className="text-[13px] font-semibold text-ink-3 -mt-1">{sub}</span> : null}
    </button>
  );
}