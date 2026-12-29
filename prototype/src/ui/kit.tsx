import { useEffect, useId, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import {
  ChevronLeft,
  CircleHelp,
  CloudUpload,
  Delete,
  Volume2,
  WifiOff,
  X,
  type LucideIcon,
} from 'lucide-react';
import { amountToWords, formatINR } from '@shared/money';
import type { Head, Lang } from '../data';
import { useApp, vibrate } from '../store';

export const inr = (paise: number) => formatINR(paise);

export function words(paise: number, lang: Lang): string {
  return amountToWords(paise, lang);
}

/** Everyday time words: सुबह / दोपहर / शाम / रात */
export function timeLabel(minutes: number, lang: Lang): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  const h12 = ((h + 11) % 12) + 1;
  const mm = String(m).padStart(2, '0');
  if (lang === 'hi') {
    const part = h < 4 ? 'रात' : h < 12 ? 'सुबह' : h < 16 ? 'दोपहर' : h < 19 ? 'शाम' : 'रात';
    return `${part} ${h12}:${mm}`;
  }
  return `${h12}:${mm} ${h < 12 ? 'am' : 'pm'}`;
}

/** Indian digit grouping for a rupee string being typed, e.g. "125000" -> "1,25,000" */
export function groupRupees(digits: string): string {
  if (!digits) return '0';
  return Number(digits).toLocaleString('en-IN');
}

type Tone = 'ink' | 'in' | 'out' | 'amber' | 'soft' | 'white' | 'ghost' | 'danger';

const TONES: Record<Tone, string> = {
  ink: 'bg-ink text-white shadow-[0_3px_0_#0b111c]',
  in: 'bg-in text-white shadow-[0_3px_0_#07432a]',
  out: 'bg-out text-white shadow-[0_3px_0_#7a1f18]',
  amber: 'bg-amber text-ink shadow-[0_3px_0_#b47d00]',
  soft: 'bg-paper-2 text-ink',
  white: 'bg-white text-ink border-2 border-line',
  ghost: 'bg-transparent text-ink',
  danger: 'bg-white text-out border-2 border-out/30',
};

export function Btn({
  tone = 'ink',
  size = 'lg',
  icon: Icon,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; size?: 'lg' | 'md' | 'sm'; icon?: LucideIcon }) {
  const sizing =
    size === 'lg'
      ? 'min-h-[60px] px-5 text-[19px] rounded-2xl'
      : size === 'md'
        ? 'min-h-[52px] px-4 text-[17px] rounded-2xl'
        : 'min-h-[44px] px-3.5 text-[15px] rounded-xl';
  return (
    <button
      type="button"
      className={`press inline-flex items-center justify-center gap-2 font-bold font-display disabled:opacity-40 disabled:shadow-none ${TONES[tone]} ${sizing} ${className}`}
      {...rest}
    >
      {Icon ? <Icon className={size === 'sm' ? 'w-5 h-5' : 'w-6 h-6'} strokeWidth={2.4} aria-hidden /> : null}
      {children}
    </button>
  );
}

