export interface OrgChartMember {
  id: string;
  name: string;
  role: 'owner' | 'supervisor';
  workRole: string | null;
  isReviewer: boolean;
  isActive: boolean;
  reportsTo: string | null;
  siteNames: string[];
}

export interface OrgTreeNode {
  member: OrgChartMember;
  children: OrgTreeNode[];
}

export function buildOrgTree(
  members: OrgChartMember[],
  options: { showInactive?: boolean } = {}
): OrgTreeNode[] {
  if (members.length === 0) return [];
  const showInactive = options.showInactive ?? false;

  const byId = new Map<string, OrgChartMember>(members.map((m) => [m.id, m]));
  const owners = members
    .filter((m) => m.role === 'owner')
    .sort((a, b) => a.name.localeCompare(b.name));
  const primaryOwnerId = owners[0]?.id ?? null;

  const childrenMap = new Map<string, OrgChartMember[]>();
  for (const m of members) {
    if (m.role === 'owner') continue;
    let parentId = m.reportsTo && byId.has(m.reportsTo) && m.reportsTo !== m.id ? m.reportsTo : primaryOwnerId;
    if (!parentId) continue;
    const list = childrenMap.get(parentId) ?? [];
    list.push(m);
    childrenMap.set(parentId, list);
  }
  for (const list of childrenMap.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }

  const buildNode = (member: OrgChartMember, ancestry: Set<string>): OrgTreeNode | null => {
    if (ancestry.has(member.id)) return null;
    const nextAncestry = new Set(ancestry);
    nextAncestry.add(member.id);

    const rawKids = childrenMap.get(member.id) ?? [];
    const builtKids: OrgTreeNode[] = [];
    for (const k of rawKids) {
      const node = buildNode(k, nextAncestry);
      if (node) builtKids.push(node);
    }

    // Keep inactive managers visible as greyed anchors whenever they still have visible descendants
    if (!showInactive && !member.isActive && member.role !== 'owner' && builtKids.length === 0) {
      return null;
    }

    return { member, children: builtKids };
  };

  if (owners.length > 0) {
    const roots: OrgTreeNode[] = [];
    for (const o of owners) {
      const n = buildNode(o, new Set());
      if (n) roots.push(n);
    }
    return roots;
  }

  // Fallback when no owner row exists in payload: top-level members with no valid parent
  const fallbackRoots = members
    .filter((m) => !m.reportsTo || !byId.has(m.reportsTo))
    .sort((a, b) => a.name.localeCompare(b.name));
  return fallbackRoots
    .map((m) => buildNode(m, new Set()))
    .filter((n): n is OrgTreeNode => n !== null);
}
