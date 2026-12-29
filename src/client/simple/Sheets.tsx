import { useEffect, useState } from 'react';
import { Camera, Check, CirclePlay, HandCoins, Image as ImageIcon, MessageCircleQuestion, Send, Volume2, Wrench, X } from 'lucide-react';
import type { PaymentMode, TxnType } from '@shared/schemas';
import { apiJson, type TransactionItem } from '../lib/api';
import { dayLabel, errorText, timeLabel, uploadPhoto, useSimple, type HelpTopic, type SimpleSheet } from './context';
import { headLook, IN_COLOR } from './heads';
import { Avatar, Btn, IconTile, inr, Note, PhotoButton, Seg, SheetFrame, words } from './kit';
import { EntryChips, entryTitle, hasReplied, latestQuestion, modeLabel } from './money/shared';

export function SheetHost() {
  const { sheet } = useSimple();
  if (!sheet) return null;
  return <SheetSwitch sheet={sheet} />;
}

function SheetSwitch({ sheet }: { sheet: SimpleSheet }) {
  switch (sheet.kind) {
    case 'handover':
      return <HandoverSheet id={sheet.id} startWithProblem={sheet.problem} />;
    case 'entry':
      return <EntrySheet id={sheet.id} />;
    case 'help':
      return <HelpSheet topic={sheet.topic} />;
    case 'photo':
      return <PhotoSheet url={sheet.url} title={sheet.title} />;
  }
}

function HandoverSheet({ id, startWithProblem }: { id: string; startWithProblem?: boolean }) {
  const app = useSimple();
  const { tr, lang, session } = app;
  const h = session.handovers.find((x) => x.id === id);
  const [problem, setProblem] = useState(Boolean(startWithProblem));
  const [reason, setReason] = useState<string | null>(null);
  const [extra, setExtra] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!h) return null;
  const pending = h.status === 'pending';

  const refresh = () => Promise.all([session.reloadHandovers(), session.reloadLedger(), session.reloadCountStatus()]);

  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      await apiJson(`/api/ledger/handovers/${h.id}/confirm`, { method: 'POST' });
      app.closeSheet();
      app.showToast(tr('पैसा मिल गया — हिसाब में जुड़ गया ✓', 'Got it — added to your account ✓'));
      await refresh();
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setBusy(false);
    }
  };
  const dispute = async () => {
    const text = [reason, extra.trim()].filter(Boolean).join(' — ').slice(0, 300);
    if (text.length < 3) return;
    setBusy(true);
    setError('');
    try {
      await apiJson(`/api/ledger/handovers/${h.id}/dispute`, { method: 'POST', body: JSON.stringify({ reason: text }) });
      app.closeSheet();
      app.showToast(tr('विक्रम सर को बता दिया', 'Vikram sir has been told'), 'warn');
      await refresh();
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SheetFrame title={tr('विक्रम सर से पैसा', 'Money from Vikram sir')} onClose={app.closeSheet}>
      <div className="bg-white rounded-[22px] border border-line p-4 text-center">
        <span className="w-14 h-14 rounded-2xl bg-amber-soft text-amber-ink inline-flex items-center justify-center">
          <HandCoins className="w-8 h-8" />
        </span>
        <p className="num text-[42px] font-extrabold leading-tight mt-1">{inr(h.amountPaise)}</p>
        <p className="cheque-line text-[15px] font-semibold text-ink-2 mx-3">{words(h.amountPaise, lang)}</p>
        <p className="text-[15px] text-ink-3 font-semibold mt-2">
          {dayLabel(h.handoverDate, lang)} • {modeLabel(h.mode, lang)} • {h.siteName}
        </p>
        {h.note ? <p className="text-[16px] font-semibold mt-1">"{h.note}"</p> : null}
      </div>
      {error ? (
        <div className="mt-3">
          <Note tone="error">{error}</Note>
        </div>
      ) : null}
      {!pending ? (
        <div className="mt-4">
          <Note>{h.status === 'confirmed' ? tr('यह पैसा मिल चुका है ✓', 'This money was confirmed ✓') : tr('इस पर बात विक्रम सर तक पहुँच गई है', 'Vikram sir already knows about this')}</Note>
        </div>
      ) : !problem ? (
        <>
          <p className="font-head text-[20px] font-bold text-center mt-4">{tr('क्या आपको पूरे पैसे मिल गए?', 'Did you get the full amount?')}</p>
          <div className="grid gap-2 mt-3">
            <Btn tone="in" icon={Check} busy={busy} disabled={!session.online} onClick={() => void confirm()}>
              {tr('हाँ, पूरे मिल गए', 'Yes, got the full amount')}
            </Btn>
            <Btn tone="white" icon={X} disabled={busy} onClick={() => setProblem(true)}>
              {tr('नहीं / कम मिले', 'No / got less')}
            </Btn>
          </div>
        </>
      ) : (
        <>
          <p className="font-head text-[20px] font-bold mt-4">{tr('क्या हुआ?', 'What happened?')}</p>
          <div className="grid gap-2 mt-2" role="radiogroup">
            {[
              tr('कम पैसे मिले', 'Got less money'),
              tr('बिल्कुल नहीं मिले', 'Did not get any'),
              tr('पहले ही लिख दिया था', 'I already wrote it'),
              tr('कुछ और बात है', 'Something else'),
            ].map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={reason === r}
                onClick={() => setReason(r)}
                className={`press min-h-[56px] rounded-2xl border-2 px-4 text-left text-[17px] font-bold ${reason === r ? 'bg-ink text-white border-ink' : 'bg-white border-line'}`}
              >
                {r}
              </button>
            ))}
          </div>
          <textarea
            aria-label={tr('और कुछ लिखें', 'Add a note')}
            value={extra}
            maxLength={200}
            onChange={(e) => setExtra(e.target.value)}
            rows={2}
            placeholder={tr('जैसे: ₹4,000 ही मिले (ज़रूरी नहीं)', 'e.g. got only ₹4,000 (optional)')}
            className="mt-3 w-full bg-white border-2 border-line focus:border-amber rounded-2xl px-4 py-3 text-[17px] font-semibold outline-none resize-none"
          />
          <Btn tone="out" icon={Send} className="w-full mt-3" busy={busy} disabled={!reason || !session.online} onClick={() => void dispute()}>
            {tr('विक्रम सर को बताएं', 'Tell Vikram sir')}
          </Btn>
        </>
      )}
    </SheetFrame>
  );
}

