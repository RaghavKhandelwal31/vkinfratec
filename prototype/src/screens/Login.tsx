import { useEffect, useState } from 'react';
import { ArrowRight, Check, CircleAlert, Phone } from 'lucide-react';
import { useApp, useBackHandler, vibrate } from '../store';
import { AppIcon } from '../ui/frame';
import { Btn, Keypad } from '../ui/kit';

type Step = 'phone' | 'pin' | 'busy';

function formatPhone(d: string): string {
  return d.length > 5 ? `${d.slice(0, 5)} ${d.slice(5)}` : d;
}

/** Mobile number, then a 4-digit PIN, both on the big number pad. */
export function Login() {
  const app = useApp();
  const { tr, role } = app;
  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const badStart = phone.length > 0 && !/^[6-9]/.test(phone);

  useBackHandler(() => {
    if (step !== 'pin') return false;
    setPin('');
    setStep('phone');
    return true;
  });

  const { setPhase } = app;
  useEffect(() => {
    if (pin.length !== 4) return;
    setStep('busy');
    vibrate(20);
    const t = window.setTimeout(() => setPhase('app'), 800);
    return () => window.clearTimeout(t);
  }, [pin, setPhase]);

  return (
    <div className="absolute inset-0 flex flex-col paper">
      <div className="shrink-0 bg-ink text-white px-5 pt-5 pb-6">
        <AppIcon size={50} />
        <h1 className="font-display text-[28px] font-extrabold mt-3 leading-tight">{step === 'phone' ? tr('नमस्ते!', 'Namaste!') : tr('अपना PIN डालें', 'Enter your PIN')}</h1>
        <p className="text-white/75 text-[16px] font-semibold leading-snug">
          {step === 'phone' ? tr('अपना मोबाइल नंबर डालें', 'Enter your mobile number') : tr(`+91 ${formatPhone(phone)} के लिए 4 अंक`, `4 digits for +91 ${formatPhone(phone)}`)}
        </p>
      </div>

      <div className="flex-1 min-h-0 scroll-area px-5 pt-6">
        {step === 'phone' ? (
          <>
            <div className={`bg-white rounded-[22px] border-2 px-4 py-4 flex items-center gap-3 ${badStart ? 'border-out' : 'border-line'}`} aria-live="polite">
              <Phone className="w-6 h-6 text-ink-3 shrink-0" aria-hidden />
              <span className="num text-[24px] font-bold text-ink-3">+91</span>
              <span className="w-px h-8 bg-line" aria-hidden />
              <span className="num text-[30px] font-extrabold tracking-wide">{phone ? formatPhone(phone) : <span className="text-ink/20">98765 43210</span>}</span>
            </div>
            {badStart ? (
              <p className="mt-2 flex items-center gap-2 text-[15px] font-semibold text-out">
                <CircleAlert className="w-5 h-5 shrink-0" />
                {tr('मोबाइल नंबर 6, 7, 8 या 9 से शुरू होता है', 'Mobile numbers start with 6, 7, 8 or 9')}
              </p>
            ) : phone.length === 10 ? (
              <p className="mt-2 flex items-center gap-1.5 text-[15px] font-bold text-in">
                <Check className="w-5 h-5" strokeWidth={3} />
                {tr('नंबर पूरा है', 'Number complete')}
              </p>
            ) : (
              <p className="mt-2 text-[15px] font-semibold text-ink-3">{tr(`${10 - phone.length} अंक और`, `${10 - phone.length} more digits`)}</p>
            )}
          </>
        ) : (
          <>
            <div className="flex justify-center gap-5 py-3" aria-label={tr(`${pin.length} अंक डाले`, `${pin.length} digits entered`)}>
              {[0, 1, 2, 3].map((n) => (
                <span
                  key={n}
                  className={`w-[22px] h-[22px] rounded-full border-[3px] transition-colors ${pin.length > n ? 'bg-ink border-ink anim-pop' : 'border-ink/30'}`}
                />
              ))}
            </div>
            {step === 'busy' ? (
              <p className="flex items-center justify-center gap-2 text-[17px] font-bold mt-3">
                <span className="w-5 h-5 rounded-full border-[3px] border-ink/25 border-t-ink animate-spin" />
                {tr('खुल रहा है…', 'Opening…')}
              </p>
            ) : (
              <button
                type="button"
                onClick={() => app.showToast(tr('विक्रम सर नया PIN बना देंगे', 'Vikram sir will set a new PIN'), 'info')}
                className="press mx-auto mt-3 block min-h-[48px] px-4 text-[16px] font-bold text-info"
              >
                {tr('PIN भूल गए?', 'Forgot PIN?')}
              </button>
            )}
          </>
        )}
        <p className="mt-6 text-center text-[13px] text-ink-3 font-semibold">
          {tr('डेमो: कोई भी नंबर और PIN चलेगा', 'Demo: any number and PIN works')} •{' '}
          {role === 'owner' ? tr('विक्रम सर के रूप में खुलेगा', 'Opens as Vikram sir') : tr('रमेश के रूप में खुलेगा', 'Opens as Ramesh')}
        </p>
      </div>

      <div className="shrink-0">
        <Keypad
          extra=""
          onDigit={(d) => {
            if (step === 'phone') setPhone((v) => (v + d).slice(0, 10));
            else if (step === 'pin') setPin((v) => (v + d).slice(0, 4));
          }}
          onDelete={() => {
            if (step === 'phone') setPhone((v) => v.slice(0, -1));
            else if (step === 'pin') setPin((v) => v.slice(0, -1));
          }}
        />
        {step === 'phone' ? (
          <div className="px-3 pb-3 bg-paper-2">
            <Btn tone="ink" className="w-full" disabled={phone.length !== 10 || badStart} onClick={() => setStep('pin')} icon={ArrowRight}>
              {tr('आगे', 'Next')}
            </Btn>
          </div>
        ) : null}
      </div>
    </div>
  );
}
