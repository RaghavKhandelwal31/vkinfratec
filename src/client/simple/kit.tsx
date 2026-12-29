import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import {
  Camera,
  ChevronLeft,
  CircleAlert,
  CircleHelp,
  CloudUpload,
  Delete,
  Info,
  TriangleAlert,
  WifiOff,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { Lang } from '@shared/i18n';
import { amountToWords, formatINR } from '@shared/money';
import { compressReceiptImage } from '../lib/imageCompress';
import { useSimple, vibrate, type HelpTopic } from './context';

export const inr = (paise: number) => formatINR(paise);
export const words = (paise: number, lang: Lang) => amountToWords(paise, lang);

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
  busy = false,
  children,
  className = '',
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; size?: 'lg' | 'md' | 'sm'; icon?: LucideIcon; busy?: boolean }) {
  const sizing =
    size === 'lg'
      ? 'min-h-[60px] px-5 text-[19px] rounded-2xl'
      : size === 'md'
        ? 'min-h-[52px] px-4 text-[17px] rounded-2xl'
        : 'min-h-[44px] px-3.5 text-[15px] rounded-xl';
  return (
    <button
      type="button"
      disabled={disabled || busy}
      className={`press inline-flex items-center justify-center gap-2 font-head font-bold disabled:opacity-40 disabled:shadow-none ${TONES[tone]} ${sizing} ${className}`}
      {...rest}
    >
      {busy ? (
        <span className="w-5 h-5 rounded-full border-[3px] border-current/30 border-t-current animate-spin" aria-hidden />
      ) : Icon ? (
        <Icon className={size === 'sm' ? 'w-5 h-5' : 'w-6 h-6'} strokeWidth={2.4} aria-hidden />
      ) : null}
      {children}
    </button>
  );
}

export function IconBtn({ label, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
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
  helpTopic,
}: {
  title: string;
  sub?: string;
  onBack?: () => void;
  right?: ReactNode;
  helpTopic?: HelpTopic;
}) {
  const { tr, openSheet } = useSimple();
  return (
    <header className="shrink-0 min-h-16 pl-1.5 pr-2 py-1 flex items-center gap-1 paper text-ink">
      {onBack ? (
        <IconBtn label={tr('वापस', 'Back')} onClick={onBack}>
          <ChevronLeft className="w-8 h-8" strokeWidth={2.4} />
        </IconBtn>
      ) : (
        <span className="w-3" />
      )}
      <div className="flex-1 min-w-0">
        <h1 className="font-head text-[23px] font-bold leading-[1.15] truncate">{title}</h1>
        {sub ? <p className="text-[13px] leading-tight truncate text-ink-3">{sub}</p> : null}
      </div>
      {right}
      {helpTopic ? (
        <IconBtn label={tr('मदद', 'Help')} onClick={() => openSheet({ kind: 'help', topic: helpTopic })}>
          <CircleHelp className="w-7 h-7 text-ink-2" />
        </IconBtn>
      ) : null}
    </header>
  );
}

/** Thin progress bar for step-by-step screens */
export function StepBar({ count, index, tone }: { count: number; index: number; tone: 'in' | 'out' | 'amber' | 'ink' }) {
  const on = { in: 'bg-in', out: 'bg-out', amber: 'bg-amber', ink: 'bg-ink' }[tone];
  return (
    <div className="flex gap-1.5 px-4 pb-2 shrink-0" aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className={`h-1.5 flex-1 rounded-full ${i <= index ? on : 'bg-ink/10'}`} />
      ))}
    </div>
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
    <nav className="shrink-0 bg-white border-t border-line grid pb-[env(safe-area-inset-bottom)]" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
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
            <span className={`flex items-center justify-center w-[60px] h-8 rounded-full transition-colors ${on ? 'bg-amber text-ink' : 'text-ink-3'}`}>
              <it.Icon className="w-[25px] h-[25px]" strokeWidth={on ? 2.5 : 2} aria-hidden />
            </span>
            <span className={`text-[13px] leading-none ${on ? 'font-bold text-ink' : 'font-semibold text-ink-3'}`}>{it.label}</span>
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

export function IconTile({ Icon, color, size = 48 }: { Icon: LucideIcon; color: string; size?: number }) {
  return (
    <span
      className="inline-flex items-center justify-center rounded-2xl shrink-0"
      style={{ width: size, height: size, background: `${color}1c`, color }}
      aria-hidden
    >
      <Icon style={{ width: size * 0.54, height: size * 0.54 }} strokeWidth={2.2} />
    </span>
  );
}

const AVATAR_COLORS = ['#1C64C8', '#0E7A4B', '#B45309', '#6D44D6', '#C8362B', '#0E7490'];