function EntrySheet({ id }: { id: string }) {
  const app = useSimple();
  const { tr, lang, session } = app;
  const tx = session.ledger?.transactions.find((t) => t.id === id);
  const correction = session.corrections.find((c) => c.transactionId === id && c.status === 'pending');
  const [mode, setMode] = useState<'view' | 'fix'>('view');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!tx) return null;
  const isIn = tx.type === 'received';
  const look = headLook(tx.headId);
  const question = tx.reviewStatus === 'queried' ? latestQuestion(tx) : null;
  const replied = hasReplied(tx);
  const canAddPhoto = !tx.receiptKey && !tx.cancelledAt && tx.reviewStatus !== 'queried';

  const addPhoto = async (photo: { blob: Blob; contentType: string; previewUrl: string }) => {
    setBusy(true);
    setError('');
    try {
      await uploadPhoto(`/api/ledger/transactions/${tx.id}/receipt`, photo.blob, photo.contentType);
      app.showToast(tr('फोटो लग गई ✓', 'Photo added ✓'));
      await session.reloadLedger();
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      URL.revokeObjectURL(photo.previewUrl);
      setBusy(false);
    }
  };

  return (
    <SheetFrame title={isIn ? tr('पैसा आया', 'Money in') : tr('पैसा गया', 'Money out')} onClose={app.closeSheet}>
      <div className="bg-white rounded-[22px] border border-line p-4">
        <div className="flex items-center gap-3">
          <IconTile Icon={look.Icon} color={isIn ? IN_COLOR : look.color} size={52} />
          <div className="flex-1 min-w-0">
            <p className="text-[17px] font-bold leading-snug">{entryTitle(tx, lang)}</p>
            <p className={`num text-[32px] font-extrabold leading-tight ${tx.cancelledAt ? 'text-ink-3 line-through' : isIn ? 'text-in' : 'text-out'}`}>
              {isIn ? '+' : '−'}
              {inr(tx.amountPaise)}
            </p>
            <p className="text-[14px] text-ink-3 font-semibold">
              {dayLabel(tx.txnDate, lang)} • {timeLabel(tx.createdAt, lang)} • {tx.siteName} • {modeLabel(tx.mode, lang)}
            </p>
          </div>
        </div>
        {tx.details ? <p className="text-[16px] font-semibold mt-3 bg-paper rounded-xl px-3 py-2">{tx.details}</p> : null}
        <EntryChips tx={tx} correction={correction} />
        {tx.cancelledAt ? (
          <div className="mt-3">
            <Note tone="error">
              {tr('विक्रम सर ने रद्द की:', 'Cancelled by Vikram sir:')} {tx.cancelReason}
            </Note>
          </div>
        ) : null}
      </div>

      {error ? (
        <div className="mt-3">
          <Note tone="error">{error}</Note>
        </div>
      ) : null}

      {mode === 'fix' ? (
        <FixRequest tx={tx} onDone={() => setMode('view')} />
      ) : (
        <>
          <div className="mt-3 bg-white rounded-[22px] border border-line p-4">
            {tx.receiptKey ? (
              <Btn
                tone="white"
                size="md"
                icon={ImageIcon}
                className="w-full"
                onClick={() => app.openSheet({ kind: 'photo', url: `/api/ledger/transactions/${tx.id}/receipt`, title: tr('बिल की फोटो', 'Bill photo') })}
              >
                {tr('बिल की फोटो देखें', 'See the bill photo')}
              </Btn>
            ) : canAddPhoto ? (
              busy ? (
                <Btn tone="amber" size="md" className="w-full" busy>
                  {tr('फोटो जा रही है…', 'Sending photo…')}
                </Btn>
              ) : session.online ? (
                <PhotoButton label={tr('बिल की फोटो लगाएं', 'Add bill photo')} onPhoto={(p) => void addPhoto(p)} />
              ) : (
                <Note tone="warn">{tr('फोटो लगाने के लिए नेटवर्क चाहिए', 'You need network to add a photo')}</Note>
              )
            ) : (
              <p className="flex items-center gap-2 text-[15px] font-semibold text-ink-3">
                <Camera className="w-5 h-5" aria-hidden />
                {tr('बिल की फोटो नहीं है', 'No bill photo')}
              </p>
            )}
          </div>

          {question ? <QuestionBox tx={tx} question={question} replied={replied} /> : null}

          {!tx.cancelledAt ? (
            correction ? (
              <div className="mt-3">
                <Note>{tr('इसे ठीक करने की बात भेजी है। विक्रम सर मंज़ूर करेंगे, फिर बदल जाएगा।', 'A fix was requested. It changes once Vikram sir approves.')}</Note>
              </div>
            ) : (
              <Btn tone="white" icon={Wrench} className="w-full mt-3" disabled={!session.online} onClick={() => setMode('fix')}>
                {tr('गलती ठीक करवाएं', 'Ask to fix a mistake')}
              </Btn>
            )
          ) : null}
        </>
      )}
    </SheetFrame>
  );
}

