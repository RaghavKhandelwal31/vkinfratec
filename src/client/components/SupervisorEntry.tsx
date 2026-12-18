import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  Briefcase,
  Building2,
  Camera,
  Check,
  Cog,
  Fuel,
  HandCoins,
  HardHat,
  Home,
  IndianRupee,
  Landmark,
  MoreHorizontal,
  ShoppingBasket,
  Smartphone,
  Trash2,
  Truck,
  Users,
  Utensils,
  Wallet,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import { formatINR, rupeesToPaise, todayIST } from '@shared/money';
import type { CreateTransactionInput, PaymentMode, TxnType } from '@shared/schemas';
import type { CategoryItem, HeadItem, SiteItem } from '../lib/api';
import { compressReceiptImage } from '../lib/imageCompress';
import {
  applySubmitFailureToEntry,
  enqueueOutbox,
  removeOutbox,
  submitTransactionToServer,
  type OutboxEntry,
} from '../lib/offlineQueue';

interface SupervisorEntryProps {
  lang: Lang;
  t: Dict;
  userRole: 'owner' | 'supervisor';
  currentUserId: string;
  sites: SiteItem[];
  categories: CategoryItem[];
  heads: HeadItem[];
  onSaved: (mode: 'online' | 'offline' | 'rejected' | 'partial') => void;
  onAuthExpired?: () => void;
}

const MODE_OPTIONS: Array<{ value: PaymentMode; Icon: typeof Banknote }> = [
  { value: 'cash', Icon: Banknote },
  { value: 'upi', Icon: Smartphone },
  { value: 'bank', Icon: Landmark },
];

const HEAD_ICON_MAP = new Map<string, LucideIcon>([
  ['hd_maintenance', Wrench],
  ['hd_petrol', Fuel],
  ['hd_diesel', Truck],
  ['hd_machine_rent', Cog],
  ['hd_peti_contractor', HardHat],
  ['hd_labour', Users],
  ['hd_salary', Wallet],
  ['hd_food', Utensils],
  ['hd_ration', ShoppingBasket],
  ['hd_rent', Home],
  ['hd_electricity', Zap],
  ['hd_transfer', ArrowLeftRight],
  ['hd_party_payment', HandCoins],
  ['hd_office', Briefcase],
  ['hd_others', MoreHorizontal],
]);

