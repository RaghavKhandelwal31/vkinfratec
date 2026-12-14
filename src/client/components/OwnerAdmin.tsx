import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Building2,
  KeyRound,
  MapPin,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
  Users,
} from 'lucide-react';
import type { Dict, Lang } from '@shared/i18n';
import { apiJson, type CategoryItem, type HeadItem, type SiteItem } from '../lib/api';

interface AdminOverview {
  users: Array<{
    id: string;
    name: string;
    phone: string;
    role: 'owner' | 'supervisor';
    failedAttempts: number;
    lockedUntil: number | null;
    isActive: boolean;
    siteIds: string[];
  }>;
  sites: SiteItem[];
  categories: CategoryItem[];
  heads: HeadItem[];
  auditLogs: Array<{
    id: string;
    entityType: string;
    entityId: string;
    actorId: string;
    actorName: string;
    action: string;
    beforeJson: string | null;
    afterJson: string | null;
    createdAt: number;
  }>;
}

interface OwnerAdminProps {
  lang: Lang;
  t: Dict;
  onMasterDataChanged: () => void;
}

export function OwnerAdmin({ lang, t, onMasterDataChanged }: OwnerAdminProps) {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // New Supervisor form
  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supPin, setSupPin] = useState('');
  const [supSites, setSupSites] = useState<string[]>([]);

  // Inline site assignment editor for existing supervisors
  const [editingSitesUserId, setEditingSitesUserId] = useState<string | null>(null);
  const [editingSiteIds, setEditingSiteIds] = useState<string[]>([]);

  // New Site form
  const [siteName, setSiteName] = useState('');
  const [siteCode, setSiteCode] = useState('');

  // New Head form
  const [headCatId, setHeadCatId] = useState('');
  const [headEn, setHeadEn] = useState('');
  const [headHi, setHeadHi] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiJson<AdminOverview>('/api/admin/overview');
      setOverview(data);
      setHeadCatId((prev) => prev || data.categories[0]?.id || '');
      setSupSites((prev) =>
        prev.length > 0 ? prev : data.sites.filter((s) => s.isActive).map((s) => s.id)
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin overview');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const flash = (msg: string) => {
    setNotice(msg);
    setError('');
  };

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiJson('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: supName,
          phone: supPhone,
          pin: supPin,
          role: 'supervisor',
          siteIds: supSites,
        }),
      });
      setSupName('');
      setSupPhone('');
      setSupPin('');
      flash('Supervisor added');
      await load();
      onMasterDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add supervisor');
    }
  };

  const handleSaveUserSites = async (userId: string) => {
    setError('');
    try {
      await apiJson(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ siteIds: editingSiteIds }),
      });
      setEditingSitesUserId(null);
      flash('Assigned sites updated');
      await load();
      onMasterDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update sites');
    }
  };

  const handleResetPin = async (userId: string) => {
    const newPin = window.prompt('Enter new 4-digit PIN:');
    if (!newPin) return;
    try {
      await apiJson(`/api/admin/users/${userId}/reset-pin`, {
        method: 'POST',
        body: JSON.stringify({ pin: newPin }),
      });
      flash('PIN updated');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PIN reset failed');
    }
  };

  const handleUnlockUser = async (userId: string) => {
    try {
      await apiJson(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ unlock: true }),
      });
      flash('User unlocked');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unlock failed');
    }
  };

  const handleToggleUser = async (userId: string, currentActive: boolean) => {
    try {
      await apiJson(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !currentActive }),
      });
      await load();
      onMasterDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleDeleteUser = async (userId: string, name: string) => {
    if (!window.confirm(`Delete supervisor "${name}"?`)) return;
    setError('');
    try {
      await apiJson(`/api/admin/users/${userId}`, { method: 'DELETE' });
      flash(`Removed ${name}`);
      await load();
      onMasterDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handleDeleteSite = async (siteId: string, name: string) => {
    if (!window.confirm(`Remove site "${name}"?`)) return;
    setError('');
    try {
      await apiJson(`/api/admin/sites/${siteId}`, { method: 'DELETE' });
      flash(`Removed site ${name}`);
      await load();
      onMasterDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Remove site failed');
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
      await load();
      onMasterDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add site');
    }
  };

  const handleToggleSite = async (siteId: string, currentActive: boolean) => {
    try {
      await apiJson(`/api/admin/sites/${siteId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !currentActive }),
      });
      await load();
      onMasterDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Site update failed');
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
      await load();
      onMasterDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add head');
    }
  };

  const now = Date.now();
  const siteMap = new Map((overview?.sites ?? []).map((s) => [s.id, s]));

  return (
    <div className="space-y-6 pb-12">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
          {loading ? 'Loading management data...' : `${overview?.users.length ?? 0} users • ${overview?.sites.length ?? 0} sites • ${overview?.heads.filter((h) => h.isActive).length ?? 0} heads`}
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void load()}
          className="min-h-10 px-3 rounded-xl bg-white border border-[#E2DFD7] hover:bg-slate-100 text-xs font-bold text-slate-800 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {error ? (
        <div className="p-3.5 rounded-xl bg-red-50 border-2 border-red-300 text-red-900 text-sm font-bold flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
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

      {/* Supervisors */}
      <section className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-4">
        <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
          <Users className="w-5 h-5 text-amber-600" />
          {t.supervisorsTitle}
        </h2>

        <form onSubmit={handleCreateUser} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 bg-[#F7F5F0] p-3 rounded-xl border border-[#E2DFD7]">
          <input
            type="text"
            required
            placeholder="Supervisor Name"
            value={supName}
            onChange={(e) => setSupName(e.target.value)}
            className="min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-white text-sm"
          />
          <input
            type="tel"
            required
            maxLength={10}
            placeholder="10-digit Mobile"
            value={supPhone}
            onChange={(e) => setSupPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
            className="min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-white text-sm font-mono-num"
          />
          <input
            type="password"
            required
            maxLength={4}
            placeholder="4-digit PIN"
            value={supPin}
            onChange={(e) => setSupPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
            className="min-h-11 px-3 rounded-xl border border-[#E2DFD7] bg-white text-sm font-mono-num"
          />
          <button
            type="submit"
            className="min-h-11 px-4 rounded-xl bg-[#1E293B] text-white text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {t.addSupervisor}
          </button>

          {overview && overview.sites.length > 0 ? (
            <div className="sm:col-span-4 flex flex-wrap gap-2 pt-1">
              <span className="text-xs font-bold text-slate-600 self-center">Assign Sites:</span>
              {overview.sites.map((site) => {
                const checked = supSites.includes(site.id);
                return (
                  <label
                    key={site.id}
                    className={`min-h-9 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                      checked ? 'bg-[#1E293B] text-white border-[#1E293B]' : 'bg-white border-slate-300'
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
                    {site.name}
                  </label>
                );
              })}
            </div>
          ) : null}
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
                        <span className="text-[11px] uppercase px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold">
                          {u.role}
                        </span>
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
                      {u.role === 'supervisor' ? (
                        <div className="text-xs mt-1">
                          {u.siteIds.length > 0 ? (
                            <span className="text-slate-600">
                              Sites: {u.siteIds.map((id) => siteMap.get(id)?.name ?? id).join(', ')}
                            </span>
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
                          className="min-h-10 px-3 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <MapPin className="w-3.5 h-3.5" />
                          Assign Sites
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => void handleResetPin(u.id)}
                        className="min-h-10 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        {t.resetPin}
                      </button>
                      {isLocked ? (
                        <button
                          type="button"
                          onClick={() => void handleUnlockUser(u.id)}
                          className="min-h-10 px-3 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-bold flex items-center gap-1 cursor-pointer"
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
                            className="min-h-10 px-3 rounded-xl bg-white border border-slate-300 text-xs font-bold cursor-pointer"
                          >
                            {u.isActive ? 'Disable' : 'Enable'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteUser(u.id, u.name)}
                            aria-label={`Delete ${u.name}`}
                            className="min-h-10 px-3 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        </>
                      ) : null}
                    </div>
                  </div>

                  {isEditingSites && overview ? (
                    <div className="bg-[#F7F5F0] border border-[#E2DFD7] rounded-xl p-3 flex flex-wrap items-center gap-2">
                      {overview.sites.map((site) => {
                        const checked = editingSiteIds.includes(site.id);
                        return (
                          <label
                            key={site.id}
                            className={`min-h-9 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                              checked
                                ? 'bg-[#1E293B] text-white border-[#1E293B]'
                                : 'bg-white border-slate-300 text-slate-800'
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
                            {site.name}
                          </label>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => void handleSaveUserSites(u.id)}
                        className="min-h-9 px-3 rounded-lg bg-[#047857] text-white text-xs font-bold cursor-pointer ml-auto"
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
            {overview?.sites.map((s) => (
              <div key={s.id} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <span className="font-bold">{s.name}</span>{' '}
                  <span className="text-xs font-mono-num text-slate-500">({s.code})</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleToggleSite(s.id, s.isActive)}
                    className={`min-h-9 px-2.5 rounded-lg border text-xs font-bold cursor-pointer ${
                      s.isActive
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : 'bg-red-50 border-red-300 text-red-800'
                    }`}
                  >
                    {s.isActive ? t.active : t.inactive}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteSite(s.id, s.name)}
                    aria-label={`Remove ${s.name}`}
                    className="min-h-9 px-2.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove
                  </button>
                </div>
              </div>
            ))}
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
            <div className="flex flex-wrap gap-1.5 pt-2 max-h-48 overflow-y-auto">
              {overview.heads
                .filter((h) => h.isActive)
                .map((h) => (
                  <span
                    key={h.id}
                    className="px-2.5 py-1 rounded-lg bg-[#F7F5F0] border border-[#E2DFD7] text-xs font-semibold text-slate-800"
                  >
                    {lang === 'hi' ? h.nameHi : h.nameEn}
                  </span>
                ))}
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
                <div className="flex justify-between font-bold text-slate-800">
                  <span>
                    {log.actorName} • {log.entityType}.{log.action}
                  </span>
                  <span className="font-mono-num text-slate-500">
                    {new Date(log.createdAt).toLocaleString('en-IN')}
                  </span>
                </div>
                {log.beforeJson ? (
                  <div className="text-slate-600 mt-1 truncate">Before: {log.beforeJson}</div>
                ) : null}
                {log.afterJson ? (
                  <div className="text-slate-700 truncate">After: {log.afterJson}</div>
                ) : null}
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
