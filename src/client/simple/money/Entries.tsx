import { useMemo, useState } from 'react';
import { CloudUpload, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { todayIST } from '@shared/money';
import { getDiscardConfirmMessage, listOutbox, partitionOutboxForUser } from '../../lib/offlineQueue';
import { shiftYmd, useSimple } from '../context';
import { Btn, Card, inr, Note, Seg, SectionTitle, Spinner, TopBar } from '../kit';
import { EntryRow, QueuedRow } from './shared';

type Range = 'today' | 'yesterday' | 'week' | 'all';

export function EntriesScreen() {
  const app = useSimple();
  const { tr, lang, session } = app;
  const [range, setRange] = useState<Range>('today');
  const today = todayIST();
  const txs = session.ledger?.transactions ?? [];
  const shown = useMemo(() => {
    const yesterday = shiftYmd(today, -1);
    const weekStart = shiftYmd(today, -6);
    return txs.filter((t) =>
      range === 'today' ? t.txnDate === today : range === 'yesterday' ? t.txnDate === yesterday : range === 'week' ? t.txnDate >= weekStart : true
    );
  }, [txs, range, today]);
  const active = shown.filter((t) => !t.cancelledAt);
  const inSum = active.filter((t) => t.type === 'received').reduce((s, t) => s + t.amountPaise, 0);
  const outSum = active.filter((t) => t.type === 'paid').reduce((s, t) => s + t.amountPaise, 0);
  const correctionByTx = new Map(session.corrections.map((c) => [c.transactionId, c]));
  const queued = session.outbox;
  const [busy, setBusy] = useState(false);

  const syncNow = async () => {
    setBusy(true);
    try {
      await session.runSync();
      // Read the phone's queue again: the list in this render is from before the sync
      const left = partitionOutboxForUser(await listOutbox(), session.bootstrap.user.id);
      const remaining = left.pending.length + left.rejected.length + left.untaggedLegacy.length;
      app.showToast(remaining ? tr('कुछ एंट्री अभी नहीं गईं', 'Some entries did not go yet') : tr('सब भेज दिया ✓', 'All sent ✓'), remaining ? 'warn' : 'info');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 paper">
      <TopBar
        title={tr('मेरा हिसाब', 'My entries')}
        helpTopic="entries"
        right={
          <button
            type="button"
            aria-label={tr('ताज़ा करें', 'Refresh')}
            onClick={() => void Promise.all([session.reloadLedger(), session.reloadCorrections()])}
            className="press w-12 h-12 rounded-full flex items-center justify-center text-ink-2"
          >
            <RefreshCw className={`w-6 h-6 ${session.ledgerLoading ? 'animate-spin' : ''}`} />
          </button>
        }
      />
      <div className="flex-1 scroll-area px-4 pb-6">
        {queued.length ? (
          <>
            <SectionTitle>{tr(`फोन में रखी एंट्री (${queued.length})`, `Saved on the phone (${queued.length})`)}</SectionTitle>
            <Card className="overflow-hidden divide-y divide-line">
              {queued.map((e) => (
                <div key={e.clientMutationId}>
                  <QueuedRow entry={e} />
                  {e.status === 'rejected' || !e.userId || e.userId !== session.bootstrap.user.id ? (
                    <div className="grid grid-cols-2 gap-2 px-4 pb-3 bg-white">
                      {!e.userId ? (
                        <Btn tone="white" size="sm" icon={CloudUpload} onClick={() => void session.claimOutbox(e.clientMutationId)}>
                          {tr('मेरी है, भेजें', 'Mine, send it')}
                        </Btn>
                      ) : (
                        <Btn tone="white" size="sm" icon={RotateCcw} onClick={() => void session.retryOutbox(e.clientMutationId)}>
                          {tr('दोबारा भेजें', 'Try again')}
                        </Btn>
                      )}
                      <Btn
                        tone="danger"
                        size="sm"
                        icon={Trash2}
                        onClick={() => {
                          if (window.confirm(getDiscardConfirmMessage(e, lang))) void session.discardOutbox(e.clientMutationId);
                        }}
                      >
                        {tr('हटाएं', 'Remove')}
                      </Btn>
                    </div>
                  ) : null}
                </div>
              ))}
            </Card>
            <Btn tone="ink" size="md" icon={CloudUpload} className="w-full mt-3" busy={busy || session.syncing} disabled={!session.online} onClick={() => void syncNow()}>
              {session.online ? tr('अभी भेजें', 'Send now') : tr('नेटवर्क आने पर भेजें', 'Send when online')}
            </Btn>
          </>
        ) : null}

        <div className="mt-4">
          <Seg<Range>
            value={range}
            onChange={setRange}
            options={[
              { value: 'today', label: tr('आज', 'Today') },
              { value: 'yesterday', label: tr('कल', 'Yesterday') },
              { value: 'week', label: tr('7 दिन', '7 days') },
              { value: 'all', label: tr('सब', 'All') },
            ]}
          />
        </div>
        <div className="grid grid-cols-2 gap-3 mt-3">
          <div className="rounded-2xl bg-in-soft px-4 py-3">
            <p className="text-[14px] font-bold text-in-dark">{tr('आया', 'In')}</p>
            <p className="num text-[24px] font-extrabold text-in leading-tight">+{inr(inSum)}</p>
          </div>
          <div className="rounded-2xl bg-out-soft px-4 py-3">
            <p className="text-[14px] font-bold text-out-dark">{tr('गया', 'Out')}</p>
            <p className="num text-[24px] font-extrabold text-out leading-tight">−{inr(outSum)}</p>
          </div>
        </div>

        {session.ledger === null && session.ledgerLoading ? (
          <Spinner label={tr('ला रहे हैं…', 'Loading…')} />
        ) : session.ledger === null ? (
          <div className="mt-4">
            <Note tone="warn">{tr('नेटवर्क आने पर एंट्री दिखेंगी।', 'Entries will show when the network is back.')}</Note>
          </div>
        ) : (
          <Card className="overflow-hidden divide-y divide-line mt-4">
            {shown.map((t) => (
              <EntryRow key={t.id} tx={t} correction={correctionByTx.get(t.id)} onClick={() => app.openSheet({ kind: 'entry', id: t.id })} />
            ))}
            {shown.length === 0 ? <p className="p-5 text-center text-ink-3 font-semibold">{tr('इसमें कोई एंट्री नहीं', 'No entries here')}</p> : null}
          </Card>
        )}
        {session.ledger?.isTruncated && range === 'all' ? (
          <p className="text-center text-[13px] text-ink-3 font-semibold mt-3">{tr('सबसे नई 200 एंट्री दिख रही हैं', 'Showing the newest 200 entries')}</p>
        ) : null}
      </div>
    </div>
  );
}
