import { useEffect, useState, type FormEvent } from 'react';
import {
  Building2,
  KeyRound,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import { paiseToRupeesInput, rupeesToPaise } from '@shared/money';
import { ApiError, apiJson, type AdminOverview } from '../lib/api';
import { isValidFourDigitPin, sanitizeFourDigitPinInput } from '../lib/uiHelpers';

interface OwnerAdminProps {
  lang: Lang;
  t: Dict;
  overview: AdminOverview | null;
  loading: boolean;
  error: string;
  onReload: () => Promise<void>;
  onMasterDataChanged: () => void;
}

export function OwnerAdmin({
  lang,
  t,
  overview,
  loading,
  error: loadError,
  onReload,
  onMasterDataChanged,
}: OwnerAdminProps) {
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [disableOffer, setDisableOffer] = useState<{
    kind: 'user' | 'site';
    id: string;
    name: string;
    message: string;
  } | null>(null);

  // New Supervisor / Staff form
  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supPin, setSupPin] = useState('');
  const [supSites, setSupSites] = useState<string[]>([]);
  const [supWorkRole, setSupWorkRole] = useState('Supervisor');
  const [supOpsAccess, setSupOpsAccess] = useState(true);
  const [supCashAccess, setSupCashAccess] = useState(true);
  const [newRoleName, setNewRoleName] = useState('');

  // Inline site assignment editor for existing supervisors
  const [editingSitesUserId, setEditingSitesUserId] = useState<string | null>(null);
  const [editingSiteIds, setEditingSiteIds] = useState<string[]>([]);

  // Inline user display name editor
  const [editingNameUserId, setEditingNameUserId] = useState<string | null>(null);
  const [editUserName, setEditUserName] = useState('');

  // Reset PIN modal
  const [resetPinTarget, setResetPinTarget] = useState<{ id: string; name: string } | null>(null);
  const [newPinInput, setNewPinInput] = useState('');
  const [resetPinError, setResetPinError] = useState('');
  const [resetPinBusy, setResetPinBusy] = useState(false);

  // New Site form
  const [siteName, setSiteName] = useState('');
  const [siteCode, setSiteCode] = useState('');

  // Inline Site Rename/Edit
  const [editingSiteId, setEditingSiteId] = useState<string | null>(null);
  const [editSiteName, setEditSiteName] = useState('');
  const [editSiteCode, setEditSiteCode] = useState('');

  // New Head form
  const [headCatId, setHeadCatId] = useState('');
  const [headEn, setHeadEn] = useState('');
  const [headHi, setHeadHi] = useState('');
  const [limitInput, setLimitInput] = useState('5000');

  useEffect(() => {
    if (!overview) return;
    setHeadCatId((prev) => prev || overview.categories[0]?.id || '');
    setSupSites((prev) =>
      prev.length > 0 ? prev : overview.sites.filter((s) => s.isActive).map((s) => s.id)
    );
    if (overview.largeExpenseLimitPaise) {
      setLimitInput(paiseToRupeesInput(overview.largeExpenseLimitPaise));
    }
  }, [overview]);

  const flash = (msg: string) => {
    setNotice(msg);
    setActionError('');
    setDisableOffer(null);
  };

  const handleDisableFromOffer = async () => {
    if (!disableOffer) return;
    const { kind, id, name } = disableOffer;
    setActionError('');
    try {
      const path = kind === 'user' ? `/api/admin/users/${id}` : `/api/admin/sites/${id}`;
      await apiJson(path, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: false }),
      });
      flash(`Disabled ${name} / ${name} को बंद किया गया`);
      await onReload();
      onMasterDataChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Disable failed');
    }
  };

  const handleCreateWorkRole = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newRoleName.trim();
    if (trimmed.length < 2) return;
    setActionError('');
    try {
      await apiJson('/api/admin/work-roles', {
        method: 'POST',
        body: JSON.stringify({ name: trimmed }),
      });
      setNewRoleName('');
      setSupWorkRole(trimmed);
      flash(lang === 'hi' ? `रोल "${trimmed}" जुड़ गया` : `Added role "${trimmed}"`);
      await onReload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to add role');
    }
  };

  const handleUpdateUserAccess = async (
    userId: string,
    patch: {
      workRole?: string | null;
      hasOpsAccess?: boolean;
      hasCashAccess?: boolean;
      cashCountsEnabled?: boolean;
      reportsTo?: string | null;
      newUi?: boolean;
    },
    msg: string
  ) => {
    setActionError('');
    try {
      await apiJson(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      flash(msg);
      await onReload();
      onMasterDataChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setActionError('');
    try {
      await apiJson('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: supName,
          phone: supPhone,
          pin: supPin,
          role: 'supervisor',
          workRole: supWorkRole || null,
          hasOpsAccess: supOpsAccess,
          hasCashAccess: supCashAccess,
          siteIds: supSites,
        }),
      });
      setSupName('');
      setSupPhone('');
      setSupPin('');
      flash(lang === 'hi' ? 'यूज़र जुड़ गया' : 'User added');
      await onReload();
      onMasterDataChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to add user');
    }
  };

  const handleSaveUserSites = async (userId: string) => {
    setActionError('');
    try {
      await apiJson(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ siteIds: editingSiteIds }),
      });
      setEditingSitesUserId(null);
      flash('Assigned sites updated');
      await onReload();
      onMasterDataChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update sites');
    }
  };

  const handleSaveUserName = async (userId: string) => {
    const trimmed = editUserName.trim();
    if (trimmed.length < 2) {
      setActionError(lang === 'hi' ? 'कम से कम 2 अक्षर का नाम लिखें' : 'Name must be at least 2 characters');
      return;
    }
    setActionError('');
    try {
      await apiJson(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: trimmed }),
      });
      setEditingNameUserId(null);
      flash(lang === 'hi' ? 'नाम अपडेट हो गया' : 'Name updated');
      await onReload();
      onMasterDataChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update name');
    }
  };

  const handleResetPinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!resetPinTarget || resetPinBusy) return;
    if (!isValidFourDigitPin(newPinInput)) {
      setResetPinError(lang === 'hi' ? 'कृपया पूरे 4 अंकों का पिन लिखें' : 'Please enter a 4-digit PIN');
      return;
    }
    setResetPinError('');
    setResetPinBusy(true);
    try {
      await apiJson(`/api/admin/users/${resetPinTarget.id}/reset-pin`, {
        method: 'POST',
        body: JSON.stringify({ pin: newPinInput }),
      });
      const updatedName = resetPinTarget.name;
      setResetPinTarget(null);
      setNewPinInput('');
      flash(lang === 'hi' ? `${updatedName} का पिन बदल गया` : `PIN updated for ${updatedName}`);
      await onReload();
    } catch (err) {
      setResetPinError(err instanceof Error ? err.message : 'PIN reset failed');
    } finally {
      setResetPinBusy(false);
    }
  };

  const handleUnlockUser = async (userId: string) => {
    try {
      await apiJson(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ unlock: true }),
      });
      flash('User unlocked');
      await onReload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unlock failed');
    }
  };

  const handleToggleUser = async (userId: string, currentActive: boolean) => {
    try {
      await apiJson(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !currentActive }),
      });
      await onReload();
      onMasterDataChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleToggleReviewer = async (userId: string, currentValue: boolean, name: string) => {
    setActionError('');
    try {
      await apiJson(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ canReviewOthers: !currentValue }),
      });
      flash(
        !currentValue
          ? lang === 'hi'
            ? `${name} को दूसरों की जाँच का अधिकार दिया गया`
            : `Enabled Review Others for ${name}`
          : lang === 'hi'
            ? `${name} से दूसरों की जाँच का अधिकार हटाया गया`
            : `Disabled Review Others for ${name}`
      );
      await onReload();
      onMasterDataChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleToggleReviewerSalary = async (userId: string, currentValue: boolean, name: string) => {
    setActionError('');
    try {
      await apiJson(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ canReviewSalary: !currentValue }),
      });
      flash(
        !currentValue
          ? lang === 'hi'
            ? `${name} को वेतन देखने का अधिकार दिया गया`
            : `Enabled Salary View for ${name}`
          : lang === 'hi'
            ? `${name} से वेतन देखने का अधिकार हटाया गया`
            : `Disabled Salary View for ${name}`
      );
      await onReload();
      onMasterDataChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleDeleteUser = async (userId: string, name: string) => {
    if (!window.confirm(`Delete supervisor "${name}"?`)) return;
    setActionError('');
    setDisableOffer(null);
    try {
      await apiJson(`/api/admin/users/${userId}`, { method: 'DELETE' });
      flash(`Removed ${name}`);
      await onReload();
      onMasterDataChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setDisableOffer({ kind: 'user', id: userId, name, message: err.message });
        return;
      }
      setActionError(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handleCreateSite = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiJson('/api/admin/sites', {
        method: 'POST',
        body: JSON.stringify({ name: siteName, code: siteCode }),
      });
      setSiteName('');
      setSiteCode('');
      flash('Site created');
      await onReload();
      onMasterDataChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to add site');
    }
  };

  const handleSaveSiteEdit = async (siteId: string) => {
    setActionError('');
    try {
      await apiJson(`/api/admin/sites/${siteId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editSiteName, code: editSiteCode }),
      });
      setEditingSiteId(null);
      flash('Site updated');
      await onReload();
      onMasterDataChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Site update failed');
    }
  };

  const handleToggleSite = async (siteId: string, currentActive: boolean) => {
    try {
      await apiJson(`/api/admin/sites/${siteId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !currentActive }),
      });
      await onReload();
      onMasterDataChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Site update failed');
    }
  };

  const handleDeleteSite = async (siteId: string, name: string) => {
    if (!window.confirm(`Remove site "${name}"?`)) return;
    setActionError('');
    setDisableOffer(null);
    try {
      await apiJson(`/api/admin/sites/${siteId}`, { method: 'DELETE' });
      flash(`Removed site ${name}`);
      await onReload();
      onMasterDataChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setDisableOffer({ kind: 'site', id: siteId, name, message: err.message });
        return;
      }
      setActionError(err instanceof Error ? err.message : 'Remove site failed');
    }
  };

  const handleCreateHead = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiJson('/api/admin/heads', {
        method: 'POST',
        body: JSON.stringify({
          categoryId: headCatId,
          nameEn: headEn,
          nameHi: headHi || headEn,
        }),
      });
      setHeadEn('');
      setHeadHi('');
      flash('Head added');
      await onReload();
      onMasterDataChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to add head');
    }
  };

  const handleDeleteHead = async (headId: string, label: string) => {
    if (!window.confirm(`Remove head "${label}"?`)) return;
    try {
      await apiJson(`/api/admin/heads/${headId}`, { method: 'DELETE' });
      flash(`Removed head ${label}`);
      await onReload();
      onMasterDataChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to remove head');
    }
  };

  const handleSaveLimit = async (e: FormEvent) => {
    e.preventDefault();
    const paise = rupeesToPaise(limitInput);
    if (!paise) {
      setActionError('Enter a valid expense limit in ₹');
      return;
    }
    try {
      await apiJson('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ largeExpenseLimitPaise: paise }),
      });
      flash(`Updated large expense flag limit to ₹${paiseToRupeesInput(paise)}`);
      await onReload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to save limit');
    }
  };

  const now = Date.now();
  const siteMap = new Map((overview?.sites ?? []).map((s) => [s.id, s]));
  const error = actionError || loadError;

  return (
    <div className="space-y-6 pb-12">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
          {loading && !overview
            ? 'Loading management data...'
            : `${overview?.users.length ?? 0} users • ${overview?.sites.length ?? 0} sites • ${overview?.heads.filter((h) => h.isActive).length ?? 0} heads`}
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void onReload()}
          className="min-h-11 px-3.5 rounded-xl bg-white border border-[#E2DFD7] hover:bg-slate-100 text-xs font-bold text-slate-800 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{lang === 'hi' ? 'रिफ्रेश' : 'Refresh'}</span>
        </button>
      </div>

      {disableOffer ? (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-amber-50 border-2 border-amber-400 text-amber-950 text-sm font-bold flex flex-wrap items-center justify-between gap-3"
        >
          <span>{disableOffer.message}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleDisableFromOffer()}
              className="min-h-9 px-3 rounded-lg bg-[#1E293B] hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
            >
              Disable {disableOffer.name} / बंद करें
            </button>
            <button
              type="button"
              onClick={() => setDisableOffer(null)}
              className="min-h-9 px-2.5 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-bold cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      ) : null}
      {error ? (
        <div className="p-3.5 rounded-xl bg-red-50 border-2 border-red-300 text-red-900 text-sm font-bold flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void onReload()}
            className="min-h-9 px-3 rounded-lg bg-red-700 text-white text-xs font-bold cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      ) : null}
      {notice ? (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-900 text-sm font-bold">
          {notice}
        </div>
      ) : null}

      {/* Large Expense Flag Limit Setting */}
      <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
        <h2 className="text-base font-extrabold text-slate-900">{t.largeExpenseLimitTitle}</h2>
        <form onSubmit={handleSaveLimit} className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            inputMode="decimal"
            aria-label={t.largeExpenseLimitTitle}
            value={limitInput}
            onChange={(e) => setLimitInput(e.target.value.replace(/[^0-9.]/g, ''))}
            className="w-40 min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] font-mono-num font-bold text-base"
          />
          <button
            type="submit"
            className="min-h-11 px-4 rounded-xl bg-[#1E293B] text-white text-sm font-bold cursor-pointer"
          >
            {t.saveChanges}
          </button>
        </form>
      </section>

      {/* Supervisors & Daily Work Staff */}
      <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <Users className="w-5 h-5 text-amber-600" />
            {lang === 'hi' ? 'स्टाफ और सुपरवाइज़र (रोल और एक्सेस)' : 'Team, Work Roles & Access'}
          </h2>
        </div>

        {/* Custom Work Role Categories */}
        <form onSubmit={handleCreateWorkRole} className="bg-[#F7F5F0] p-3 rounded-xl border border-[#E2DFD7] space-y-2">
          <div className="text-xs font-bold text-slate-700">
            {lang === 'hi' ? 'काम की श्रेणियाँ (Work Roles):' : 'Work Role Categories:'}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(overview?.workRoles ?? []).map((wr) => (
              <span
                key={wr.id}
                className="px-2.5 py-1 rounded-full bg-white border border-slate-300 text-xs font-bold text-slate-800"
              >
                {wr.name}
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newRoleName}
              onChange={(e) => setNewRoleName(e.target.value)}
              placeholder={lang === 'hi' ? 'नई श्रेणी (जैसे: मुंशी / स्टोरकीपर)' : 'New role (e.g. Munshi / Site Engineer)'}
              className="flex-1 min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-white text-xs"
            />
            <button
              type="submit"
              className="min-h-11 px-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer shrink-0"
            >
              {lang === 'hi' ? '+ जोड़ें' : '+ Add Role'}
            </button>
          </div>
        </form>

        <form onSubmit={handleCreateUser} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 bg-[#F7F5F0] p-3 rounded-xl border border-[#E2DFD7]">
          <input
            type="text"
            required
            placeholder={lang === 'hi' ? 'नाम' : 'Full Name'}
            value={supName}
            onChange={(e) => setSupName(e.target.value)}
            className="min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-white text-sm"
          />
          <input
            type="tel"
            required
            maxLength={10}
            placeholder={lang === 'hi' ? '10 अंकों का मोबाइल' : '10-digit Mobile'}
            value={supPhone}
            onChange={(e) => setSupPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
            className="min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-white text-sm font-mono-num"
          />
          <input
            type="password"
            required
            maxLength={4}
            placeholder={lang === 'hi' ? '4 अंकों का पिन' : '4-digit PIN'}
            value={supPin}
            onChange={(e) => setSupPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
            className="min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-white text-sm font-mono-num"
          />
          <select
            value={supWorkRole}
            onChange={(e) => {
              const nextRole = e.target.value;
              setSupWorkRole(nextRole);
              // Smart default: non-Supervisor roles default to Daily Work only (Owner can still tick Cash!)
              if (nextRole.toLowerCase() === 'supervisor') {
                setSupOpsAccess(true);
                setSupCashAccess(true);
              } else {
                setSupOpsAccess(true);
                setSupCashAccess(false);
              }
            }}
            className="min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-white text-sm font-semibold"
          >
            {(overview?.workRoles ?? [{ id: 'default', name: 'Supervisor', isActive: true }]).map((wr) => (
              <option key={wr.id} value={wr.name}>{wr.name}</option>
            ))}
          </select>

          <div className="sm:col-span-4 flex flex-wrap items-center gap-3 pt-0.5">
            <label className="min-h-10 px-3 rounded-xl bg-white border border-slate-300 text-xs font-bold flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={supOpsAccess}
                onChange={(e) => setSupOpsAccess(e.target.checked)}
                className="w-4 h-4"
              />
              {lang === 'hi' ? 'डेली वर्क एक्सेस (मशीन/माल/हाज़िरी)' : 'Daily Work Access'}
            </label>
            <label className="min-h-10 px-3 rounded-xl bg-white border border-slate-300 text-xs font-bold flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={supCashAccess}
                onChange={(e) => setSupCashAccess(e.target.checked)}
                className="w-4 h-4"
              />
              {lang === 'hi' ? 'कैश बही एक्सेस' : 'Cash Ledger Access'}
            </label>
          </div>

          {overview && overview.sites.length > 0 ? (
            <div className="sm:col-span-4 flex flex-wrap gap-2 pt-1">
              <span className="text-xs font-bold text-slate-600 self-center">Assign Sites:</span>
              {overview.sites.map((site) => {
                const checked = supSites.includes(site.id);
                return (
                <label
                  key={site.id}
                  className={`min-h-11 px-3 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                      checked
                        ? site.isActive
                          ? 'bg-[#1E293B] text-white border-[#1E293B]'
                          : 'bg-red-900 text-white border-red-900'
                        : site.isActive
                          ? 'bg-white border-slate-300'
                          : 'bg-red-50 border-red-200 text-red-800'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSupSites((prev) =>
                          checked ? prev.filter((id) => id !== site.id) : [...prev, site.id]
                        )
                      }
                      className="sr-only"
                    />
                    <span>{site.name}</span>
                    {!site.isActive ? (
                      <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-800 text-[10px] font-bold">
                        {t.inactive}
                      </span>
                    ) : null}
                  </label>
                );
              })}
            </div>
          ) : null}

          <div className="sm:col-span-4 pt-1">
            <button
              type="submit"
              className="w-full sm:w-auto min-h-11 px-5 rounded-xl bg-[#1E293B] text-white text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {lang === 'hi' ? 'व्यक्ति जोड़ें' : 'Add Member'}
            </button>
          </div>
        </form>

        {loading && !overview ? (
          <div className="py-6 text-center text-sm text-slate-500">Loading users...</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {overview?.users.map((u) => {
              const isLocked = Boolean(u.lockedUntil && u.lockedUntil > now);
              const isEditingSites = editingSitesUserId === u.id;
              return (
                <div key={u.id} className="py-3 space-y-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-bold text-slate-900 flex flex-wrap items-center gap-2">
                        <span>{u.name}</span>
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold">
                          {u.role === 'owner'
                            ? lang === 'hi'
                              ? 'विक्रम सर'
                              : 'Vikram sir'
                            : (u.workRole || 'Supervisor')}
                        </span>
                        {u.role === 'supervisor' && u.hasOpsAccess !== false ? (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-bold">
                            {lang === 'hi' ? 'डेली वर्क' : 'Daily Work'}
                          </span>
                        ) : null}
                        {u.role === 'supervisor' && u.hasCashAccess === false ? (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-bold">
                            {lang === 'hi' ? 'बिना कैश' : 'No Cash'}
                          </span>
                        ) : null}
                        {u.role === 'supervisor' && u.canReviewOthers ? (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-900 font-bold">
                            {t.reviewerBadge}
                          </span>
                        ) : null}
                        {u.role === 'supervisor' && u.canReviewOthers && u.canReviewSalary ? (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 font-bold">
                            {t.reviewerSalaryBadge}
                          </span>
                        ) : null}
                        {!u.isActive ? (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-red-100 text-red-800 font-bold">
                            {t.inactive}
                          </span>
                        ) : null}
                        {isLocked ? (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-bold">
                            {t.locked}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-xs text-slate-500 font-mono-num">{u.phone}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {t.lastActiveLabel}:{' '}
                        <span className="font-semibold text-slate-700">
                          {u.lastSeenAt
                            ? new Date(u.lastSeenAt).toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN', {
                                timeZone: 'Asia/Kolkata',
                                day: '2-digit',
                                month: 'short',
                                year: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : t.lastActiveNever}
                        </span>
                      </div>
                      {u.role === 'supervisor' ? (
                        <div className="text-xs mt-1 space-y-1">
                          {u.siteIds.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="text-slate-600">Sites:</span>
                              {u.siteIds.map((id) => {
                                const siteObj = siteMap.get(id);
                                const disabledSite = siteObj && !siteObj.isActive;
                                return (
                                  <span
                                    key={id}
                                    className={`px-1.5 py-0.5 rounded font-medium ${
                                      disabledSite
                                        ? 'bg-red-100 text-red-800 line-through'
                                        : 'bg-slate-100 text-slate-700'
                                    }`}
                                  >
                                    {siteObj?.name ?? id}
                                    {disabledSite ? ` (${t.inactive})` : ''}
                                  </span>
                                );
                              })}
                            </div>
                          ) : (
                            <span className="text-amber-800 font-bold bg-amber-100 px-2 py-0.5 rounded">
                              No sites assigned — tap Assign Sites
                            </span>
                          )}
                        </div>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {u.role === 'supervisor' ? (
                        <>
                          <select
                            aria-label={`Work role for ${u.name}`}
                            value={u.workRole ?? 'Supervisor'}
                            onChange={(e) =>
                              void handleUpdateUserAccess(
                                u.id,
                                { workRole: e.target.value },
                                lang === 'hi' ? `${u.name} का रोल बदला गया` : `Updated role for ${u.name}`
                              )
                            }
                            className="min-h-11 px-2.5 rounded-xl bg-white border border-slate-300 text-xs font-bold"
                          >
                            {(overview?.workRoles ?? [{ id: 'default', name: 'Supervisor', isActive: true }]).map((wr) => (
                              <option key={wr.id} value={wr.name}>{wr.name}</option>
                            ))}
                          </select>
                          <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                            <span className="sr-only">{t.reportsToLabel}</span>
                            <select
                              aria-label={`${t.reportsToLabel} ${u.name}`}
                              value={u.reportsTo ?? ''}
                              onChange={(e) => {
                                const nextReportsTo = e.target.value || null;
                                void handleUpdateUserAccess(
                                  u.id,
                                  { reportsTo: nextReportsTo },
                                  `${t.reportsToUpdated}: ${u.name}`
                                );
                              }}
                              className="min-h-11 max-w-full px-2.5 rounded-xl bg-white border border-slate-300 text-xs font-bold"
                            >
                              <option value="">{t.reportsToLabel}: {t.reportsToOwnerOption}</option>
                              {(overview?.users ?? [])
                                .filter((m) => m.id !== u.id && (m.isActive || m.id === u.reportsTo))
                                .filter((m) => m.role !== 'owner')
                                .map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {t.reportsToLabel}: {m.name}{!m.isActive ? ` (${t.teamChartInactiveBadge})` : ''}
                                  </option>
                                ))}
                            </select>
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              void handleUpdateUserAccess(
                                u.id,
                                { hasOpsAccess: u.hasOpsAccess === false },
                                u.hasOpsAccess === false
                                  ? `${u.name}: Daily Work ON`
                                  : `${u.name}: Daily Work OFF`
                              )
                            }
                            className={`min-h-11 px-3 rounded-xl text-xs font-bold border cursor-pointer ${
                              u.hasOpsAccess !== false
                                ? 'bg-amber-100 border-amber-300 text-amber-950'
                                : 'bg-white border-slate-300 text-slate-500'
                            }`}
                          >
                            {u.hasOpsAccess !== false
                              ? (lang === 'hi' ? 'डेली वर्क: चालू' : 'Daily Work: ON')
                              : (lang === 'hi' ? 'डेली वर्क: बंद' : 'Daily Work: OFF')}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleUpdateUserAccess(
                                u.id,
                                { hasCashAccess: u.hasCashAccess === false },
                                u.hasCashAccess === false
                                  ? `${u.name}: Cash Ledger ON`
                                  : `${u.name}: Cash Ledger OFF`
                              )
                            }
                            className={`min-h-11 px-3 rounded-xl text-xs font-bold border cursor-pointer ${
                              u.hasCashAccess !== false
                                ? 'bg-emerald-100 border-emerald-300 text-emerald-950'
                                : 'bg-white border-slate-300 text-slate-500'
                            }`}
                          >
                            {u.hasCashAccess !== false
                              ? (lang === 'hi' ? 'कैश: चालू' : 'Cash: ON')
                              : (lang === 'hi' ? 'कैश: बंद' : 'Cash: OFF')}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleUpdateUserAccess(
                                u.id,
                                { cashCountsEnabled: u.cashCountStartAt === null || u.cashCountStartAt === undefined },
                                u.cashCountStartAt === null || u.cashCountStartAt === undefined
                                  ? `${t.cashCountsUpdatedOn}: ${u.name}`
                                  : `${t.cashCountsUpdatedOff}: ${u.name}`
                              )
                            }
                            className={`min-h-11 px-3 rounded-xl text-xs font-bold border cursor-pointer ${
                              u.cashCountStartAt !== null && u.cashCountStartAt !== undefined
                                ? 'bg-amber-100 border-amber-300 text-amber-950'
                                : 'bg-white border-slate-300 text-slate-500'
                            }`}
                          >
                            {u.cashCountStartAt !== null && u.cashCountStartAt !== undefined
                              ? t.cashCountsOn
                              : t.cashCountsOff}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleUpdateUserAccess(
                                u.id,
                                { newUi: !u.newUi },
                                u.newUi ? `${t.newUiUpdatedOff}: ${u.name}` : `${t.newUiUpdatedOn}: ${u.name}`
                              )
                            }
                            className={`min-h-11 px-3 rounded-xl text-xs font-bold border cursor-pointer ${
                              u.newUi
                                ? 'bg-indigo-100 border-indigo-300 text-indigo-950'
                                : 'bg-white border-slate-300 text-slate-500'
                            }`}
                          >
                            {u.newUi ? t.newUiOn : t.newUiOff}
                          </button>
                        </>
                      ) : null}
                      {u.role === 'supervisor' && u.hasCashAccess !== false ? (
                        <button
                          type="button"
                          onClick={() =>
                            void handleToggleReviewer(u.id, Boolean(u.canReviewOthers), u.name)
                          }
                          className={`min-h-11 px-3 rounded-xl text-xs font-bold border cursor-pointer ${
                            u.canReviewOthers
                              ? 'bg-indigo-100 hover:bg-indigo-200 border-indigo-300 text-indigo-950'
                              : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-800'
                          }`}
                        >
                          {u.canReviewOthers ? t.reviewerToggleOn : t.reviewerToggleOff}
                        </button>
                      ) : null}
                      {u.role === 'supervisor' && u.canReviewOthers ? (
                        <button
                          type="button"
                          onClick={() =>
                            void handleToggleReviewerSalary(u.id, Boolean(u.canReviewSalary), u.name)
                          }
                          className={`min-h-11 px-3 rounded-xl text-xs font-bold border cursor-pointer ${
                            u.canReviewSalary
                              ? 'bg-emerald-100 hover:bg-emerald-200 border-emerald-300 text-emerald-950'
                              : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-800'
                          }`}
                        >
                          {u.canReviewSalary ? t.reviewerSalaryToggleOn : t.reviewerSalaryToggleOff}
                        </button>
                      ) : null}
                      {u.role === 'supervisor' ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (isEditingSites) {
                              setEditingSitesUserId(null);
                            } else {
                              setEditingSitesUserId(u.id);
                              setEditingSiteIds(u.siteIds);
                            }
                          }}
                          className="min-h-11 px-3 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <MapPin className="w-3.5 h-3.5" />
                          Assign Sites
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNameUserId(u.id);
                          setEditUserName(u.name);
                        }}
                        className="min-h-11 px-3 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        {lang === 'hi' ? 'नाम बदलें' : 'Edit Name'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setResetPinTarget({ id: u.id, name: u.name });
                          setNewPinInput('');
                          setResetPinError('');
                        }}
                        className="min-h-11 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        {t.resetPin}
                      </button>
                      {isLocked ? (
                        <button
                          type="button"
                          onClick={() => void handleUnlockUser(u.id)}
                          className="min-h-11 px-3 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Unlock className="w-3.5 h-3.5" />
                          {t.unlock}
                        </button>
                      ) : null}
                      {u.role !== 'owner' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleToggleUser(u.id, u.isActive)}
                            className="min-h-11 px-3 rounded-xl bg-white border border-slate-300 text-xs font-bold cursor-pointer"
                          >
                            {u.isActive ? 'Disable' : 'Enable'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteUser(u.id, u.name)}
                            aria-label={`Delete ${u.name}`}
                            className="min-h-11 px-3 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        </>
                      ) : null}
                    </div>
                  </div>

                  {editingNameUserId === u.id ? (
                    <div className="bg-[#F7F5F0] border border-[#E2DFD7] rounded-xl p-2.5 flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={editUserName}
                        onChange={(e) => setEditUserName(e.target.value)}
                        aria-label={lang === 'hi' ? 'नया नाम' : 'New display name'}
                        className="flex-1 min-w-40 min-h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveUserName(u.id)}
                        className="min-h-11 px-3 rounded-xl bg-[#047857] text-white text-xs font-bold cursor-pointer"
                      >
                        {lang === 'hi' ? 'सेव करें' : 'Save'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingNameUserId(null)}
                        className="min-h-11 px-3 rounded-xl bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
                      >
                        {t.cancel}
                      </button>
                    </div>
                  ) : null}
                  {isEditingSites && overview ? (
                    <div className="bg-[#F7F5F0] border border-[#E2DFD7] rounded-xl p-3 flex flex-wrap items-center gap-2">
                      {overview.sites.map((site) => {
                        const checked = editingSiteIds.includes(site.id);
                        return (
                          <label
                            key={site.id}
                            className={`min-h-11 px-3 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                              checked
                                ? site.isActive
                                  ? 'bg-[#1E293B] text-white border-[#1E293B]'
                                  : 'bg-red-900 text-white border-red-900'
                                : site.isActive
                                  ? 'bg-white border-slate-300 text-slate-800'
                                  : 'bg-red-50 border-red-200 text-red-800'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setEditingSiteIds((prev) =>
                                  checked ? prev.filter((id) => id !== site.id) : [...prev, site.id]
                                )
                              }
                              className="sr-only"
                            />
                            <span>{site.name}</span>
                            {!site.isActive ? (
                              <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-800 text-[10px] font-bold">
                                {t.inactive}
                              </span>
                            ) : null}
                          </label>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => void handleSaveUserSites(u.id)}
                        className="min-h-11 px-3.5 rounded-xl bg-[#047857] text-white text-xs font-bold cursor-pointer ml-auto"
                      >
                        Save Sites
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Sites & Heads */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-3">
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <Building2 className="w-5 h-5 text-amber-600" />
            {t.sitesTitle}
          </h2>
          <form onSubmit={handleCreateSite} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              required
              placeholder="Site Name"
              value={siteName}
              onChange={(e) => setSiteName(e.target.value)}
              className="flex-1 min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-sm"
            />
            <input
              type="text"
              required
              placeholder="Code (e.g. RPR-1)"
              value={siteCode}
              onChange={(e) => setSiteCode(e.target.value.toUpperCase())}
              className="w-full sm:w-32 min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-sm font-mono-num"
            />
            <button
              type="submit"
              className="min-h-11 px-4 rounded-xl bg-[#1E293B] text-white text-sm font-bold cursor-pointer"
            >
              {t.addSite}
            </button>
          </form>
          <div className="divide-y divide-slate-100 text-sm">
            {overview?.sites.map((s) => {
              const isEditingSite = editingSiteId === s.id;
              return (
                <div key={s.id} className="py-2.5 space-y-2">
                  {isEditingSite ? (
                    <div className="flex flex-wrap items-center gap-2 bg-[#F7F5F0] p-2 rounded-xl border border-[#E2DFD7]">
                      <input
                        type="text"
                        value={editSiteName}
                        onChange={(e) => setEditSiteName(e.target.value)}
                        className="flex-1 min-w-36 min-h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-sm"
                      />
                      <input
                        type="text"
                        value={editSiteCode}
                        onChange={(e) => setEditSiteCode(e.target.value.toUpperCase())}
                        className="w-24 min-h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-num"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveSiteEdit(s.id)}
                        className="min-h-11 px-3 rounded-xl bg-[#047857] text-white text-xs font-bold cursor-pointer"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingSiteId(null)}
                        className="min-h-11 px-3 rounded-xl bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className={`font-bold break-words ${s.isActive ? '' : 'text-slate-500 line-through'}`}>
                          {s.name}
                        </span>
                        <span className="text-xs font-mono-num text-slate-500">({s.code})</span>
                        {!s.isActive ? (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-red-100 text-red-800 font-bold">
                            {t.inactive}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSiteId(s.id);
                            setEditSiteName(s.name);
                            setEditSiteCode(s.code);
                          }}
                          aria-label={`Edit ${s.name}`}
                          className="min-h-11 px-3 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Rename
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleSite(s.id, s.isActive)}
                          className={`min-h-11 px-3 rounded-xl border text-xs font-bold cursor-pointer ${
                            s.isActive
                              ? 'bg-white border-slate-300 text-slate-800'
                              : 'bg-emerald-50 border-emerald-300 text-emerald-800'
                          }`}
                        >
                          {s.isActive ? (lang === 'hi' ? 'बंद करें' : 'Disable') : lang === 'hi' ? 'चालू करें' : 'Enable'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSite(s.id, s.name)}
                          aria-label={`Remove ${s.name}`}
                          className="min-h-11 px-3 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-3">
          <h2 className="text-base font-extrabold text-slate-900">{t.categoriesTitle}</h2>
          <form onSubmit={handleCreateHead} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select
              value={headCatId}
              onChange={(e) => setHeadCatId(e.target.value)}
              className="sm:col-span-2 min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-sm"
            >
              {overview?.categories
                .filter((c) => c.isActive)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {lang === 'hi' ? c.nameHi : c.nameEn}
                  </option>
                ))}
            </select>
            <input
              type="text"
              required
              placeholder="Head Name (English)"
              value={headEn}
              onChange={(e) => setHeadEn(e.target.value)}
              className="min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-sm"
            />
            <input
              type="text"
              placeholder="Head Name (Hindi)"
              value={headHi}
              onChange={(e) => setHeadHi(e.target.value)}
              className="min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-[#F7F5F0] text-sm"
            />
            <button
              type="submit"
              className="sm:col-span-2 min-h-11 px-4 rounded-xl bg-[#1E293B] text-white text-sm font-bold cursor-pointer"
            >
              {t.addHead}
            </button>
          </form>

          {overview ? (
            <div className="flex flex-wrap gap-2 pt-2">
              {overview.heads
                .filter((h) => h.isActive)
                .map((h) => {
                  const label = lang === 'hi' ? h.nameHi : h.nameEn;
                  return (
                    <span
                      key={h.id}
                      className="min-h-11 pl-3 pr-0.5 py-0.5 rounded-xl bg-[#F7F5F0] border border-[#E2DFD7] text-xs font-semibold text-slate-800 inline-flex items-center gap-1"
                    >
                      <span>{label}</span>
                      <button
                        type="button"
                        onClick={() => void handleDeleteHead(h.id, label)}
                        aria-label={`Remove head ${label}`}
                        className="min-h-11 min-w-11 flex items-center justify-center rounded-lg hover:bg-red-100 text-slate-500 hover:text-red-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </span>
                  );
                })}
            </div>
          ) : null}
        </section>
      </div>

      {/* Audit Log Viewer */}
      <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-3">
        <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-amber-600" />
          {t.auditLogTitle}
        </h2>
        <div className="space-y-2 max-h-80 overflow-y-auto text-xs">
          {overview && overview.auditLogs.length === 0 ? (
            <div className="text-slate-500 py-3">No audit events recorded yet.</div>
          ) : (
            overview?.auditLogs.map((log) => (
              <div key={log.id} className="p-2.5 rounded-xl bg-[#F7F5F0] border border-[#E2DFD7]">
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-bold text-slate-800">
                  <span className="break-words min-w-0">
                    {log.actorName} • {log.entityType}.{log.action}
                  </span>
                  <span className="font-mono-num text-[11px] text-slate-500 shrink-0">
                    {new Date(log.createdAt).toLocaleString('en-IN')}
                  </span>
                </div>
                {log.beforeJson ? (
                  <div className="text-slate-600 mt-1 break-all whitespace-pre-wrap line-clamp-3">
                    Before: {log.beforeJson}
                  </div>
                ) : null}
                {log.afterJson ? (
                  <div className="text-slate-700 mt-0.5 break-all whitespace-pre-wrap line-clamp-3">
                    After: {log.afterJson}
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      </section>

      {resetPinTarget ? (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleResetPinSubmit(e)}
            className="w-full max-w-sm max-h-[90dvh] overflow-y-auto bg-white rounded-2xl border-2 border-[#E2DFD7] p-5 space-y-3"
          >
            <h3 className="text-lg font-extrabold text-slate-900">{t.resetPin}</h3>
            <p className="text-sm font-bold text-slate-700">{resetPinTarget.name}</p>
            <div>
              <label htmlFor="reset-pin-input" className="block text-xs font-bold text-slate-700 mb-1">
                {lang === 'hi' ? 'नया 4 अंकों का पिन' : 'New 4-digit PIN'}
              </label>
              <input
                id="reset-pin-input"
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={4}
                autoComplete="new-password"
                value={newPinInput}
                onChange={(e) => {
                  setResetPinError('');
                  setNewPinInput(sanitizeFourDigitPinInput(e.target.value));
                }}
                placeholder="••••"
                className="w-full min-h-12 px-3 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-2xl font-mono-num font-extrabold tracking-[0.4em] text-center"
              />
            </div>
            {resetPinError ? (
              <div role="alert" className="text-xs font-bold text-red-700">
                {resetPinError}
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="submit"
                disabled={resetPinBusy}
                className="flex-1 min-h-11 px-4 rounded-xl bg-[#1E293B] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
              >
                {lang === 'hi' ? 'नया पिन सेव करें' : 'Save New PIN'}
              </button>
              <button
                type="button"
                disabled={resetPinBusy}
                onClick={() => setResetPinTarget(null)}
                className="min-h-11 px-4 rounded-xl bg-slate-100 text-slate-800 text-sm font-bold cursor-pointer"
              >
                {lang === 'hi' ? 'वापस जाएं' : 'Back'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
