import { useRef, useState } from 'react';
import { ArrowRight, Banknote, Check, Coins, ShieldCheck } from 'lucide-react';
import { apiJson } from '../../lib/api';
import { errorText, newRequestKey, useBackHandler, useSimple } from '../context';
import { Btn, Busy, Card, inr, Keypad, Note, ReceiptSlip, SuccessMark, TopBar, typeNumber, words } from '../kit';

type Step = 'count' | 'confirm' | 'done';

interface SavedCount {
  countedPaise: number;
  expectedPaise: number | null;
  differencePaise: number | null;
}

/** Blind cash count: the person counts the cash in hand without seeing the expected total. */
export function CashCountScreen() {
  const app = useSimple();
  const { tr, lang, session } = app;
  const status = session.countStatus;
  const [step, setStep] = useState<Step>('count');
  const [digits, setDigits] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<SavedCount | null>(null);
  const requestKey = useRef<string | null>(null);

  useBackHandler(() => {
    if (step !== 'confirm') return false;
    setStep('count');
    return true;
  });

  const enabled = status ? status.enabled !== false : Boolean(session.bootstrap.user.cashCountStartAt);
  const blocker = !enabled
    ? tr('आपके लिए कैश गिनती चालू नहीं है।', 'Cash counts are not turned on for you.')
    : !session.online
      ? tr('गिनती भेजने के लिए नेटवर्क चाहिए।', 'You need network to send the count.')
      : session.outbox.length > 0
        ? tr('पहले फोन में रखी सारी एंट्री भेजें (मेरा हिसाब में "अभी भेजें"), फिर गिनती करें।', 'First send the entries saved on the phone ("Send now" in My entries), then count.')
        : status?.hasPendingHandover
          ? tr('पहले होम पर विक्रम सर से आया पैसा "मिला / नहीं मिला" करें, फिर गिनती करें।', 'First confirm the money from Vikram sir on Home, then count.')
          : status?.hasPendingSalaryConfirmation
            ? tr('पहले सैलरी का पैसा मिलने की बात पक्की करें, फिर गिनती करें।', 'First confirm the salary cash, then count.')
            : '';
  const paise = Number(digits || '0') * 100;

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    requestKey.current ??= newRequestKey();
    try {
      const res = await apiJson<{ count: SavedCount }>('/api/ledger/cash-counts', {
        method: 'POST',
        headers: { 'Idempotency-Key': requestKey.current },
        body: JSON.stringify({ countedPaise: paise, note: note.trim().slice(0, 200), hasUnsynced: session.outbox.length > 0 }),
      });
      setSaved(res.count);
      setStep('done');
      await Promise.all([session.reloadCountStatus(), session.reloadLedger()]);
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setBusy(false);
    }
  };

  if (step === 'done' && saved) {
    const diff = saved.differencePaise;
    return (
      <div className="flex-1 flex flex-col paper anim-screen">
        <div className="flex-1 scroll-area flex flex-col items-center justify-center px-6 text-center">
          <SuccessMark />
          <h1 className="font-head text-[30px] font-extrabold mt-6 leading-tight">{tr('गिनती सेव हो गई', 'Count saved')}</h1>
          <p className="num text-[32px] font-extrabold mt-1">{inr(saved.countedPaise)}</p>
          <div className="mt-4 max-w-sm w-full text-left">
            {diff === null ? null : diff === 0 ? (
              <Note>{tr('हिसाब से पूरा मिला ✓', 'Matches the account exactly ✓')}</Note>
            ) : (
              <Note tone="warn">
                {diff > 0
                  ? tr(`हिसाब से ${inr(diff)} ज़्यादा है। विक्रम सर देखेंगे।`, `${inr(diff)} more than the account. Vikram sir will check.`)
                  : tr(`हिसाब से ${inr(-diff)} कम है। विक्रम सर देखेंगे।`, `${inr(-diff)} less than the account. Vikram sir will check.`)}
              </Note>
            )}
          </div>
        </div>
        <div className="p-4 shrink-0">
          <Btn tone="white" className="w-full" onClick={app.pop}>
            {tr('वापस जाएं', 'Go back')}
          </Btn>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 paper anim-screen">
      <TopBar title={tr('कैश गिनती', 'Cash count')} onBack={() => (step === 'confirm' ? setStep('count') : app.pop())} helpTopic="count" />
      {step === 'count' ? (
        <>
          <div className="flex-1 scroll-area px-4">
            <Card className="p-4 flex items-center gap-3">
              <span className="relative w-14 h-14 rounded-2xl bg-in-soft text-in flex items-center justify-center shrink-0">
                <Banknote className="w-8 h-8" />
                <Coins className="absolute -right-1.5 -bottom-1.5 w-6 h-6 text-amber-ink bg-amber-soft rounded-full p-0.5" />
              </span>
              <div>
                <p className="font-head text-[19px] font-bold leading-snug">{tr('अभी आपके हाथ में कितना नकद है?', 'How much cash do you have right now?')}</p>
                <p className="text-[14px] text-ink-3 font-semibold">{tr('सारे नोट और सिक्के गिनें', 'Count all notes and coins')}</p>
              </div>
            </Card>
            {blocker ? (
              <div className="mt-3">
                <Note tone="warn">{blocker}</Note>
              </div>
            ) : (
              <>
                <div className="bg-white rounded-[22px] border border-line mt-3 px-4 pt-2 pb-3" aria-live="polite">
                  <div className={`num text-[52px] font-extrabold leading-none py-2 flex items-baseline gap-1 ${digits ? 'text-ink' : 'text-ink/25'}`}>
                    <span className="text-[32px]">₹</span>
                    <span>{digits ? Number(digits).toLocaleString('en-IN') : '0'}</span>
                  </div>
                  <p className="text-[15px] font-semibold text-ink-2 min-h-[22px]">{digits ? words(paise, lang) : tr('गिनकर रकम लिखें', 'Count and type the amount')}</p>
                </div>
                <p className="mt-3 flex items-start gap-2 text-[14px] text-ink-3 font-semibold">
                  <ShieldCheck className="w-5 h-5 text-in shrink-0" />
                  {tr('जितना सच में है उतना लिखें। कम या ज़्यादा हो तो भी ठीक है — विक्रम सर मिलान करेंगे।', 'Write the real amount. More or less is fine — Vikram sir will match it.')}
                </p>
              </>
            )}
            <div className="h-3" />
          </div>
          {!blocker ? (
            <div className="shrink-0">
              <Keypad onDigit={(d) => setDigits((v) => typeNumber(v, d, { decimals: 0, maxLength: 8 }))} onDelete={() => setDigits((v) => v.slice(0, -1))} />
              <div className="px-3 pb-3 bg-paper-2">
                <Btn tone="ink" className="w-full" disabled={digits === ''} onClick={() => setStep('confirm')} icon={ArrowRight}>
                  {tr('आगे', 'Next')}
                </Btn>
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div className="flex-1 scroll-area px-4 pb-4">
            <p className="font-head text-[22px] font-bold text-ink-2 mt-1 mb-3">{tr('एक बार देख लें', 'Please check once')}</p>
            <ReceiptSlip tone="in" label={tr('हाथ में नकद', 'Cash in hand')} big={inr(paise)} bigSub={words(paise, lang)} rows={[]} />
            <label className="block mt-4">
              <span className="text-[15px] font-bold text-ink-3">{tr('कुछ लिखना है? (ज़रूरी नहीं)', 'Anything to note? (optional)')}</span>
              <textarea
                value={note}
                maxLength={200}
                onChange={(e) => setNote(e.target.value)}
                rows={2}
                className="mt-2 w-full bg-white border-2 border-line focus:border-amber rounded-2xl px-4 py-3 text-[17px] font-semibold outline-none resize-none"
              />
            </label>
            {error ? (
              <div className="mt-3">
                <Note tone="error">{error}</Note>
              </div>
            ) : null}
            <div className="mt-3">
              <Note tone="warn">{tr('सेव करने के बाद गिनती बदल नहीं सकते।', 'You cannot change the count after saving.')}</Note>
            </div>
          </div>
          <div className="shrink-0 p-4 pt-2">
            <Btn tone="in" className="w-full" icon={busy ? undefined : Check} disabled={busy} onClick={() => void submit()}>
              {busy ? <Busy text={tr('भेज रहे हैं…', 'Sending…')} /> : tr('हाँ, सही है — सेव करें', 'Yes, correct — Save')}
            </Btn>
          </div>
        </>
      )}
    </div>
  );
}