export function IconBtn({
  label,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`press relative w-12 h-12 rounded-full flex items-center justify-center shrink-0 ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function TopBar({
  title,
  sub,
  onBack,
  right,
  ink = false,
  helpTopic,
}: {
  title: string;
  sub?: string;
  onBack?: () => void;
  right?: ReactNode;
  ink?: boolean;
  helpTopic?: import('../store').HelpTopic;
}) {
  const { tr, openSheet } = useApp();
  return (
    <header className={`shrink-0 h-16 pl-1.5 pr-2 flex items-center gap-1 ${ink ? 'bg-ink text-white' : 'paper text-ink'}`}>
      {onBack ? (
        <IconBtn label={tr('वापस', 'Back')} onClick={onBack}>
          <ChevronLeft className="w-8 h-8" strokeWidth={2.4} />
        </IconBtn>
      ) : (
        <span className="w-3" />
      )}
      <div className="flex-1 min-w-0">
        <h1 className="font-display text-[23px] font-bold leading-[1.15] truncate">{title}</h1>
        {sub ? <p className={`text-[13px] leading-tight truncate ${ink ? 'text-white/70' : 'text-ink-3'}`}>{sub}</p> : null}
      </div>
      {right}
      {helpTopic ? (
        <IconBtn label={tr('मदद', 'Help')} onClick={() => openSheet({ kind: 'help', topic: helpTopic })}>
          <CircleHelp className={`w-7 h-7 ${ink ? 'text-white/85' : 'text-ink-2'}`} />
        </IconBtn>
      ) : null}
    </header>
  );
}

export interface NavItem {
  id: string;
  label: string;
  Icon: LucideIcon;
  badge?: number;
}

export function BottomNav({ items, active, onSelect }: { items: NavItem[]; active: string; onSelect: (id: string) => void }) {
  return (
    <nav
      className="shrink-0 bg-white border-t border-line grid"
      style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
    >
      {items.map((it) => {
        const on = it.id === active;
        return (
          <button
            key={it.id}
            type="button"
            onClick={() => onSelect(it.id)}
            aria-current={on ? 'page' : undefined}
            className="press relative flex flex-col items-center justify-center gap-1 h-[70px]"
          >
            <span
              className={`flex items-center justify-center w-[60px] h-8 rounded-full transition-colors ${
                on ? 'bg-amber text-ink' : 'text-ink-3'
              }`}
            >
              <it.Icon className="w-[25px] h-[25px]" strokeWidth={on ? 2.5 : 2} aria-hidden />
            </span>
            <span className={`text-[13px] leading-none ${on ? 'font-bold text-ink' : 'font-semibold text-ink-3'}`}>
              {it.label}
            </span>
            {it.badge ? (
              <span className="absolute top-1.5 left-[calc(50%+10px)] min-w-[20px] h-5 px-1 rounded-full bg-out text-white text-[11px] font-bold flex items-center justify-center ring-2 ring-white">
                {it.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </nav>
  );
}

export function HeadIcon({ head, size = 48 }: { head: Head; size?: number }) {
  return (
    <span
      className="inline-flex items-center justify-center rounded-2xl shrink-0"
      style={{ width: size, height: size, background: `${head.color}1c`, color: head.color }}
      aria-hidden
    >
      <head.icon style={{ width: size * 0.54, height: size * 0.54 }} strokeWidth={2.2} />
    </span>
  );
}

const AVATAR_COLORS = ['#1C64C8', '#0E7A4B', '#B45309', '#6D44D6', '#C8362B', '#0E7490'];

export function Avatar({ name, id, size = 44 }: { name: string; id: string; size?: number }) {
  const color = AVATAR_COLORS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_COLORS.length]!;
  return (
    <span
      className="inline-flex items-center justify-center rounded-full shrink-0 font-display font-bold text-white"
      style={{ width: size, height: size, background: color, fontSize: size * 0.42 }}
      aria-hidden
    >
      {Array.from(name)[0]}
    </span>
  );
}

export function Chip({
  tone = 'soft',
  icon: Icon,
  children,
}: {
  tone?: 'soft' | 'in' | 'out' | 'amber' | 'info' | 'ink';
  icon?: LucideIcon;
  children: ReactNode;
}) {
  const t = {
    soft: 'bg-paper-2 text-ink-2',
    in: 'bg-in-soft text-in-dark',
    out: 'bg-out-soft text-out-dark',
    amber: 'bg-amber-soft text-amber-ink',
    info: 'bg-info-soft text-info',
    ink: 'bg-ink text-white',
  }[tone];
  return (
    <span className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[13px] font-semibold whitespace-nowrap ${t}`}>
      {Icon ? <Icon className="w-4 h-4" strokeWidth={2.4} aria-hidden /> : null}
      {children}
    </span>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-2 px-1 mb-2 mt-5">
      <h2 className="font-display text-[19px] font-bold text-ink leading-none">{children}</h2>
      {right}
    </div>
  );
}

export function Card({ children, className = '', onClick }: { children: ReactNode; className?: string; onClick?: () => void }) {
  const base = `bg-white rounded-[22px] border border-line shadow-[0_2px_0_rgba(27,36,52,0.06)] ${className}`;
  return onClick ? (
    <button type="button" onClick={onClick} className={`press text-left w-full ${base}`}>
      {children}
    </button>
  ) : (
    <div className={base}>{children}</div>
  );
}