export function Avatar({ name, id, size = 44 }: { name: string; id: string; size?: number }) {
  const color = AVATAR_COLORS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_COLORS.length]!;
  return (
    <span
      className="inline-flex items-center justify-center rounded-full shrink-0 font-head font-bold text-white"
      style={{ width: size, height: size, background: color, fontSize: size * 0.42 }}
      aria-hidden
    >
      {Array.from(name.trim() || '?')[0]}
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
    <span className={`inline-flex items-center gap-1 min-h-7 px-2.5 rounded-full text-[13px] font-semibold ${t}`}>
      {Icon ? <Icon className="w-4 h-4 shrink-0" strokeWidth={2.4} aria-hidden /> : null}
      {children}
    </span>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-2 px-1 mb-2 mt-5">
      <h2 className="font-head text-[19px] font-bold text-ink leading-none">{children}</h2>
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
            className={`press min-h-[52px] px-2 rounded-2xl border-2 flex items-center justify-center gap-2 font-head font-bold text-[17px] leading-tight text-center ${
              on ? 'bg-ink border-ink text-white' : 'bg-white border-line text-ink-2'
            }`}
          >
            {o.Icon ? <o.Icon className="w-5 h-5 shrink-0" strokeWidth={2.4} aria-hidden /> : null}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Big phone-style number pad. `extra` is the bottom-left key: '00' for rupees, '.' for meters and litres. */
export function Keypad({ onDigit, onDelete, extra = '00' }: { onDigit: (d: string) => void; onDelete: () => void; extra?: '00' | '.' | '' }) {
  const { tr, lang } = useSimple();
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
            aria-label={k === '.' ? tr('दशमलव', 'Decimal point') : undefined}
            onClick={() => {
              vibrate(8);
              onDigit(k);
            }}
            className="press h-[56px] rounded-2xl bg-white shadow-[0_2px_0_rgba(27,36,52,0.12)] num text-[28px] font-semibold text-ink"
          >
            {k === '.' ? (
              <span className="inline-flex items-baseline justify-center gap-1" aria-hidden>
                {lang === 'hi' ? <span className="text-[17px] font-bold">दशमलव</span> : null}
                <span className="text-[34px] font-extrabold leading-none">.</span>
              </span>
            ) : (
              k
            )}
          </button>
        )
      )}
    </div>
  );
}

/** Applies one keypad press to a typed number string. `decimals` = how many digits after "." are allowed. */
export function typeNumber(current: string, key: string, opts: { decimals: number; maxLength: number }): string {
  if (key === '.') {
    if (opts.decimals === 0 || current.includes('.')) return current;
    return (current === '' ? '0' : current) + '.';
  }
  if (key === '00' && (current === '' || current === '0')) return current;
  const [whole = '', frac] = (current + key).split('.');
  const cleanWhole = whole.replace(/^0+(?=\d)/, '');
  if (frac !== undefined && frac.length > opts.decimals) return current;
  if (cleanWhole.length > opts.maxLength) return current;
  return frac !== undefined ? `${cleanWhole}.${frac}` : cleanWhole;
}

/** Number typed on the keypad as a value scaled to whole units (e.g. tenths or millilitres). */
export function scaled(typed: string, scale: number): number | null {
  if (!typed || typed === '.') return null;
  const n = Number(typed);
  return Number.isFinite(n) ? Math.round(n * scale) : null;
}

/** 4521.5 -> "4,521.5" in Indian grouping */
export function fmtDecimal(value: number, decimals = 1): string {
  return value.toLocaleString('en-IN', { maximumFractionDigits: decimals });
}