export function SupervisorEntry({
  lang,
  t,
  userRole,
  currentUserId,
  sites,
  categories,
  heads,
  onSaved,
  onAuthExpired,
}: SupervisorEntryProps) {
  const [txnDate, setTxnDate] = useState(() => todayIST());
  const [siteId, setSiteId] = useState(() => sites[0]?.id ?? '');
  const [amountInput, setAmountInput] = useState('');
  const [filterCatId, setFilterCatId] = useState<string>('all');
  const [headId, setHeadId] = useState(() => heads[0]?.id ?? '');
  const [mode, setMode] = useState<PaymentMode>('cash');
  const [details, setDetails] = useState('');
  const [payerName, setPayerName] = useState('');
  const [photoFile, setPhotoFile] = useState<{ blob: Blob; contentType: string; previewUrl: string } | null>(
    null
  );
  const [confirmType, setConfirmType] = useState<TxnType | null>(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'online' | 'offline' | 'rejected'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (sites.length === 0) {
      if (siteId) setSiteId('');
      return;
    }
    if (!siteId || !sites.some((s) => s.id === siteId)) {
      setSiteId(sites[0]!.id);
    }
  }, [sites, siteId]);

  const visibleHeads = useMemo(() => {
    if (filterCatId === 'all') return heads;
    return heads.filter((h) => h.categoryId === filterCatId);
  }, [heads, filterCatId]);

  useEffect(() => {
    if (visibleHeads.length > 0 && !visibleHeads.some((h) => h.id === headId)) {
      setHeadId(visibleHeads[0]!.id);
    }
  }, [visibleHeads, headId]);

  useEffect(() => {
    return () => {
      if (photoFile?.previewUrl) URL.revokeObjectURL(photoFile.previewUrl);
    };
  }, [photoFile]);

  const selectedSite = sites.find((s) => s.id === siteId);
  const selectedHead = heads.find((h) => h.id === headId);
  const selectedCategory = categories.find((c) => c.id === selectedHead?.categoryId);
  const parsedPaise = rupeesToPaise(amountInput);

  const handlePhotoPick = async (file: File | undefined) => {
    if (!file) return;
    setFormError('');
    try {
      const compressed = await compressReceiptImage(file);
      const previewUrl = URL.createObjectURL(compressed.blob);
      setPhotoFile((prev) => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return { ...compressed, previewUrl };
      });
    } catch {
      setFormError(lang === 'hi' ? 'फोटो पढ़ने में दिक्कत आई' : 'Could not process selected photo');
    }
  };

  const openConfirm = (type: TxnType) => {
    setFormError('');
    setBanner(null);
    if (!parsedPaise) {
      setFormError(lang === 'hi' ? 'सही रकम (₹) लिखें' : 'Please enter a valid amount in ₹');
      return;
    }
    if (!siteId) {
      setFormError(lang === 'hi' ? 'साइट चुनें' : 'Please select a site');
      return;
    }
    if (!selectedHead) {
      setFormError(lang === 'hi' ? 'मद चुनें' : 'Please select a head');
      return;
    }
    setPayerName('');
    setConfirmType(type);
  };

  const handleConfirmSave = async () => {
    if (!confirmType || !parsedPaise || !selectedHead || saving) return;
    if (confirmType === 'received' && userRole === 'supervisor' && payerName.trim().length < 2) {
      setFormError(
        lang === 'hi'
          ? 'पार्टी / क्लाइंट का नाम कम से कम 2 अक्षर लिखें'
          : 'Enter payer / client name (min 2 characters)'
      );
      return;
    }
    setSaving(true);
    setFormError('');

    const payload: CreateTransactionInput = {
      clientMutationId: crypto.randomUUID(),
      siteId,
      type: confirmType,
      amountPaise: parsedPaise,
      mode,
      txnDate,
      categoryId: selectedHead.categoryId,
      headId: selectedHead.id,
      details: details.trim(),
      ...(confirmType === 'received'
        ? userRole === 'supervisor'
          ? { receivedSource: 'party_client', payerName: payerName.trim() }
          : { receivedSource: 'owner_direct', ...(payerName.trim() ? { payerName: payerName.trim() } : {}) }
        : {}),
    };

    const outboxEntry: OutboxEntry = {
      clientMutationId: payload.clientMutationId,
      userId: currentUserId,
      payload,
      receiptBlob: photoFile?.blob,
      receiptContentType: photoFile?.contentType,
      createdAt: Date.now(),
      status: 'pending',
    };

    // Always persist to IndexedDB first so flaky networks never lose data
    await enqueueOutbox(outboxEntry);

    let savedMode: 'online' | 'offline' | 'rejected' | 'partial' = 'offline';
    let bannerKind: 'online' | 'offline' | 'rejected' = 'offline';
    let bannerText: string = t.savedOffline;

    if (navigator.onLine) {
      try {
        await submitTransactionToServer(outboxEntry);
        await removeOutbox(outboxEntry.clientMutationId);
        savedMode = 'online';
        bannerKind = 'online';
        bannerText = t.savedOnline;
      } catch (err) {
        const outcome = applySubmitFailureToEntry(outboxEntry, err);
        await enqueueOutbox(outcome.updatedEntry);

        if (outcome.disposition === 'auth') {
          savedMode = 'offline';
          bannerKind = 'rejected';
          bannerText = t.sessionExpiredKeptOffline;
          onAuthExpired?.();
        } else if (outcome.disposition === 'rejected') {
          savedMode = outcome.updatedEntry.entrySavedOnServer ? 'partial' : 'rejected';
          bannerKind = 'rejected';
          bannerText =
            outcome.rejectionScope === 'receipt'
              ? `${t.entrySavedPhotoRejectedPrefix}: ${outcome.message}`
              : `${t.entryRejectedPrefix}: ${outcome.message}`;
        } else {
          savedMode = outcome.updatedEntry.entrySavedOnServer ? 'partial' : 'offline';
          bannerKind = 'offline';
          bannerText = outcome.updatedEntry.entrySavedOnServer
            ? t.entrySavedPhotoPending
            : t.savedOffline;
        }
      }
    }

    setConfirmType(null);
    setAmountInput('');
    setDetails('');
    setPayerName('');
    setPhotoFile((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
    if (fileInputRef.current) fileInputRef.current.value = '';

    setBanner({
      kind: bannerKind,
      text: bannerText,
    });
    setSaving(false);
    onSaved(savedMode);
  };

  const modeLabel = (m: PaymentMode) => (m === 'cash' ? t.cash : m === 'upi' ? t.upi : t.bank);

  return (
    <div className="pb-32 space-y-4">
      {banner ? (
        <div
          role={banner.kind === 'rejected' ? 'alert' : 'status'}
          className={`p-3.5 rounded-xl border-2 font-semibold text-sm flex items-center gap-2.5 ${
            banner.kind === 'online'
              ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
              : banner.kind === 'rejected'
                ? 'bg-red-50 border-red-400 text-red-950'
                : 'bg-amber-50 border-amber-400 text-amber-900'
          }`}
        >
          {banner.kind === 'rejected' ? (
            <AlertTriangle className="w-5 h-5 shrink-0" />
          ) : (
            <Check className="w-5 h-5 shrink-0" />
          )}
          <span>{banner.text}</span>
        </div>
      ) : null}

      {/* Amount Card */}
      <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 shadow-xs">
        <label htmlFor="txn-amount" className="block text-sm font-bold text-slate-700 mb-2">
          {t.amountLabel}
        </label>
        <div className="flex items-center gap-2 bg-[#F7F5F0] border-2 border-[#E2DFD7] focus-within:border-amber-600 rounded-xl px-3.5 py-2">
          <IndianRupee className="w-7 h-7 text-slate-500 shrink-0" />
          <input
            id="txn-amount"
            type="text"
            inputMode="decimal"
            value={amountInput}
            onChange={(e) => {
              setFormError('');
              const cleaned = e.target.value.replace(/[^0-9.]/g, '');
              setAmountInput(cleaned);
            }}
            placeholder="0"
            className="w-full text-3xl font-bold font-mono-num bg-transparent text-slate-950 focus:outline-none min-h-12"
          />
        </div>
      </section>

      {/* Date & Site Card */}
      <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-4 shadow-xs">
        <div>
          <label htmlFor="txn-date" className="block text-sm font-bold text-slate-700 mb-1.5">
            {t.dateLabel}
          </label>
          {userRole === 'owner' ? (
            <input
              id="txn-date"
              type="date"
              value={txnDate}
              onChange={(e) => setTxnDate(e.target.value)}
              className="w-full min-h-12 px-3.5 text-base font-medium bg-[#F7F5F0] border-2 border-[#E2DFD7] rounded-xl focus:outline-none focus:border-amber-600"
            />
          ) : (
            <div className="w-full min-h-12 px-3.5 py-2.5 bg-[#F7F5F0] border-2 border-[#E2DFD7] rounded-xl flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <span className="text-base font-mono-num font-bold text-slate-900 whitespace-nowrap shrink-0">
                {txnDate}
              </span>
              <span className="text-[11px] font-semibold text-slate-500">{t.dateLockedNote}</span>
            </div>
          )}
        </div>

        <div>
          <label htmlFor="txn-site" className="block text-sm font-bold text-slate-700 mb-1.5">
            {t.siteLabel}
          </label>
          {sites.length === 0 ? (
            <div className="p-3 rounded-xl bg-amber-50 border-2 border-amber-300 text-amber-950 text-sm font-semibold">
              {lang === 'hi'
                ? 'आपकी आईडी में कोई साइट जुड़ी नहीं है। विक्रम सर से "Manage" में साइट जुड़वाएं।'
                : 'No sites assigned to your account yet. Ask Vikram sir to assign a site in Manage.'}
            </div>
          ) : sites.length <= 4 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {sites.map((site) => {
                const active = site.id === siteId;
                return (
                  <button
                    key={site.id}
                    type="button"
                    onClick={() => setSiteId(site.id)}
                    className={`min-h-12 px-3.5 py-2.5 rounded-xl border-2 text-left flex items-center gap-2.5 cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#1E293B] border-[#1E293B] text-white'
                        : 'bg-[#F7F5F0] border-[#E2DFD7] text-slate-900 hover:bg-slate-200/70'
                    }`}
                  >
                    <Building2 className="w-4 h-4 shrink-0 opacity-80" />
                    <span className="font-semibold text-sm leading-snug line-clamp-2 text-left">{site.name}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <select
              id="txn-site"
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
              className="w-full min-h-12 px-3.5 text-base font-semibold bg-[#F7F5F0] border-2 border-[#E2DFD7] rounded-xl focus:outline-none focus:border-amber-600"
            >
              {sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name} ({site.code})
                </option>
              ))}
            </select>
          )}
        </div>
      </section>

      {/* Head Picker: 1-tap clickable buttons + optional category filter */}
      <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-3 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-bold text-slate-700">{t.headLabel}</span>
          {selectedHead ? (
            <span className="text-xs font-bold px-2.5 py-1 rounded-lg bg-amber-100 text-amber-950">
              {lang === 'hi' ? selectedHead.nameHi : selectedHead.nameEn}
            </span>
          ) : null}
        </div>

        {/* Category Filter Pills (All selected by default so all 15 Heads show in 1 tap) */}
        <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setFilterCatId('all')}
            className={`min-h-11 px-3 rounded-xl border text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              filterCatId === 'all'
                ? 'bg-[#1E293B] border-[#1E293B] text-white'
                : 'bg-[#F7F5F0] border-[#E2DFD7] text-slate-700 hover:bg-slate-200/70'
            }`}
          >
            {lang === 'hi' ? `सभी (${heads.length})` : `All (${heads.length})`}
          </button>
          {categories.map((cat) => {
            const active = filterCatId === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setFilterCatId(cat.id)}
                className={`min-h-11 px-3 rounded-xl border text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#1E293B] border-[#1E293B] text-white'
                    : 'bg-[#F7F5F0] border-[#E2DFD7] text-slate-700 hover:bg-slate-200/70'
                }`}
              >
                {lang === 'hi' ? cat.nameHi : cat.nameEn}
              </button>
            );
          })}
        </div>

        {/* Clickable 1-Tap Head Buttons */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {visibleHeads.map((head) => {
            const active = head.id === headId;
            const Icon = HEAD_ICON_MAP.get(head.id) ?? MoreHorizontal;
            return (
              <button
                key={head.id}
                type="button"
                onClick={() => setHeadId(head.id)}
                className={`min-h-13 px-2.5 py-2.5 rounded-xl border-2 text-left flex items-center gap-1.5 min-w-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-amber-500 border-amber-600 text-slate-950 shadow-xs'
                    : 'bg-[#F7F5F0] border-[#E2DFD7] text-slate-900 hover:bg-slate-200/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 opacity-85" strokeWidth={2.2} />
                <span className="text-xs sm:text-sm font-bold leading-tight min-w-0">
                  {lang === 'hi' ? head.nameHi : head.nameEn}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Mode, Details & Optional Bill Photo */}
      <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-4 shadow-xs">
        <div>
          <span className="block text-sm font-bold text-slate-700 mb-2">{t.modeLabel}</span>
          <div className="grid grid-cols-3 gap-2">
            {MODE_OPTIONS.map(({ value, Icon }) => {
              const active = mode === value;
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => setMode(value)}
                  className={`min-h-12 px-2 py-2.5 rounded-xl border-2 font-bold text-sm flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#1E293B] border-[#1E293B] text-white'
                      : 'bg-[#F7F5F0] border-[#E2DFD7] text-slate-800 hover:bg-slate-200/70'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{modeLabel(value)}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label htmlFor="txn-details" className="block text-sm font-bold text-slate-700 mb-1.5">
            {t.detailsLabel}
          </label>
          <textarea
            id="txn-details"
            rows={2}
            maxLength={200}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder={t.detailsPlaceholder}
            className="w-full min-h-12 px-3.5 py-2.5 text-base leading-snug bg-[#F7F5F0] border-2 border-[#E2DFD7] rounded-xl focus:outline-none focus:border-amber-600 resize-y"
          />
        </div>

        <div>
          <span className="block text-sm font-bold text-slate-700 mb-1.5">{t.photoLabel}</span>
          <input
            ref={fileInputRef}
            id="txn-photo"
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            onChange={(e) => void handlePhotoPick(e.target.files?.[0])}
          />
          {photoFile ? (
            <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-emerald-50 border-2 border-emerald-300">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={photoFile.previewUrl}
                  alt="Attached bill"
                  className="w-12 h-12 rounded-lg object-cover border border-emerald-400 shrink-0"
                />
                <span className="text-sm font-semibold text-emerald-900 truncate">
                  {t.photoReady}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPhotoFile(null);
                  if (fileInputRef.current) fileInputRef.current.value = '';
                }}
                className="min-h-11 px-3 rounded-xl bg-white border border-red-300 text-red-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                {t.photoRemove}
              </button>
            </div>
          ) : (
            <label
              htmlFor="txn-photo"
              className="w-full min-h-13 px-4 rounded-xl border-2 border-dashed border-slate-300 bg-[#F7F5F0] hover:bg-slate-200/60 flex items-center justify-center gap-2 text-sm font-bold text-slate-700 cursor-pointer transition-colors"
            >
              <Camera className="w-5 h-5 text-slate-600" />
              <span>{t.photoTap}</span>
            </label>
          )}
        </div>
      </section>

      {formError ? (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-red-50 border-2 border-red-300 text-red-900 text-sm font-bold"
        >
          {formError}
        </div>
      ) : null}

      {/* Fixed Bottom Thumb-Zone Green / Red Buttons */}
      <div className="fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-sm border-t-2 border-[#E2DFD7] px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="max-w-xl mx-auto grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => openConfirm('received')}
            className="min-h-15 rounded-2xl bg-[#047857] hover:bg-[#065F46] active:scale-[0.99] text-white px-3 py-2 flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-colors"
          >
            <ArrowDownLeft className="w-6 h-6 shrink-0" strokeWidth={2.5} />
            <div className="text-left leading-tight">
              <div className="text-base font-extrabold tracking-wide">{t.btnReceived}</div>
              <div className="text-[11px] opacity-90">{t.btnReceivedSub}</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => openConfirm('paid')}
            className="min-h-15 rounded-2xl bg-[#B91C1C] hover:bg-[#991B1B] active:scale-[0.99] text-white px-3 py-2 flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-colors"
          >
            <ArrowUpRight className="w-6 h-6 shrink-0" strokeWidth={2.5} />
            <div className="text-left leading-tight">
              <div className="text-base font-extrabold tracking-wide">{t.btnPaid}</div>
              <div className="text-[11px] opacity-90">{t.btnPaidSub}</div>
            </div>
          </button>
        </div>
      </div>

      {/* 1-Tap Visual Confirmation Dialog (Kaizen Poka-Yoke) */}
      {confirmType && parsedPaise && selectedHead ? (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-end sm:items-center justify-center p-3"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-2xl border-2 border-[#E2DFD7] shadow-xl">
            <div
              className={`px-5 py-4 text-white flex items-center gap-3 ${
                confirmType === 'received' ? 'bg-[#047857]' : 'bg-[#B91C1C]'
              }`}
            >
              {confirmType === 'received' ? (
                <ArrowDownLeft className="w-7 h-7" />
              ) : (
                <ArrowUpRight className="w-7 h-7" />
              )}
              <h2 className="text-lg font-extrabold">
                {confirmType === 'received' ? t.confirmTitleReceived : t.confirmTitlePaid}
              </h2>
            </div>

            <div className="p-5 space-y-3">
              <div className="text-center py-2 bg-[#F7F5F0] rounded-xl border border-[#E2DFD7]">
                <div
                  className={`text-3xl font-extrabold font-mono-num ${
                    confirmType === 'received' ? 'text-[#047857]' : 'text-[#B91C1C]'
                  }`}
                >
                  {formatINR(parsedPaise)}
                </div>
                <div className="text-xs font-semibold text-slate-600 mt-1">
                  {txnDate} • {modeLabel(mode)}
                </div>
              </div>

              <dl className="text-sm space-y-2">
                <div className="flex flex-col sm:flex-row sm:justify-between gap-0.5 sm:gap-2">
                  <dt className="text-xs sm:text-sm text-slate-500">{t.siteLabel}</dt>
                  <dd className="font-bold text-slate-900 sm:text-right break-words min-w-0">
                    {selectedSite?.name}
                  </dd>
                </div>
                <div className="flex flex-col sm:flex-row sm:justify-between gap-0.5 sm:gap-2">
                  <dt className="text-xs sm:text-sm text-slate-500">{t.headLabel}</dt>
                  <dd className="font-bold text-slate-900 sm:text-right break-words min-w-0">
                    {lang === 'hi' ? selectedHead.nameHi : selectedHead.nameEn}
                    {selectedCategory ? ` (${lang === 'hi' ? selectedCategory.nameHi : selectedCategory.nameEn})` : ''}
                  </dd>
                </div>
                {details.trim() ? (
                  <div className="flex flex-col sm:flex-row sm:justify-between gap-0.5 sm:gap-2">
                    <dt className="text-xs sm:text-sm text-slate-500">{t.detailsLabel}</dt>
                    <dd className="font-bold text-slate-900 sm:text-right break-words line-clamp-3 min-w-0">
                      {details.trim()}
                    </dd>
                  </div>
                ) : null}
              </dl>

              {confirmType === 'received' && userRole === 'supervisor' ? (
                <div className="space-y-1.5 pt-1 border-t border-slate-200">
                  <div className="text-[11px] font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-lg px-2.5 py-1.5">
                    {t.ownerMoneyNotAllowedNote}
                  </div>
                  <label htmlFor="txn-payer-name" className="block text-xs font-bold text-slate-700">
                    {t.payerNameLabel}
                  </label>
                  <input
                    id="txn-payer-name"
                    type="text"
                    maxLength={120}
                    value={payerName}
                    onChange={(e) => {
                      setFormError('');
                      setPayerName(e.target.value);
                    }}
                    placeholder={t.payerNamePlaceholder}
                    className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm font-semibold"
                  />
                  {formError ? (
                    <div role="alert" className="text-xs font-bold text-red-700">
                      {formError}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="pt-2 space-y-2.5">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleConfirmSave()}
                  className={`w-full min-h-14 rounded-xl text-white text-base font-extrabold cursor-pointer disabled:opacity-60 ${
                    confirmType === 'received'
                      ? 'bg-[#047857] hover:bg-[#065F46]'
                      : 'bg-[#B91C1C] hover:bg-[#991B1B]'
                  }`}
                >
                  {t.confirmSave}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmType(null)}
                  className="w-full min-h-12 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-bold cursor-pointer"
                >
                  {t.confirmCancel}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