function QuestionBox({ tx, question, replied }: { tx: TransactionItem; question: string; replied: boolean }) {
  const app = useSimple();
  const { tr, lang, session } = app;
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<{ blob: Blob; contentType: string; previewUrl: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lastReply = [...(tx.reviews ?? [])].reverse().find((r) => r.action === 'reply');
  const quick = [tr('बिल की फोटो भेज रहा हूँ', 'Sending the bill photo'), tr('हाँ, यह सही है', 'Yes, this is correct'), tr('गलती हो गई, ठीक करवा दें', 'My mistake, please fix it')];

  const send = async () => {
    const note = text.trim();
    if (note.length < 2) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiJson<{ review: { id: string } }>(`/api/ledger/transactions/${tx.id}/review-reply`, {
        method: 'POST',
        body: JSON.stringify({ note: note.slice(0, 300) }),
      });
      if (photo) {
        try {
          await uploadPhoto(`/api/ledger/reviews/${res.review.id}/photo`, photo.blob, photo.contentType);
        } catch {
          app.showToast(tr('जवाब गया, फोटो नहीं गई', 'Reply sent, photo failed'), 'warn');
        }
      }
      app.closeSheet();
      app.showToast(tr('जवाब भेज दिया ✓', 'Reply sent ✓'));
      await session.reloadLedger();
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 bg-white rounded-[22px] border border-out/30 p-4">
      <div className="flex gap-2 items-end">
        <Avatar name={tr('विक्रम', 'Vikram')} id="owner" size={36} />
        <div className="bg-paper border border-line rounded-[18px] rounded-bl-md px-4 py-3 text-[17px] font-semibold leading-snug">
          <span className="flex items-center gap-1.5 text-[13px] font-bold text-out mb-0.5">
            <MessageCircleQuestion className="w-4 h-4" aria-hidden />
            {tr('विक्रम सर का सवाल', "Vikram sir's question")}
          </span>
          {question}
        </div>
      </div>
      {replied ? (
        <div className="mt-3">
          <Note>
            {tr('आपका जवाब:', 'Your reply:')} {lastReply?.note} — {tr('विक्रम सर देखेंगे', 'Vikram sir will check')}
          </Note>
        </div>
      ) : (
        <>
          <p className="text-[15px] font-bold text-ink-3 mt-4 mb-2">{tr('जल्दी जवाब', 'Quick replies')}</p>
          <div className="grid gap-2">
            {quick.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setText(q)}
                className={`press min-h-[52px] rounded-2xl border-2 px-4 text-left text-[16px] font-bold ${text === q ? 'bg-ink text-white border-ink' : 'bg-white border-line'}`}
              >
                {q}
              </button>
            ))}
          </div>
          <textarea
            aria-label={tr('अपना जवाब', 'Your reply')}
            value={text}
            maxLength={300}
            onChange={(e) => setText(e.target.value)}
            rows={2}
            placeholder={tr('या अपने शब्दों में लिखें…', 'Or write in your own words…')}
            className="mt-3 w-full bg-white border-2 border-line focus:border-amber rounded-2xl px-4 py-3 text-[17px] font-semibold outline-none resize-none"
          />
          <div className="mt-2">
            {photo ? (
              <p className="flex items-center gap-2 text-[16px] font-bold text-in">
                <Check className="w-5 h-5" strokeWidth={3} />
                {tr('फोटो लग गई', 'Photo added')}
              </p>
            ) : (
              <PhotoButton tone="white" label={tr('फोटो भी लगाएं (ज़रूरी नहीं)', 'Add a photo (optional)')} onPhoto={setPhoto} />
            )}
          </div>
          {error ? (
            <div className="mt-3">
              <Note tone="error">{error}</Note>
            </div>
          ) : null}
          <Btn tone="ink" icon={Send} className="w-full mt-3" busy={busy} disabled={text.trim().length < 2 || !session.online} onClick={() => void send()}>
            {tr('जवाब भेजें', 'Send reply')}
          </Btn>
        </>
      )}
    </div>
  );
}