export function SheetFrame({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const { tr } = useSimple();
  const id = useId();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end">
      <button type="button" aria-label={tr('बंद करें', 'Close')} className="absolute inset-0 bg-ink/55 anim-fade" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-labelledby={id} className="relative anim-sheet paper rounded-t-[30px] max-h-[92%] flex flex-col shadow-[0_-10px_30px_rgba(0,0,0,0.25)]">
        <div className="pt-2.5 pb-1 flex justify-center">
          <span className="w-11 h-1.5 rounded-full bg-ink/20" />
        </div>
        <div className="pl-5 pr-2 flex items-center justify-between gap-2">
          <h2 id={id} className="font-head text-[22px] font-bold leading-tight">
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
  const { toast } = useSimple();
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

/** Network state for headers: shown only when it matters (offline, server down, or sending). */
export function NetPill({ onDark = false }: { onDark?: boolean }) {
  const { session, tr } = useSimple();
  const pending = session.outbox.filter((e) => e.status === 'pending').length;
  if (!session.online || !session.serverReachable) {
    return (
      <span className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-amber text-ink text-[13px] font-bold">
        <WifiOff className="w-4 h-4" strokeWidth={2.6} aria-hidden />
        {session.online ? tr('सर्वर नहीं मिल रहा', 'Server not reachable') : tr('नेटवर्क नहीं', 'Offline')}
        {pending ? ` • ${pending}` : ''}
      </span>
    );
  }
  if (session.syncing) {
    return (
      <span className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[13px] font-bold ${onDark ? 'bg-white/15 text-white' : 'bg-info-soft text-info'}`}>
        <CloudUpload className="w-4 h-4 anim-bob" strokeWidth={2.6} aria-hidden />
        {tr('भेज रहे हैं…', 'Uploading…')}
      </span>
    );
  }
  return null;
}

/** Receipt slip ("पर्ची") used for every confirmation: the design's signature element. */
export function ReceiptSlip({
  tone,
  label,
  big,
  bigSub,
  rows,
}: {
  tone: 'in' | 'out' | 'ink' | 'amber';
  label: string;
  big: ReactNode;
  bigSub?: ReactNode;
  rows: Array<{ k: string; v: ReactNode; Icon?: LucideIcon; onEdit?: () => void }>;
}) {
  const { tr } = useSimple();
  const color = tone === 'in' ? 'text-in' : tone === 'out' ? 'text-out' : tone === 'amber' ? 'text-amber-ink' : 'text-ink';
  const band = tone === 'in' ? 'bg-in' : tone === 'out' ? 'bg-out' : tone === 'amber' ? 'bg-amber' : 'bg-ink';
  return (
    <div className="receipt-shadow anim-print">
      <div className="relative bg-white rounded-t-[22px] overflow-hidden">
        <div className={`${band} h-2`} />
        <div className="px-5 pt-4 pb-3 text-center">
          <div className="text-[15px] font-bold text-ink-3">{label}</div>
          <div className={`num text-[42px] font-extrabold leading-tight ${color}`}>{big}</div>
          {bigSub ? <div className="cheque-line text-[15px] font-semibold text-ink-2 mt-1 mx-2">{bigSub}</div> : null}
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
    <div className="relative w-[120px] h-[120px] mx-auto">
      <span className={`absolute inset-0 rounded-full ${bg} anim-ring`} />
      <span className={`absolute inset-0 rounded-full ${bg} anim-pop flex items-center justify-center shadow-xl`}>
        <svg viewBox="0 0 52 52" className="w-[66px] h-[66px]" aria-hidden>
          <path className="check-path" fill="none" stroke={tone === 'in' ? '#fff' : '#1b2434'} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" d="M14 27 l8 8 l17 -18" />
        </svg>
      </span>
    </div>
  );
}

export function Note({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'error'; children: ReactNode }) {
  const t = { info: 'bg-info-soft text-info', warn: 'bg-amber-soft text-amber-ink', error: 'bg-out-soft text-out-dark' }[tone];
  const Icon = tone === 'info' ? Info : tone === 'warn' ? TriangleAlert : CircleAlert;
  return (
    <div role={tone === 'error' ? 'alert' : undefined} className={`flex items-start gap-2.5 rounded-2xl px-3.5 py-3 text-[15px] font-semibold leading-snug ${t}`}>
      <Icon className="w-5 h-5 shrink-0 mt-0.5" aria-hidden />
      <span>{children}</span>
    </div>
  );
}

/** Opens the phone camera (or gallery) and returns a compressed JPEG. */
export function PhotoButton({
  label,
  onPhoto,
  tone = 'amber',
  big = false,
}: {
  label: string;
  onPhoto: (photo: { blob: Blob; contentType: string; previewUrl: string }) => void;
  tone?: 'amber' | 'white';
  big?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          let out: { blob: Blob; contentType: string };
          try {
            out = await compressReceiptImage(file);
          } catch {
            out = { blob: file, contentType: file.type || 'image/jpeg' };
          }
          vibrate(30);
          onPhoto({ ...out, previewUrl: URL.createObjectURL(out.blob) });
        }}
      />
      {big ? (
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="press w-[132px] h-[132px] rounded-full bg-amber text-ink flex flex-col items-center justify-center gap-1 shadow-[0_4px_0_#b47d00] anim-pulse mx-auto"
        >
          <Camera className="w-12 h-12" strokeWidth={2.2} />
          <span className="font-head font-bold text-[16px] px-2 text-center leading-tight">{label}</span>
        </button>
      ) : (
        <Btn tone={tone} size="md" icon={Camera} className="w-full" onClick={() => input.current?.click()}>
          {label}
        </Btn>
      )}
    </>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-10 text-ink-3" role="status">
      <span className="w-9 h-9 rounded-full border-4 border-ink/15 border-t-ink animate-spin" aria-hidden />
      {label ? <span className="text-[15px] font-semibold">{label}</span> : null}
    </div>
  );
}

/** "Saving…" contents for a primary button */
export function Busy({ text }: { text: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="w-5 h-5 rounded-full border-[3px] border-white/40 border-t-white animate-spin" aria-hidden />
      {text}
    </span>
  );
}
