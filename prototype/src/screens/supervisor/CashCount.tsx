import { useState } from 'react';
import { Banknote, Check, Coins, Lock, ShieldCheck } from 'lucide-react';
import { useApp } from '../../store';
import { Btn, inr, Keypad, SuccessMark, TopBar, words } from '../../ui/kit';

export function CashCountScreen({ preset }: { preset?: { paise?: number; step?: 'count' | 'done' } }) {
  const app = useApp();
  const { tr, lang } = app;
  const [digits, setDigits] = useState(preset?.paise ? String(preset.paise / 100) : '');
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState(preset?.step === 'done');
  const paise = Number(digits || '0') * 100;

  if (done) {
    return (
      <div className="flex-1 flex flex-col paper anim-screen">
        <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
          <SuccessMark />
          <h1 className="font-display text-[30px] font-extrabold mt-6 leading-tight">{tr('गिनती सेव हो गई', 'Count saved')}</h1>
          <p className="num text-[30px] font-extrabold mt-1">{inr(paise)}</p>
          <p className="text-[16px] text-ink-2 font-semibold mt-2 max-w-xs">
            {tr('धन्यवाद! अब होम पर आपका नकद दिखेगा। अगली गिनती 7 दिन बाद।', 'Thank you! Your cash now shows on Home. Next count in 7 days.')}
          </p>
        </div>
        <div className="p-4">
          <Btn tone="ink" className="w-full" onClick={() => app.goTab('home')}>
            {tr('होम पर जाएं', 'Go home')}
          </Btn>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 paper anim-screen">
      <TopBar title={tr('कैश गिनती', 'Cash count')} onBack={app.pop} helpTopic="count" />
      <div className="flex-1 scroll-area px-4">
        <div className="flex items-center gap-3 bg-white rounded-[22px] border border-line p-4">
          <span className="relative w-14 h-14 shrink-0">
            <span className="absolute inset-0 rounded-2xl bg-in-soft text-in flex items-center justify-center">
              <Banknote className="w-8 h-8" />
            </span>
            <Coins className="absolute -right-1.5 -bottom-1.5 w-7 h-7 text-amber-ink bg-amber-soft rounded-full p-1" />
          </span>
          <div>
            <p className="font-display text-[20px] font-bold leading-snug">{tr('अभी आपके हाथ में कितना नकद है?', 'How much cash do you have right now?')}</p>
            <p className="text-[14px] text-ink-3 font-semibold">{tr('सारे नोट और सिक्के गिनें', 'Count all notes and coins')}</p>
          </div>
        </div>
        <div className="mt-3 bg-white rounded-[22px] border border-line px-4 pt-2 pb-3" aria-live="polite">
          <div className={`num text-[52px] font-extrabold leading-none py-2 flex items-baseline gap-1 ${digits ? 'text-ink' : 'text-ink/25'}`}>
            <span className="text-[32px]">₹</span>
            {digits ? Number(digits).toLocaleString('en-IN') : '0'}
          </div>
          <p className="text-[15px] font-semibold text-ink-2 min-h-[22px]">{paise ? words(paise, lang) : tr('गिनकर रकम लिखें', 'Type the counted amount')}</p>
        </div>
        <p className="mt-3 flex items-start gap-2 text-[14px] font-semibold text-ink-3">
          <ShieldCheck className="w-5 h-5 shrink-0 text-in" />
          {tr('जितना सच में है उतना लिखें। कम या ज़्यादा हो तो भी ठीक है — विक्रम सर मिलान करेंगे।', 'Write the real amount. More or less is fine — Vikram sir will match it.')}
        </p>
      </div>
      {confirming ? (
        <div className="shrink-0 bg-white border-t border-line p-4 anim-sheet">
          <p className="text-[15px] font-bold text-ink-3">{tr('आपने गिना', 'You counted')}</p>
          <p className="num text-[34px] font-extrabold">{inr(paise)}</p>
          <p className="cheque-line text-[15px] font-semibold text-ink-2">{words(paise, lang)}</p>
          <p className="mt-2 flex items-center gap-2 text-[14px] font-semibold text-amber-ink">
            <Lock className="w-4 h-4" />
            {tr('सेव करने के बाद बदल नहीं सकते', 'You cannot change it after saving')}
          </p>
          <div className="grid grid-cols-[1fr_1.6fr] gap-2 mt-3">
            <Btn tone="white" size="md" onClick={() => setConfirming(false)}>
              {tr('बदलें', 'Change')}
            </Btn>
            <Btn
              tone="in"
              size="md"
              icon={Check}
              onClick={() => {
                app.submitCount(paise);
                setDone(true);
              }}
            >
              {tr('हाँ, सेव करें', 'Yes, save')}
            </Btn>
          </div>
        </div>
      ) : (
        <div className="shrink-0">
          <Keypad onDigit={(d) => setDigits((v) => (v + d).replace(/^0+/, '').slice(0, 8))} onDelete={() => setDigits((v) => v.slice(0, -1))} />
          <div className="px-3 pb-3 bg-paper-2">
            <Btn tone="ink" className="w-full" disabled={!digits} onClick={() => setConfirming(true)}>
              {tr('आगे', 'Next')}
            </Btn>
          </div>
        </div>
      )}
    </div>
  );
}