function FixRequest({ tx, onDone }: { tx: TransactionItem; onDone: () => void }) {
  const app = useSimple();
  const { tr, lang, session } = app;
  const [amount, setAmount] = useState(String(tx.amountPaise / 100));
  const [type, setType] = useState<TxnType>(tx.type);
  const [mode, setMode] = useState<PaymentMode>(tx.mode);
  const [siteId, setSiteId] = useState(tx.siteId);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const amountPaise = Math.round(Number(amount || '0') * 100);
  const changed = amountPaise !== tx.amountPaise || type !== tx.type || mode !== tx.mode || siteId !== tx.siteId;
  const sites = session.bootstrap.sites.some((s) => s.id === tx.siteId)
    ? session.bootstrap.sites
    : [{ id: tx.siteId, name: tx.siteName, code: tx.siteCode, isActive: false }, ...session.bootstrap.sites];

  const send = async () => {
    if (!changed || reason.trim().length < 3 || amountPaise <= 0) return;
    setBusy(true);
    setError('');
    try {
      await apiJson(`/api/ledger/transactions/${tx.id}/correction-requests`, {
        method: 'POST',
        body: JSON.stringify({ amountPaise, type, siteId, mode, reason: reason.trim().slice(0, 300) }),
      });
      app.showToast(tr('विक्रम सर को भेज दिया ✓', 'Sent to Vikram sir ✓'));
      await session.reloadCorrections();
      onDone();
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 bg-white rounded-[22px] border border-line p-4 space-y-4">
      <p className="font-head text-[19px] font-bold">{tr('जो गलत है, उसे बदलें', 'Change what is wrong')}</p>
      <label className="block">
        <span className="text-[15px] font-bold text-ink-3">{tr('सही रकम (₹)', 'Correct amount (₹)')}</span>
        <input
          inputMode="numeric"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, '').slice(0, 8))}
          className="num mt-1.5 w-full min-h-[60px] px-4 rounded-2xl border-2 border-line bg-white text-[28px] font-extrabold outline-none focus:border-amber"
        />
      </label>
      <div>
        <p className="text-[15px] font-bold text-ink-3 mb-2">{tr('आया या गया?', 'In or out?')}</p>
        <Seg<TxnType>
          value={type}
          onChange={setType}
          options={[
            { value: 'received', label: tr('पैसा आया', 'Money in') },
            { value: 'paid', label: tr('पैसा गया', 'Money out') },
          ]}
        />
      </div>
      <div>
        <p className="text-[15px] font-bold text-ink-3 mb-2">{tr('कैसे?', 'How?')}</p>
        <Seg<PaymentMode>
          value={mode}
          onChange={setMode}
          options={[
            { value: 'cash', label: tr('नकद', 'Cash') },
            { value: 'upi', label: 'UPI' },
            { value: 'bank', label: tr('बैंक', 'Bank') },
          ]}
        />
      </div>
      {sites.length > 1 ? (
        <div>
          <p className="text-[15px] font-bold text-ink-3 mb-2">{tr('साइट', 'Site')}</p>
          <Seg value={siteId} onChange={setSiteId} options={sites.map((s) => ({ value: s.id, label: s.name }))} />
        </div>
      ) : null}
      <label className="block">
        <span className="text-[15px] font-bold text-ink-3">{tr('क्या गलती हुई?', 'What went wrong?')}</span>
        <textarea
          value={reason}
          maxLength={300}
          onChange={(e) => setReason(e.target.value)}
          rows={2}
          placeholder={tr('जैसे: ₹500 की जगह ₹5,000 लिख दिया', 'e.g. typed ₹5,000 instead of ₹500')}
          className="mt-1.5 w-full bg-white border-2 border-line focus:border-amber rounded-2xl px-4 py-3 text-[17px] font-semibold outline-none resize-none"
        />
      </label>
      {!changed ? <Note>{tr('पहले कुछ बदलें, फिर भेजें', 'Change something first, then send')}</Note> : null}
      {error ? <Note tone="error">{error}</Note> : null}
      <div className="grid grid-cols-[1fr_1.4fr] gap-2">
        <Btn tone="white" size="md" onClick={onDone}>
          {tr('वापस', 'Back')}
        </Btn>
        <Btn tone="ink" size="md" icon={Send} busy={busy} disabled={!changed || reason.trim().length < 3 || amountPaise <= 0} onClick={() => void send()}>
          {tr('विक्रम सर को भेजें', 'Send to Vikram sir')}
        </Btn>
      </div>
    </div>
  );
}

