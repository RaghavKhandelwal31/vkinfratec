import { useState } from 'react';
import { Camera, Check, CircleAlert, MessageCircleQuestion, PartyPopper, X } from 'lucide-react';
import { headById, type Entry } from '../../data';
import { useApp } from '../../store';
import { Avatar, BillThumb, Btn, Card, Chip, HeadIcon, IconBtn, inr, TopBar, timeLabel } from '../../ui/kit';
import { siteName } from '../shared';

type Filter = 'all' | 'big' | 'nobill';

export function OwnerCheck() {
  const app = useApp();
  const { tr, queue } = app;
  const [filter, setFilter] = useState<Filter>('all');
  const [leaving, setLeaving] = useState<string[]>([]);
  const [zoom, setZoom] = useState<Entry | null>(null);

  const counts = {
    all: queue.length,
    big: queue.filter((e) => e.big).length,
    nobill: queue.filter((e) => !e.photo && e.kind === 'out').length,
  };
  const shown = queue.filter((e) => (filter === 'big' ? e.big : filter === 'nobill' ? !e.photo && e.kind === 'out' : true));

  const markOk = (id: string) => {
    if (leaving.includes(id)) return;
    setLeaving((l) => [...l, id]);
    window.setTimeout(() => {
      app.checkQueued(id);
      setLeaving((l) => l.filter((x) => x !== id));
    }, 260);
    app.showToast(tr('सही माना ✓', 'Marked OK ✓'));
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 paper">
      <TopBar title={tr('जाँच करें', 'Check entries')} sub={queue.length ? tr(`${queue.length} बाकी`, `${queue.length} left`) : undefined} helpTopic="check" />
      <div className="shrink-0 px-4 pb-2 flex gap-2 overflow-x-auto scroll-area" role="radiogroup" aria-label={tr('छाँटें', 'Filter')}>
        {(
          [
            { id: 'all', label: tr('सब', 'All') },
            { id: 'big', label: tr('बड़े खर्च', 'Big expenses') },
            { id: 'nobill', label: tr('बिना बिल', 'No bill') },
          ] as Array<{ id: Filter; label: string }>
        ).map((f) => {
          const on = filter === f.id;
          return (
            <button
              key={f.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setFilter(f.id)}
              className={`press shrink-0 min-h-[44px] px-4 rounded-full border-2 text-[15px] font-bold whitespace-nowrap ${on ? 'bg-ink border-ink text-white' : 'bg-white border-line text-ink-2'}`}
            >
              {f.label} ({counts[f.id]})
            </button>
          );
        })}
      </div>

      <div className="flex-1 scroll-area px-4 pb-5 pt-1 space-y-3">
        {shown.map((e) => (
          <ReviewCard key={e.id} e={e} leaving={leaving.includes(e.id)} onOk={() => markOk(e.id)} onAsk={() => app.openSheet({ kind: 'ask', entryId: e.id })} onZoom={() => setZoom(e)} />
        ))}
        {shown.length === 0 ? (
          <div className="pt-12 text-center px-6">
            <span className="w-20 h-20 rounded-[28px] bg-in-soft text-in inline-flex items-center justify-center anim-pop">
              <PartyPopper className="w-11 h-11" />
            </span>
            <p className="font-display text-[24px] font-extrabold mt-4">{queue.length ? tr('इसमें कुछ नहीं', 'Nothing here') : tr('सब जाँच हो गई!', 'All checked!')}</p>
            <p className="text-[16px] text-ink-3 font-semibold mt-1">
              {queue.length ? tr('दूसरा बटन चुनें', 'Pick another filter') : tr('नई एंट्री आते ही यहाँ दिखेगी', 'New entries will show up here')}
            </p>
          </div>
        ) : null}
      </div>

      {zoom ? <PhotoViewer e={zoom} onClose={() => setZoom(null)} /> : null}
    </div>
  );
}

