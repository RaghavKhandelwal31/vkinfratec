import { useEffect } from 'react';
import { HardHat, LogOut, X, type LucideIcon } from 'lucide-react';
import type { Lang } from '@shared/i18n';

export interface NavDrawerItem {
  id: string;
  label: string;
  Icon: LucideIcon;
  badge?: number;
  accent?: 'amber' | 'indigo';
  section: 'main' | 'cash' | 'work' | 'more' | 'settings';
}

interface NavDrawerProps {
  open: boolean;
  lang: Lang;
  appTitle: string;
  userName: string;
  roleLabel: string;
  activeId: string;
  items: NavDrawerItem[];
  signOutLabel: string;
  onSelect: (id: string) => void;
  onClose: () => void;
  onSignOut: () => void;
}

export function NavDrawer({
  open,
  lang,
  appTitle,
  userName,
  roleLabel,
  activeId,
  items,
  signOutLabel,
  onSelect,
  onClose,
  onSignOut,
}: NavDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const sections: Array<{ key: NavDrawerItem['section']; title: string }> = [
    { key: 'main', title: lang === 'hi' ? 'मुख्य' : 'Main' },
    { key: 'work', title: lang === 'hi' ? 'साइट काम' : 'Site Work' },
    { key: 'cash', title: lang === 'hi' ? 'पैसा और हिसाब' : 'Money & Cash' },
    { key: 'more', title: lang === 'hi' ? 'अधिक' : 'More' },
    { key: 'settings', title: lang === 'hi' ? 'सेटिंग्स' : 'Settings' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex"
      role="dialog"
      aria-modal="true"
      aria-label={lang === 'hi' ? 'मेनू' : 'Navigation menu'}
    >
      <div
        className="fixed inset-0 bg-slate-950/60"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative z-10 w-[290px] max-w-[85vw] h-full bg-[#1E293B] text-white flex flex-col shadow-2xl border-r border-slate-700">
        <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-slate-700">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center shrink-0">
              <HardHat className="w-5 h-5" strokeWidth={2.4} />
            </div>
            <div className="min-w-0">
              <div className="font-display font-bold text-sm leading-tight truncate">{appTitle}</div>
              <div className="text-[11px] text-slate-300 truncate">
                {userName} · {roleLabel}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'hi' ? 'मेनू बंद करें' : 'Close menu'}
            className="min-h-11 min-w-11 rounded-xl bg-slate-800 hover:bg-slate-700 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
          {sections.map((sec) => {
            const group = items.filter((it) => it.section === sec.key);
            if (group.length === 0) return null;
            return (
              <div key={sec.key} className="space-y-1.5">
                <div className="px-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  {sec.title}
                </div>
                {group.map((item) => {
                  const active = item.id === activeId;
                  const isIndigo = item.accent === 'indigo';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelect(item.id);
                        onClose();
                      }}
                      className={`w-full min-h-12 px-3 rounded-xl text-sm font-bold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        active
                          ? isIndigo
                            ? 'bg-indigo-500 text-white'
                            : 'bg-amber-500 text-slate-950'
                          : isIndigo
                            ? 'bg-indigo-900/60 text-indigo-100 hover:bg-indigo-800 border border-indigo-400/40'
                            : 'bg-slate-800/70 text-slate-100 hover:bg-slate-700'
                      }`}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <item.Icon className="w-5 h-5 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.badge && item.badge > 0 ? (
                        <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[11px] font-bold shrink-0">
                          {item.badge}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-700">
          <button
            type="button"
            onClick={() => {
              onClose();
              onSignOut();
            }}
            className="w-full min-h-12 px-3 rounded-xl bg-slate-800 hover:bg-red-900/70 text-slate-200 hover:text-white border border-slate-600 text-sm font-bold flex items-center gap-3 cursor-pointer transition-colors"
          >
            <LogOut className="w-5 h-5 shrink-0" />
            <span>{signOutLabel}</span>
          </button>
        </div>
      </aside>
    </div>
  );
}