function PhotoSheet({ url, title }: { url: string; title: string }) {
  const app = useSimple();
  const { tr } = app;
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  return (
    <div className="absolute inset-0 z-40 bg-black/90 flex flex-col anim-fade" role="dialog" aria-modal="true" aria-label={title}>
      <div className="flex items-center justify-between px-3 min-h-16 text-white">
        <p className="pl-2 text-[17px] font-bold">{title}</p>
        <button type="button" aria-label={tr('बंद करें', 'Close')} onClick={app.closeSheet} className="press w-12 h-12 rounded-full flex items-center justify-center">
          <X className="w-8 h-8" />
        </button>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center p-3 overflow-auto">
        {state === 'error' ? (
          <p className="text-white/80 text-[16px] font-semibold text-center px-6">{tr('फोटो नहीं खुली। नेटवर्क देखकर फिर से खोलें।', 'The photo did not open. Check the network and try again.')}</p>
        ) : null}
        <img
          src={url}
          alt={title}
          onLoad={() => setState('ok')}
          onError={() => setState('error')}
          className={`max-w-full max-h-full object-contain rounded-lg ${state === 'ok' ? '' : 'hidden'}`}
        />
        {state === 'loading' ? <span className="w-10 h-10 rounded-full border-4 border-white/20 border-t-white animate-spin" aria-hidden /> : null}
      </div>
    </div>
  );
}