function ReviewCard({ e, leaving, onOk, onAsk, onZoom }: { e: Entry; leaving: boolean; onOk: () => void; onAsk: () => void; onZoom: () => void }) {
  const { tr, lang, people } = useApp();
  const head = headById(e.headId);
  const who = people.find((p) => p.id === e.by);
  const whoName = who ? (lang === 'hi' ? who.hi : who.en) : e.by;
  const isIn = e.kind === 'in';
  return (
    <Card className={`overflow-hidden ${leaving ? 'anim-card-out' : ''}`}>
      <div className="flex items-center gap-2 px-4 pt-3">
        <Avatar name={whoName} id={e.by} size={30} />
        <p className="flex-1 min-w-0 text-[15px] font-bold truncate">
          {whoName}
          <span className="text-ink-3 font-semibold">
            {' '}
            • {timeLabel(e.at, lang)} • {siteName(e.siteId, lang)}
          </span>
        </p>
      </div>
      <div className="flex items-start gap-3 px-4 pt-3 pb-3">
        <HeadIcon head={isIn ? { ...head, color: '#0E7A4B' } : head} size={50} />
        <div className="flex-1 min-w-0">
          <p className="text-[18px] font-bold leading-snug">{isIn ? (e.payer ?? tr('पैसा आया', 'Money in')) : lang === 'hi' ? head.hi : head.en}</p>
          <p className={`num text-[30px] font-extrabold leading-tight ${isIn ? 'text-in' : 'text-out'}`}>
            {isIn ? '+' : '−'}
            {inr(e.paise)}
          </p>
          <p className="text-[14px] text-ink-3 font-semibold">
            {e.mode === 'cash' ? tr('नकद', 'Cash') : e.mode === 'upi' ? 'UPI' : tr('बैंक', 'Bank')}
            {e.note ? ` • ${e.note}` : ''}
          </p>
          {e.big ? (
            <span className="inline-block mt-1.5">
              <Chip tone="amber" icon={CircleAlert}>
                {tr('बड़ा खर्च', 'Big expense')}
              </Chip>
            </span>
          ) : null}
        </div>
        {e.photo ? (
          <button type="button" onClick={onZoom} aria-label={tr('बिल बड़ा करके देखें', 'Zoom bill')} className="press shrink-0">
            <BillThumb size={58} />
          </button>
        ) : (
          <span className="shrink-0 w-[58px] h-[72px] rounded-lg border-2 border-dashed border-ink/25 flex flex-col items-center justify-center gap-0.5 text-ink-3 text-center">
            <Camera className="w-5 h-5" />
            <span className="text-[11px] font-bold leading-tight">{tr('बिल नहीं', 'No bill')}</span>
          </span>
        )}
      </div>
      {e.review === 'replied' ? (
        <div className="mx-4 mb-3 rounded-2xl bg-info-soft px-3.5 py-2.5">
          <p className="text-[13px] font-bold text-info">
            {tr('आपका सवाल:', 'Your question:')} {e.question}
          </p>
          <p className="text-[16px] font-semibold text-ink mt-0.5">
            {tr('जवाब:', 'Reply:')} {e.reply}
          </p>
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-2 px-4 pb-4">
        <Btn tone="white" size="md" icon={MessageCircleQuestion} onClick={onAsk} className="px-3! text-[16px]! whitespace-nowrap">
          {tr('सवाल पूछें', 'Ask')}
        </Btn>
        <Btn tone="in" size="md" icon={Check} onClick={onOk}>
          {tr('सही है', 'OK')}
        </Btn>
      </div>
    </Card>
  );
}

function PhotoViewer({ e, onClose }: { e: Entry; onClose: () => void }) {
  const { tr, lang } = useApp();
  const head = headById(e.headId);
  return (
    <div className="absolute inset-0 z-40 bg-black/90 flex flex-col anim-fade" role="dialog" aria-modal="true" aria-label={tr('बिल की फोटो', 'Bill photo')}>
      <div className="flex items-center justify-between px-3 h-16 text-white">
        <p className="pl-2 text-[17px] font-bold">
          {lang === 'hi' ? head.hi : head.en} • {inr(e.paise)}
        </p>
        <IconBtn label={tr('बंद करें', 'Close')} onClick={onClose}>
          <X className="w-8 h-8" />
        </IconBtn>
      </div>
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="anim-pop">
          <BillThumb size={240} />
        </div>
      </div>
      <p className="text-center text-white/70 text-[14px] font-semibold pb-6">{tr('दो उंगलियों से बड़ा करें', 'Pinch with two fingers to zoom')}</p>
    </div>
  );
}
