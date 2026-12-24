import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index';
import { auditLogs, supervisorSites, users } from '../src/server/db/schema';
import { hashPin } from '../src/server/lib/crypto';
import type { AppDatabase, EnvBindings } from '../src/server/types';
import { buildOrgTree, type OrgChartMember } from '../src/shared/orgChart';
import { createMemoryPg, createMemoryStorage } from './pg-shim';
import { seedTestFixtures, TEST_OWNER, TEST_SITE, TEST_SUPERVISOR } from './fixtures';

describe('Team chart (org tree, reportsTo, permissions, audit)', () => {
  let pg: PGlite;
  let db: AppDatabase;
  let env: EnvBindings;
  const app = createApp();

  beforeEach(async () => {
    const mem = await createMemoryPg();
    pg = mem.client;
    db = mem.db;
    env = {
      DB: db,
      STORAGE: createMemoryStorage(),
      SESSION_SECRET: 'test-org-chart-secret-at-least-32-chars!',
    };
    await seedTestFixtures(db);
  });

  afterEach(async () => {
    await pg.close();
  });

  async function login(phone: string, pin: string) {
    const res = await app.request(
      'https://vkinfratec.com/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, pin }),
      },
      env
    );
    expect(res.status).toBe(200);
    return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
  }

  async function createSup(id: string, name: string, phone: string, opts?: { canReviewOthers?: boolean; isActive?: boolean }) {
    const cred = await hashPin('5678');
    await db.insert(users).values({
      id,
      name,
      phone,
      pinHash: cred.hash,
      pinSalt: cred.salt,
      role: 'supervisor',
      workRole: 'Supervisor',
      canReviewOthers: opts?.canReviewOthers ?? false,
      canReviewSalary: true, // ensure org-chart NEVER leaks this even when true in DB
      hasOpsAccess: true,
      hasCashAccess: true,
      isActive: opts?.isActive ?? true,
      createdAt: Date.now(),
    });
    await db.insert(supervisorSites).values({ supervisorId: id, siteId: TEST_SITE.id });
    return { id, phone, pin: '5678' };
  }

  it('allows Owner to set and clear reportsTo with audit before/after, and rejects self, unknown, inactive, owner-parent, and loops', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const supA = await createSup('usr_a', 'Alice Manager', '9000000011');
    const supB = await createSup('usr_b', 'Bob Lead', '9000000012');
    const supC = await createSup('usr_c', 'Carol Staff', '9000000013');
    const supInactive = await createSup('usr_off', 'Old Manager', '9000000014', { isActive: false });

    // Owner cannot report to someone else
    const ownerPatch = await app.request(
      `/api/admin/users/${TEST_OWNER.id}`,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reportsTo: supA.id }) },
      env
    );
    expect(ownerPatch.status).toBe(400);

    // Self-reference rejected
    const selfPatch = await app.request(
      `/api/admin/users/${supA.id}`,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reportsTo: supA.id }) },
      env
    );
    expect(selfPatch.status).toBe(400);

    // Unknown manager rejected
    const unknownPatch = await app.request(
      `/api/admin/users/${supA.id}`,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reportsTo: 'usr_does_not_exist' }) },
      env
    );
    expect(unknownPatch.status).toBe(400);

    // Inactive manager rejected
    const inactivePatch = await app.request(
      `/api/admin/users/${supA.id}`,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reportsTo: supInactive.id }) },
      env
    );
    expect(inactivePatch.status).toBe(400);

    // Valid chain: Owner -> A -> B -> C
    expect((await app.request(`/api/admin/users/${supA.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reportsTo: TEST_OWNER.id }) }, env)).status).toBe(200);
    expect((await app.request(`/api/admin/users/${supB.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reportsTo: supA.id }) }, env)).status).toBe(200);
    expect((await app.request(`/api/admin/users/${supC.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reportsTo: supB.id }) }, env)).status).toBe(200);

    // 2-node loop rejected: A -> B while B -> A
    expect((await app.request(`/api/admin/users/${supA.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reportsTo: supB.id }) }, env)).status).toBe(400);

    // 3-node loop rejected: A -> C while C -> B -> A
    expect((await app.request(`/api/admin/users/${supA.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reportsTo: supC.id }) }, env)).status).toBe(400);

    // Clear reportsTo (null means directly under Owner)
    expect((await app.request(`/api/admin/users/${supB.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reportsTo: null }) }, env)).status).toBe(200);

    // Verify audit entries record before & after reportsTo
    const logs = await db.select().from(auditLogs).where(eq(auditLogs.entityId, supB.id));
    const parsed = logs.map((l) => ({
      before: l.beforeJson ? JSON.parse(l.beforeJson) : null,
      after: l.afterJson ? JSON.parse(l.afterJson) : null,
    }));
    expect(parsed.some((p) => p.before?.reportsTo === null && p.after?.reportsTo === supA.id)).toBe(true);
    expect(parsed.some((p) => p.before?.reportsTo === supA.id && p.after?.reportsTo === null)).toBe(true);
  });

  it('enforces org-chart privacy and access control, instant revocation, and keeps team attached when manager is disabled', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const normalCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const reviewer = await createSup('usr_rev', 'Viewer Sup', '9000000021', { canReviewOthers: true });
    const reviewerCookie = await login(reviewer.phone, reviewer.pin);
    const member = await createSup('usr_mem', 'Field Sup', '9000000022');

    // Attach Field Sup under Viewer Sup
    await app.request(`/api/admin/users/${member.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reportsTo: reviewer.id }) }, env);

    // Signed out -> 401
    expect((await app.request('/api/admin/org-chart', {}, env)).status).toBe(401);

    // Normal supervisor -> 403
    expect((await app.request('/api/admin/org-chart', { headers: { Cookie: normalCookie } }, env)).status).toBe(403);

    // Reviewer can read org-chart (200) but CANNOT write reportsTo (403)
    const revRes = await app.request('/api/admin/org-chart', { headers: { Cookie: reviewerCookie } }, env);
    expect(revRes.status).toBe(200);
    const bodyText = await revRes.text();
    const body = JSON.parse(bodyText) as { members: OrgChartMember[] };
    expect(body.members.length).toBeGreaterThanOrEqual(3);

    // Verify zero sensitive fields leaked anywhere in JSON
    expect(bodyText).not.toMatch(/phone|pinHash|pinSalt|canReviewSalary|salary|balance|audit|lockedUntil|failedAttempts/i);
    expect(bodyText).not.toContain(TEST_OWNER.phone);
    expect(bodyText).not.toContain(reviewer.phone);

    // Verify site names present
    const fieldRow = body.members.find((m) => m.id === member.id)!;
    expect(fieldRow.reportsTo).toBe(reviewer.id);
    expect(fieldRow.siteNames).toContain(TEST_SITE.name);

    // Reviewer cannot mutate reportsTo
    expect((await app.request(`/api/admin/users/${member.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: reviewerCookie }, body: JSON.stringify({ reportsTo: null }) }, env)).status).toBe(403);

    // Disabling reviewer keeps Field Sup attached and revokes access immediately on same session
    expect((await app.request(`/api/admin/users/${reviewer.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ canReviewOthers: false }) }, env)).status).toBe(200);
    expect((await app.request('/api/admin/org-chart', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);

    // Disable reviewer user altogether -> team stays attached and shows manager inactive
    expect((await app.request(`/api/admin/users/${reviewer.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ isActive: false }) }, env)).status).toBe(200);
    const ownerRes = await app.request('/api/admin/org-chart', { headers: { Cookie: ownerCookie } }, env);
    expect(ownerRes.status).toBe(200);
    const ownerBody = (await ownerRes.json()) as { members: OrgChartMember[] };
    expect(ownerBody.members.find((m) => m.id === reviewer.id)?.isActive).toBe(false);
    expect(ownerBody.members.find((m) => m.id === member.id)?.reportsTo).toBe(reviewer.id);
  });

  it('builds a 3-level tree, keeps reports attached under disabled manager, and handles empty team', () => {
    expect(buildOrgTree([], { showInactive: true })).toEqual([]);
    expect(buildOrgTree([], { showInactive: false })).toEqual([]);

    const members: OrgChartMember[] = [
      { id: 'o1', name: 'Vikram sir', role: 'owner', workRole: null, isReviewer: false, isActive: true, reportsTo: null, siteNames: [] },
      { id: 'm1', name: 'Manager A', role: 'supervisor', workRole: 'Manager', isReviewer: true, isActive: false, reportsTo: 'o1', siteNames: ['Site 1'] },
      { id: 's1', name: 'Sub B', role: 'supervisor', workRole: 'Supervisor', isReviewer: false, isActive: true, reportsTo: 'm1', siteNames: ['Site 1', 'Site 2'] },
      { id: 's2', name: 'Orphan C', role: 'supervisor', workRole: 'Storekeeper', isReviewer: false, isActive: true, reportsTo: null, siteNames: [] },
    ];

    const fullTree = buildOrgTree(members, { showInactive: true });
    expect(fullTree).toHaveLength(1);
    expect(fullTree[0]!.member.id).toBe('o1');
    expect(fullTree[0]!.children.map((c) => c.member.id)).toEqual(['m1', 's2']);
    expect(fullTree[0]!.children[0]!.children.map((c) => c.member.id)).toEqual(['s1']);

    // When hiding inactive, disabled manager still acts as greyed anchor if it has active reports
    const activeTree = buildOrgTree(members, { showInactive: false });
    expect(activeTree[0]!.children.map((c) => c.member.id)).toEqual(['m1', 's2']);
    expect(activeTree[0]!.children[0]!.member.isActive).toBe(false);
    expect(activeTree[0]!.children[0]!.children.map((c) => c.member.id)).toEqual(['s1']);
  });
});
