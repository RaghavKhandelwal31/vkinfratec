import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw, Users } from 'lucide-react';
import type { Dict } from '@shared/i18n';
import { buildOrgTree, type OrgChartMember, type OrgTreeNode } from '@shared/orgChart';
import { ApiError, apiJson, type OrgChartResponse } from '../lib/api';

interface TeamChartPanelProps {
  t: Dict;
  onAccessRevoked?: () => void;
}

export function TeamChartPanel({ t, onAccessRevoked }: TeamChartPanelProps) {
  const [members, setMembers] = useState<OrgChartMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showDisabled, setShowDisabled] = useState(false);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [expandedDetailIds, setExpandedDetailIds] = useState<Set<string>>(() => new Set());

  const loadChart = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiJson<OrgChartResponse>('/api/admin/org-chart');
      setMembers(res.members);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403 && onAccessRevoked) {
        onAccessRevoked();
        return;
      }
      setError(err instanceof Error ? err.message : t.teamChartLoadError);
    } finally {
      setLoading(false);
    }
  }, [onAccessRevoked, t.teamChartLoadError]);

  useEffect(() => {
    void loadChart();
  }, [loadChart]);

  const tree = useMemo(
    () => buildOrgTree(members, { showInactive: showDisabled }),
    [members, showDisabled]
  );

  const nonOwnerCount = useMemo(
    () => members.filter((m) => m.role !== 'owner' && (showDisabled || m.isActive)).length,
    [members, showDisabled]
  );

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleDetail = (id: string) => {
    setExpandedDetailIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderNode = (node: OrgTreeNode, depth: number) => {
    const { member, children } = node;
    const isCollapsed = collapsedIds.has(member.id);
    const isDetailOpen = expandedDetailIds.has(member.id);
    const hasChildren = children.length > 0;
    const roleLabel =
      member.role === 'owner'
        ? t.teamChartRoleOwner
        : member.workRole || t.teamChartRoleSupervisor;
    // Cap visual nesting on narrow 320px screens so cards never overflow horizontally
    const visualIndent = depth > 0 && depth <= 4;

    return (
      <div
        key={member.id}
        className={visualIndent ? 'pl-3 sm:pl-5 border-l-2 border-slate-300 ml-2.5 sm:ml-4 mt-2' : 'mt-2'}
      >
        <div
          className={`rounded-2xl border-2 transition-colors ${
            member.role === 'owner'
              ? 'bg-[#1E293B] border-[#1E293B] text-white'
              : !member.isActive
                ? 'bg-slate-100 border-slate-300 text-slate-500'
                : 'bg-white border-[#E2DFD7] text-slate-900'
          }`}
        >
          <div className="flex items-stretch gap-1">
            {hasChildren ? (
              <button
                type="button"
                aria-label={member.name}
                aria-expanded={!isCollapsed}
                onClick={() => toggleCollapse(member.id)}
                className={`min-h-11 min-w-11 px-2 flex items-center justify-center rounded-l-2xl cursor-pointer shrink-0 ${
                  member.role === 'owner'
                    ? 'hover:bg-slate-700 text-slate-200'
                    : 'hover:bg-slate-100 text-slate-600'
                }`}
              >
                {isCollapsed ? (
                  <ChevronRight className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => toggleDetail(member.id)}
              aria-expanded={isDetailOpen}
              className={`flex-1 min-w-0 min-h-11 text-left py-2.5 pr-3 flex flex-col justify-center cursor-pointer ${
                hasChildren ? 'pl-1' : 'pl-3'
              }`}
            >
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="font-bold text-sm break-words">{member.name}</span>
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-bold whitespace-nowrap ${
                    member.role === 'owner'
                      ? 'bg-amber-400 text-slate-900'
                      : !member.isActive
                        ? 'bg-slate-200 text-slate-600'
                        : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {roleLabel}
                </span>
                {member.isReviewer ? (
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-indigo-100 text-indigo-900 whitespace-nowrap">
                    {t.teamChartViewerBadge}
                  </span>
                ) : null}
                {!member.isActive ? (
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-red-100 text-red-800 whitespace-nowrap">
                    {t.teamChartInactiveBadge}
                  </span>
                ) : null}
              </div>

              {member.role !== 'owner' && member.siteNames.length > 0 ? (
                <div
                  className={`text-[11px] mt-1 break-words ${
                    !member.isActive ? 'text-slate-500' : 'text-slate-600'
                  }`}
                >
                  {member.siteNames.join(', ')}
                </div>
              ) : null}
            </button>
          </div>

          {isDetailOpen ? (
            <div
              className={`px-3 pb-3 pt-2 border-t text-xs space-y-1 ${
                member.role === 'owner'
                  ? 'border-slate-700 text-slate-200'
                  : 'border-slate-200 text-slate-700'
              }`}
            >
              <div>
                <span className="font-bold">{t.teamChartDirectReports}: </span>
                <span className="font-mono-num">{children.length}</span>
              </div>
              {member.role !== 'owner' ? (
                <div className="break-words">
                  <span className="font-bold">{t.teamChartSitesLabel}: </span>
                  <span>
                    {member.siteNames.length > 0
                      ? member.siteNames.join(', ')
                      : t.teamChartNoSites}
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {hasChildren && !isCollapsed ? (
          <div>{children.map((child) => renderNode(child, depth + 1))}</div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="space-y-3 pb-10">
      <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <Users className="w-5 h-5 text-amber-600 shrink-0" />
              <span className="break-words">{t.teamChartTitle}</span>
            </h1>
            <p className="text-xs text-slate-600 mt-0.5 break-words">{t.teamChartSubtitle}</p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadChart()}
            className="min-h-11 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-800 flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t.teamChartRetry}</span>
          </button>
        </div>

        <label className="min-h-11 px-3 rounded-xl bg-[#FAF9F6] border border-[#E2DFD7] inline-flex items-center gap-2.5 text-xs font-bold text-slate-800 cursor-pointer">
          <input
            type="checkbox"
            checked={showDisabled}
            onChange={(e) => setShowDisabled(e.target.checked)}
            className="w-4 h-4 accent-[#1E293B]"
          />
          <span>{t.teamChartShowDisabled}</span>
        </label>
      </div>

      {error ? (
        <div
          role="alert"
          className="p-3.5 rounded-2xl bg-red-50 border-2 border-red-300 text-red-900 text-sm font-bold flex flex-wrap items-center justify-between gap-2"
        >
          <span className="break-words">{error || t.teamChartLoadError}</span>
          <button
            type="button"
            onClick={() => void loadChart()}
            className="min-h-11 px-4 rounded-xl bg-red-700 text-white text-xs font-bold cursor-pointer shrink-0"
          >
            {t.teamChartRetry}
          </button>
        </div>
      ) : null}

      {loading && members.length === 0 ? (
        <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-6 text-center text-sm font-semibold text-slate-600">
          {t.teamChartTitle}...
        </div>
      ) : tree.length === 0 ? (
        <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-6 text-center text-sm font-semibold text-slate-600">
          {t.teamChartEmpty}
        </div>
      ) : (
        <div className="space-y-1">
          {tree.map((root) => renderNode(root, 0))}
          {nonOwnerCount === 0 ? (
            <div className="mt-2 bg-white border border-dashed border-slate-300 rounded-2xl p-4 text-center text-xs font-semibold text-slate-600">
              {t.teamChartNoDirectReports}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