const HELP: Record<HelpTopic, { hi: string[]; en: string[] }> = {
  home: {
    hi: ['पैसा मिला तो हरा बटन "पैसा आया" दबाएं।', 'खर्च किया तो लाल बटन "पैसा गया" दबाएं।', '"ज़रूरी काम" में जो लिखा है, वो पहले करें।'],
    en: ['Got money? Press the green "Money In" button.', 'Spent money? Press the red "Money Out" button.', 'Do what is listed under "To do" first.'],
  },
  entry: {
    hi: ['रकम लिखें और "आगे" दबाएं।', 'किस पर खर्च हुआ, उसकी तस्वीर वाला बटन दबाएं।', 'बिल की फोटो खींचें, फिर पर्ची देखकर "सेव करें"।'],
    en: ['Type the amount and press "Next".', 'Tap the picture of what it was for.', 'Take the bill photo, check the slip, then press "Save".'],
  },
  entries: {
    hi: ['यहाँ आपकी सारी एंट्री हैं।', 'किसी एंट्री को दबाकर फोटो लगाएं या सवाल का जवाब दें।', 'घड़ी वाला निशान मतलब नेटवर्क आते ही जाएगी।'],
    en: ['All your entries are here.', 'Tap an entry to add a photo or answer a question.', 'A clock mark means it goes when the network is back.'],
  },
  site: {
    hi: ['रोज़ सबकी हाज़िरी लगाएं।', 'शाम को हर मशीन का मीटर और डीज़ल लिखें।', 'डीज़ल, सीमेंट या गिट्टी आए या लगे, तो नीचे वाला बटन दबाएं।'],
    en: ['Mark everyone’s attendance every day.', 'In the evening, write each machine’s meter and diesel.', 'When diesel, cement or metal arrives or is used, press the button below.'],
  },
  attendance: {
    hi: ['हर नाम के आगे हाज़िर, आधा या छुट्टी दबाएं।', 'दबाते ही अपने आप सेव हो जाता है।', 'बिना नाम वाले मज़दूर नीचे गिनती में लिखें।'],
    en: ['Tap Present, Half or Absent for each name.', 'It saves by itself when you tap.', 'Count labourers without names at the bottom.'],
  },
  machine: {
    hi: ['पहले बताएं — मशीन चली या बंद रही।', 'मीटर में जो लिखा है, वही लिखें।', 'डीज़ल डाला हो तो लीटर लिखें और बताएं कहाँ से डाला।'],
    en: ['First say whether the machine ran or stayed off.', 'Write exactly what the meter shows.', 'If you filled diesel, write the litres and where it came from.'],
  },
  material: {
    hi: ['क्या आया या क्या लगा, वो चुनें।', 'कितना — बोरी या CFT — लिखें।', 'माल आया हो तो पर्ची की फोटो ज़रूर खींचें।'],
    en: ['Choose what arrived or was used.', 'Write how much — bags or CFT.', 'If it arrived, take a photo of the slip.'],
  },
  count: {
    hi: ['हाथ के सारे नोट और सिक्के गिनें।', 'जितना है उतना लिखें — अंदाज़ा नहीं।', 'कम या ज़्यादा हो तो भी सही लिखें — विक्रम सर मिलान करेंगे।'],
    en: ['Count all the notes and coins you have.', 'Write the exact amount — no guessing.', 'Write the true amount even if it is more or less — Vikram sir will match it.'],
  },
};

function speak(text: string, lang: 'hi' | 'en'): boolean {
  if (!('speechSynthesis' in window)) return false;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang === 'hi' ? 'hi-IN' : 'en-IN';
  u.rate = 0.9;
  window.speechSynthesis.speak(u);
  return true;
}

function HelpSheet({ topic }: { topic: HelpTopic }) {
  const app = useSimple();
  const { tr, lang } = app;
  const steps = HELP[topic][lang];
  useEffect(() => () => window.speechSynthesis?.cancel(), []);
  return (
    <SheetFrame title={tr('कैसे करें', 'How to do it')} onClose={app.closeSheet}>
      <button
        type="button"
        onClick={() => {
          if (!speak(steps.map((s, i) => `${i + 1}. ${s}`).join(' '), lang)) app.showToast(tr('इस फोन में आवाज़ नहीं है', 'This phone has no voice'), 'warn');
        }}
        className="press mb-3 inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-full bg-info-soft text-info text-[15px] font-bold"
      >
        <Volume2 className="w-5 h-5" strokeWidth={2.4} aria-hidden />
        {tr('सुनें', 'Listen')}
      </button>
      <ol className="space-y-3">
        {steps.map((s, i) => (
          <li key={s} className="flex items-start gap-3 bg-white rounded-2xl border border-line p-3.5">
            <span className="w-10 h-10 rounded-full bg-amber text-ink font-head font-extrabold text-[20px] flex items-center justify-center shrink-0">{i + 1}</span>
            <span className="text-[18px] font-semibold leading-snug pt-1">{s}</span>
          </li>
        ))}
      </ol>
      <p className="mt-4 flex items-center gap-2 text-[15px] text-ink-3 font-semibold">
        <CirclePlay className="w-5 h-5" aria-hidden />
        {tr('फिर भी दिक्कत हो तो विक्रम सर को फोन करें।', 'Still stuck? Call Vikram sir.')}
      </p>
    </SheetFrame>
  );
}
