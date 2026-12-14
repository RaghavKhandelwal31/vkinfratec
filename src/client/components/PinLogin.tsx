import { useState, type FormEvent } from 'react';
import { Delete, HardHat, Languages, Lock, Phone } from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import { apiJson, type ApiUser } from '../lib/api';

interface PinLoginProps {
  lang: Lang;
  t: Dict;
  onToggleLang: () => void;
  onSuccess: (user: ApiUser) => void;
}

const KEYPAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const;

export function PinLogin({ lang, t, onToggleLang, onSuccess }: PinLoginProps) {
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleDigit = (digit: string) => {
    setError('');
    setPin((prev) => (prev.length < 4 ? prev + digit : prev));
  };

  const handleBackspace = () => {
    setError('');
    setPin((prev) => prev.slice(0, -1));
  };

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (submitting) return;
    if (phone.replace(/\D/g, '').length < 10) {
      setError(lang === 'hi' ? '10 अंकों का मोबाइल नंबर डालें' : 'Enter 10-digit mobile number');
      return;
    }
    if (pin.length !== 4) {
      setError(lang === 'hi' ? '4 अंकों का पिन डालें' : 'Enter 4-digit PIN');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const res = await apiJson<{ user: ApiUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ phone, pin }),
      });
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
      setPin('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center px-4 py-6 bg-[#F7F5F0]">
      <div className="w-full max-w-md bg-white border-2 border-[#E2DFD7] rounded-2xl shadow-sm overflow-hidden">
        <div className="bg-[#1E293B] text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center">
              <HardHat className="w-6 h-6" strokeWidth={2.4} />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight leading-tight">{t.appTitle}</h1>
              <p className="text-xs text-slate-300">{t.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleLang}
            className="min-h-11 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-sm font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
            aria-label="Switch language"
          >
            <Languages className="w-4 h-4 text-amber-400" />
            <span>{lang === 'en' ? 'हिंदी' : 'EN'}</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-5">
          <div>
            <label htmlFor="login-phone" className="block text-sm font-semibold text-slate-800 mb-1.5">
              {t.phoneLabel}
            </label>
            <div className="relative">
              <Phone className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="login-phone"
                type="tel"
                inputMode="numeric"
                autoComplete="tel"
                maxLength={10}
                value={phone}
                onChange={(e) => {
                  setError('');
                  setPhone(e.target.value.replace(/\D/g, '').slice(0, 10));
                }}
                placeholder={t.phonePlaceholder}
                className="w-full min-h-13 pl-11 pr-4 text-lg font-mono-num tracking-wider bg-[#F7F5F0] border-2 border-[#E2DFD7] rounded-xl focus:outline-none focus:border-amber-600"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-semibold text-slate-800 flex items-center gap-1.5">
                <Lock className="w-4 h-4 text-slate-500" />
                {t.pinLabel}
              </span>
              <input
                aria-label={t.pinLabel}
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={pin}
                onChange={(e) => {
                  setError('');
                  setPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                }}
                className="sr-only"
              />
            </div>

            {/* 4-dot PIN display */}
            <div className="grid grid-cols-4 gap-3 mb-4" aria-hidden="true">
              {[0, 1, 2, 3].map((idx) => {
                const filled = idx < pin.length;
                return (
                  <div
                    key={idx}
                    className={`h-14 rounded-xl border-2 flex items-center justify-center transition-colors ${
                      filled
                        ? 'border-[#1E293B] bg-slate-100'
                        : 'border-[#E2DFD7] bg-[#F7F5F0]'
                    }`}
                  >
                    <span
                      className={`w-3.5 h-3.5 rounded-full transition-transform ${
                        filled ? 'bg-[#1E293B] scale-100' : 'bg-transparent scale-0'
                      }`}
                    />
                  </div>
                );
              })}
            </div>

            {/* Touch-friendly 48px+ keypad */}
            <div className="grid grid-cols-3 gap-2.5">
              {KEYPAD_KEYS.map((key, idx) => {
                if (key === '') {
                  return <div key={`empty-${idx}`} />;
                }
                if (key === 'del') {
                  return (
                    <button
                      key="del"
                      type="button"
                      onClick={handleBackspace}
                      aria-label="Backspace PIN"
                      className="min-h-14 rounded-xl bg-slate-100 hover:bg-slate-200 active:bg-slate-300 border border-[#E2DFD7] flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <Delete className="w-6 h-6 text-slate-700" />
                    </button>
                  );
                }
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleDigit(key)}
                    className="min-h-14 rounded-xl bg-[#F7F5F0] hover:bg-slate-200 active:bg-slate-300 border-2 border-[#E2DFD7] text-2xl font-bold font-mono-num text-slate-900 cursor-pointer transition-colors"
                  >
                    {key}
                  </button>
                );
              })}
            </div>
          </div>

          {error ? (
            <div
              role="alert"
              className="p-3 rounded-xl bg-red-50 border border-red-300 text-red-800 text-sm font-medium"
            >
              {error}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-14 rounded-xl bg-[#1E293B] hover:bg-slate-800 disabled:opacity-60 text-white text-lg font-bold cursor-pointer transition-colors"
          >
            {submitting ? t.signingIn : t.signIn}
          </button>
        </form>
      </div>
    </div>
  );
}