export function Seg<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string; Icon?: LucideIcon }>;
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0,1fr))` }} role="radiogroup">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => {
              vibrate(8);
              onChange(o.value);
            }}
            className={`press min-h-[52px] rounded-2xl border-2 flex items-center justify-center gap-2 font-display font-bold text-[17px] ${
              on ? 'bg-ink border-ink text-white' : 'bg-white border-line text-ink-2'
            }`}
          >
            {o.Icon ? <o.Icon className="w-5 h-5" strokeWidth={2.4} aria-hidden /> : null}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => {
        vibrate(10);
        onChange(!checked);
      }}
      className={`press relative w-[60px] h-[34px] rounded-full shrink-0 transition-colors disabled:opacity-35 ${
        checked ? 'bg-in' : 'bg-ink/25'
      }`}
    >
      <span
        className={`absolute top-[3px] w-7 h-7 rounded-full bg-white shadow transition-[left] ${
          checked ? 'left-[29px]' : 'left-[3px]'
        }`}
      />
    </button>
  );
}

/** Big phone-style number pad (bigger and clearer than the Android keyboard). */
export function Keypad({
  onDigit,
  onDelete,
  extra = '00',
}: {
  onDigit: (d: string) => void;
  onDelete: () => void;
  extra?: string;
}) {
  const { tr } = useApp();
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', extra, '0', 'del'];
  return (
    <div className="grid grid-cols-3 gap-2 px-3 pt-3 pb-2 bg-paper-2">
      {keys.map((k, i) =>
        k === 'del' ? (
          <button
            key="del"
            type="button"
            aria-label={tr('मिटाएं', 'Delete')}
            onClick={() => {
              vibrate(10);
              onDelete();
            }}
            className="press h-[56px] rounded-2xl bg-paper flex items-center justify-center text-ink-2"
          >
            <Delete className="w-7 h-7" strokeWidth={2.2} />
          </button>
        ) : k === '' ? (
          <span key={`e${i}`} />
        ) : (
          <button
            key={k}
            type="button"
            onClick={() => {
              vibrate(8);
              onDigit(k);
            }}
            className="press h-[56px] rounded-2xl bg-white shadow-[0_2px_0_rgba(27,36,52,0.12)] num text-[28px] font-semibold text-ink"
          >
            {k}
          </button>
        )
      )}
    </div>
  );
}

export function SheetFrame({
  title,
  onClose,
  children,
  footer,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const { tr } = useApp();
  const id = useId();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end">
      <button type="button" aria-label={tr('बंद करें', 'Close')} className="absolute inset-0 bg-ink/55 anim-fade" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className="relative anim-sheet paper rounded-t-[30px] max-h-[92%] flex flex-col shadow-[0_-10px_30px_rgba(0,0,0,0.25)]"
      >
        <div className="pt-2.5 pb-1 flex justify-center">
          <span className="w-11 h-1.5 rounded-full bg-ink/20" />
        </div>
        <div className="pl-5 pr-2 flex items-center justify-between gap-2">
          <h2 id={id} className="font-display text-[22px] font-bold leading-tight">
            {title}
          </h2>
          <IconBtn label={tr('बंद करें', 'Close')} onClick={onClose}>
            <X className="w-7 h-7 text-ink-2" />
          </IconBtn>
        </div>
        <div className="scroll-area px-5 pb-4 pt-1">{children}</div>
        {footer ? <div className="px-5 pb-5 pt-2 border-t border-line bg-paper">{footer}</div> : null}
      </div>
    </div>
  );
}

export function ToastView() {
  const { toast } = useApp();
  if (!toast) return null;
  return (
    <div className="absolute left-3 right-3 bottom-[84px] z-50 flex justify-center pointer-events-none" role="status" aria-live="polite">
      <div
        key={toast.id}
        className={`anim-toast max-w-full px-4 py-3 rounded-2xl text-[16px] font-semibold shadow-lg ${
          toast.tone === 'warn' ? 'bg-amber text-ink' : toast.tone === 'info' ? 'bg-info text-white' : 'bg-ink text-white'
        }`}
      >
        {toast.text}
      </div>
    </div>
  );
}

/** Network state for the header: only shown when it matters (offline or uploading). */
export function NetPill({ onDark = false }: { onDark?: boolean }) {
  const { online, entries, tr } = useApp();
  const waiting = entries.filter((e) => e.sync === 'waiting').length;
  const sending = entries.some((e) => e.sync === 'sending');
  if (!online) {
    return (
      <span className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-amber text-ink text-[13px] font-bold">
        <WifiOff className="w-4 h-4" strokeWidth={2.6} aria-hidden />
        {tr('नेटवर्क नहीं', 'Offline')}
        {waiting ? ` • ${waiting}` : ''}
      </span>
    );
  }
  if (sending) {
    return (
      <span className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[13px] font-bold ${onDark ? 'bg-white/15 text-white' : 'bg-info-soft text-info'}`}>
        <CloudUpload className="w-4 h-4 anim-bob" strokeWidth={2.6} aria-hidden />
        {tr('भेज रहे हैं…', 'Uploading…')}
      </span>
    );
  }
  return null;
}

/** Receipt slip ("पर्ची") used for every confirmation: the app's visual signature. */
export function ReceiptSlip({
  tone,
  label,
  paise,
  lang,
  rows,
  stamp,
}: {
  tone: 'in' | 'out' | 'ink';
  label: string;
  paise: number;
  lang: Lang;
  rows: Array<{ k: string; v: ReactNode; Icon?: LucideIcon; onEdit?: () => void }>;
  stamp?: string;
}) {
  const { tr } = useApp();
  const color = tone === 'in' ? 'text-in' : tone === 'out' ? 'text-out' : 'text-ink';
  const band = tone === 'in' ? 'bg-in' : tone === 'out' ? 'bg-out' : 'bg-ink';
  return (
    <div className="receipt-shadow anim-print">
      <div className="relative bg-white rounded-t-[22px] overflow-hidden">
        <div className={`${band} h-2`} />
        <div className="px-5 pt-4 pb-3 text-center">
          <div className="text-[15px] font-bold text-ink-3">{label}</div>
          <div className={`num text-[46px] font-extrabold leading-tight ${color}`}>{inr(paise)}</div>
          <div className="cheque-line text-[15px] font-semibold text-ink-2 mt-1 mx-2">{words(paise, lang)}</div>
        </div>
        <dl className="px-5 pb-4 divide-y divide-dashed divide-line">
          {rows.map((r) => (
            <div key={r.k} className="flex items-center gap-3 py-2.5 min-h-[52px]">
              {r.Icon ? <r.Icon className="w-5 h-5 text-ink-3 shrink-0" aria-hidden /> : null}
              <dt className="text-[15px] text-ink-3 w-[34%] shrink-0">{r.k}</dt>
              <dd className="flex-1 min-w-0 text-[16px] font-semibold text-ink break-words">{r.v}</dd>
              {r.onEdit ? (
                <button type="button" onClick={r.onEdit} className="press text-[14px] font-bold text-info px-2 min-h-[44px]">
                  {tr('बदलें', 'Change')}
                </button>
              ) : null}
            </div>
          ))}
        </dl>
        {stamp ? (
          <div className="absolute right-4 top-16 rotate-[-14deg] border-[3px] border-in text-in rounded-lg px-2 py-0.5 font-display font-extrabold text-[20px] opacity-90 anim-pop">
            {stamp}
          </div>
        ) : null}
      </div>
      <div className="zigzag" />
    </div>
  );
}

/** Success mark: drawn check inside a ring, with a short vibration. */
export function SuccessMark({ tone = 'in' }: { tone?: 'in' | 'amber' }) {
  useEffect(() => {
    vibrate([30, 50, 30]);
  }, []);
  const bg = tone === 'in' ? 'bg-in' : 'bg-amber';
  return (
    <div className="relative w-[128px] h-[128px] mx-auto">
      <span className={`absolute inset-0 rounded-full ${bg} anim-ring`} />
      <span className={`absolute inset-0 rounded-full ${bg} anim-pop flex items-center justify-center shadow-xl`}>
        <svg viewBox="0 0 52 52" className="w-[70px] h-[70px]" aria-hidden>
          <path className="check-path" fill="none" stroke={tone === 'in' ? '#fff' : '#1b2434'} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" d="M14 27 l8 8 l17 -18" />
        </svg>
      </span>
    </div>
  );
}

/** Mock bill photo used when the prototype "takes" a photo. */
export function BillThumb({ size = 64 }: { size?: number }) {
  return (
    <svg width={size} height={size * 1.25} viewBox="0 0 64 80" aria-hidden className="rounded-lg shadow-md bg-white shrink-0">
      <rect x="0" y="0" width="64" height="80" rx="6" fill="#fffdf6" />
      <rect x="8" y="9" width="30" height="5" rx="2" fill="#1b2434" opacity="0.75" />
      <rect x="8" y="20" width="48" height="3" rx="1.5" fill="#6b7484" opacity="0.5" />
      <rect x="8" y="27" width="40" height="3" rx="1.5" fill="#6b7484" opacity="0.5" />
      <rect x="8" y="34" width="44" height="3" rx="1.5" fill="#6b7484" opacity="0.5" />
      <rect x="8" y="48" width="48" height="1.5" fill="#c8362b" opacity="0.5" />
      <rect x="30" y="55" width="26" height="6" rx="2" fill="#c8362b" opacity="0.8" />
      <circle cx="18" cy="66" r="7" fill="none" stroke="#1f5fbf" strokeWidth="2" opacity="0.6" />
    </svg>
  );
}

/** Read text aloud with the phone's own voice (Android Chrome has a Hindi voice). Returns false if not available. */
export function speak(text: string, lang: Lang): boolean {
  if (!('speechSynthesis' in window)) return false;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang === 'hi' ? 'hi-IN' : 'en-IN';
  u.rate = 0.9;
  window.speechSynthesis.speak(u);
  return true;
}

/** "सुनें" button: for people who prefer listening to reading. */
export function SpeakBtn({ text, className = '' }: { text: string; className?: string }) {
  const { tr, lang, showToast } = useApp();
  return (
    <button
      type="button"
      onClick={() => {
        if (!speak(text, lang)) showToast(tr('इस फोन में आवाज़ नहीं है', 'This phone has no voice'), 'warn');
      }}
      className={`press inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-full bg-info-soft text-info text-[15px] font-bold ${className}`}
    >
      <Volume2 className="w-5 h-5" strokeWidth={2.4} aria-hidden />
      {tr('सुनें', 'Listen')}
    </button>
  );
}

export function useTicker(ms: number): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setN((v) => v + 1), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return n;
}
