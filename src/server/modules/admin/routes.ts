import { Hono } from 'hono';
import { and, asc, desc, eq, gte, lte, type SQL } from 'drizzle-orm';
import type { AppEnv } from '../../types';
import {
  auditLogs,
  categories,
  heads,
  sites,
  supervisorSites,
  transactions,
  users,
} from '../../db/schema';
import {
  CreateCategorySchema,
  CreateHeadSchema,
  CreateSiteSchema,
  CreateUserSchema,
  ResetPinSchema,
  UpdateUserSchema,
} from '../../../shared/schemas';
import { hashPin } from '../../lib/crypto';
import { recordAudit } from '../../lib/audit';
import { requireOwner } from '../../middleware/auth';

export const adminRoutes = new Hono<AppEnv>();
adminRoutes.use('*', requireOwner);

function csvCell(value: string | number | null | undefined): string {
  let str = String(value ?? '');
  // Prevent CSV formula injection in Excel
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

adminRoutes.get('/overview', async (c) => {
  const db = c.get('db');

  const [userRows, assignmentRows, siteRows, catRows, headRows, logs] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        phone: users.phone,
        role: users.role,
        failedAttempts: users.failedAttempts,
        lockedUntil: users.lockedUntil,
        isActive: users.isActive,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(asc(users.role), asc(users.name)),
    db.select().from(supervisorSites),
    db.select().from(sites).orderBy(asc(sites.name)),
    db.select().from(categories).orderBy(asc(categories.sortOrder)),
    db.select().from(heads).orderBy(asc(heads.sortOrder)),
    db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(100),
  ]);

  const userNameMap = new Map(userRows.map((u) => [u.id, u.name]));
  const siteMap = new Map<string, string[]>();
  for (const row of assignmentRows) {
    const arr = siteMap.get(row.supervisorId) ?? [];
    arr.push(row.siteId);
    siteMap.set(row.supervisorId, arr);
  }

  return c.json({
    users: userRows.map((u) => ({
      ...u,
      siteIds: siteMap.get(u.id) ?? [],
    })),
    sites: siteRows,
    categories: catRows,
    heads: headRows,
    auditLogs: logs.map((l) => ({
      ...l,
      actorName: userNameMap.get(l.actorId) ?? l.actorId,
    })),
  });
});

adminRoutes.post('/users', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const body = await c.req.json().catch(() => null);
  const parsed = CreateUserSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid user input' }, 400);
  }

  const input = parsed.data;
  const dup = await db.select({ id: users.id }).from(users).where(eq(users.phone, input.phone)).limit(1);
  if (dup[0]) {
    return c.json({ error: 'A user with this mobile number already exists' }, 409);
  }

  const { hash, salt } = await hashPin(input.pin);
  const id = `usr_${crypto.randomUUID()}`;
  const now = Date.now();

  await db.insert(users).values({
    id,
    name: input.name,
    phone: input.phone,
    pinHash: hash,
    pinSalt: salt,
    role: input.role,
    failedAttempts: 0,
    isActive: true,
    createdAt: now,
  });

  if (input.siteIds.length > 0) {
    await db.insert(supervisorSites).values(
      input.siteIds.map((siteId) => ({ supervisorId: id, siteId }))
    );
  }

  await recordAudit(db, {
    entityType: 'user',
    entityId: id,
    actorId: actor.id,
    action: 'create',
    after: { id, name: input.name, phone: input.phone, role: input.role, siteIds: input.siteIds },
  });

  return c.json({ id }, 201);
});

adminRoutes.patch('/users/:id', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = UpdateUserSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, 400);
  }

  const existing = await db.select().from(users).where(eq(users.id, id)).limit(1);
  if (!existing[0]) return c.json({ error: 'User not found' }, 404);

  const input = parsed.data;
  const userUpdates = {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    ...(input.unlock ? { failedAttempts: 0, lockedUntil: null } : {}),
  };
  if (Object.keys(userUpdates).length > 0) {
    await db.update(users).set(userUpdates).where(eq(users.id, id));
  }

  if (input.siteIds !== undefined) {
    await db.delete(supervisorSites).where(eq(supervisorSites.supervisorId, id));
    if (input.siteIds.length > 0) {
      await db.insert(supervisorSites).values(
        input.siteIds.map((siteId) => ({ supervisorId: id, siteId }))
      );
    }
  }

  await recordAudit(db, {
    entityType: 'user',
    entityId: id,
    actorId: actor.id,
    action: input.unlock ? 'unlock' : 'update',
    after: input,
  });

  return c.json({ ok: true });
});

adminRoutes.post('/users/:id/reset-pin', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = ResetPinSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid PIN' }, 400);
  }

  const existing = await db.select({ id: users.id }).from(users).where(eq(users.id, id)).limit(1);
  if (!existing[0]) return c.json({ error: 'User not found' }, 404);

  const { hash, salt } = await hashPin(parsed.data.pin);
  await db
    .update(users)
    .set({ pinHash: hash, pinSalt: salt, failedAttempts: 0, lockedUntil: null })
    .where(eq(users.id, id));

  await recordAudit(db, {
    entityType: 'user',
    entityId: id,
    actorId: actor.id,
    action: 'pin_reset',
  });

  return c.json({ ok: true });
});

adminRoutes.delete('/users/:id', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');

  if (id === actor.id) {
    return c.json({ error: 'Cannot delete your own account' }, 400);
  }

  const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
  const existing = rows[0];
  if (!existing) return c.json({ error: 'User not found' }, 404);
  if (existing.role === 'owner') {
    return c.json({ error: 'Cannot delete an Owner account' }, 403);
  }

  const [hasTxn, hasLog] = await Promise.all([
    db.select({ id: transactions.id }).from(transactions).where(eq(transactions.supervisorId, id)).limit(1),
    db.select({ id: auditLogs.id }).from(auditLogs).where(eq(auditLogs.actorId, id)).limit(1),
  ]);
  if (hasTxn[0] || hasLog[0]) {
    return c.json(
      { error: 'Supervisor has existing records; use Disable instead to preserve audit history' },
      409
    );
  }

  await db.delete(supervisorSites).where(eq(supervisorSites.supervisorId, id));
  await db.delete(users).where(eq(users.id, id));

  await recordAudit(db, {
    entityType: 'user',
    entityId: id,
    actorId: actor.id,
    action: 'delete',
    before: { id: existing.id, name: existing.name, phone: existing.phone, role: existing.role },
  });

  return c.json({ ok: true });
});

adminRoutes.post('/sites', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const body = await c.req.json().catch(() => null);
  const parsed = CreateSiteSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid site' }, 400);
  }

  const dup = await db.select({ id: sites.id }).from(sites).where(eq(sites.code, parsed.data.code)).limit(1);
  if (dup[0]) return c.json({ error: 'Site code already exists' }, 409);

  const id = `site_${crypto.randomUUID()}`;
  await db.insert(sites).values({
    id,
    name: parsed.data.name,
    code: parsed.data.code,
    isActive: true,
    createdAt: Date.now(),
  });

  await recordAudit(db, {
    entityType: 'site',
    entityId: id,
    actorId: actor.id,
    action: 'create',
    after: parsed.data,
  });

  return c.json({ id }, 201);
});

adminRoutes.patch('/sites/:id', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  const body = (await c.req.json().catch(() => null)) as { isActive?: boolean; name?: string } | null;
  if (!body) return c.json({ error: 'Invalid body' }, 400);

  const siteUpdates = {
    ...(typeof body.isActive === 'boolean' ? { isActive: body.isActive } : {}),
    ...(typeof body.name === 'string' && body.name.trim() ? { name: body.name.trim() } : {}),
  };
  if (Object.keys(siteUpdates).length === 0) {
    return c.json({ error: 'No fields to update' }, 400);
  }
  await db.update(sites).set(siteUpdates).where(eq(sites.id, id));

  await recordAudit(db, {
    entityType: 'site',
    entityId: id,
    actorId: actor.id,
    action: 'update',
    after: body,
  });

  return c.json({ ok: true });
});

adminRoutes.delete('/sites/:id', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');

  const rows = await db.select().from(sites).where(eq(sites.id, id)).limit(1);
  const existing = rows[0];
  if (!existing) return c.json({ error: 'Site not found' }, 404);

  const hasTxn = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(eq(transactions.siteId, id))
    .limit(1);
  if (hasTxn[0]) {
    return c.json(
      { error: 'Site has existing transactions; mark it Disabled instead to preserve audit history' },
      409
    );
  }

  await db.delete(supervisorSites).where(eq(supervisorSites.siteId, id));
  await db.delete(sites).where(eq(sites.id, id));

  await recordAudit(db, {
    entityType: 'site',
    entityId: id,
    actorId: actor.id,
    action: 'delete',
    before: { id: existing.id, name: existing.name, code: existing.code },
  });

  return c.json({ ok: true });
});

adminRoutes.post('/categories', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const body = await c.req.json().catch(() => null);
  const parsed = CreateCategorySchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid category' }, 400);

  const id = `cat_${crypto.randomUUID()}`;
  await db.insert(categories).values({ id, ...parsed.data, isActive: true });
  await recordAudit(db, { entityType: 'category', entityId: id, actorId: actor.id, action: 'create', after: parsed.data });
  return c.json({ id }, 201);
});

adminRoutes.post('/heads', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const body = await c.req.json().catch(() => null);
  const parsed = CreateHeadSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid head' }, 400);

  const id = `hd_${crypto.randomUUID()}`;
  await db.insert(heads).values({ id, ...parsed.data, isActive: true });
  await recordAudit(db, { entityType: 'head', entityId: id, actorId: actor.id, action: 'create', after: parsed.data });
  return c.json({ id }, 201);
});

adminRoutes.get('/export.csv', async (c) => {
  const db = c.get('db');
  const query = c.req.query();
  const conditions: SQL[] = [];
  if (query.siteId) conditions.push(eq(transactions.siteId, query.siteId));
  if (query.supervisorId) conditions.push(eq(transactions.supervisorId, query.supervisorId));
  if (query.type === 'received' || query.type === 'paid') {
    conditions.push(eq(transactions.type, query.type));
  }
  if (query.from) conditions.push(gte(transactions.txnDate, query.from));
  if (query.to) conditions.push(lte(transactions.txnDate, query.to));

  const [rows, userRows, siteRows, catRows, headRows] = await Promise.all([
    db
      .select()
      .from(transactions)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(transactions.txnDate), desc(transactions.createdAt)),
    db.select({ id: users.id, name: users.name }).from(users),
    db.select({ id: sites.id, name: sites.name, code: sites.code }).from(sites),
    db.select().from(categories),
    db.select().from(heads),
  ]);

  const userMap = new Map(userRows.map((u) => [u.id, u.name]));
  const siteMap = new Map(siteRows.map((s) => [s.id, `${s.name} (${s.code})`]));
  const catMap = new Map(catRows.map((cat) => [cat.id, cat.nameEn]));
  const headMap = new Map(headRows.map((h) => [h.id, h.nameEn]));

  const headers = [
    'Date',
    'Supervisor',
    'Site',
    'Type',
    'Received (INR)',
    'Paid Out (INR)',
    'Mode',
    'Category',
    'Head',
    'Details',
    'Has Receipt',
    'Transaction ID',
  ];

  const lines = [headers.map(csvCell).join(',')];
  for (const tx of rows) {
    const rupees = (tx.amountPaise / 100).toFixed(2);
    lines.push(
      [
        tx.txnDate,
        userMap.get(tx.supervisorId) ?? tx.supervisorId,
        siteMap.get(tx.siteId) ?? tx.siteId,
        tx.type.toUpperCase(),
        tx.type === 'received' ? rupees : '0.00',
        tx.type === 'paid' ? rupees : '0.00',
        tx.mode.toUpperCase(),
        catMap.get(tx.categoryId) ?? tx.categoryId,
        headMap.get(tx.headId) ?? tx.headId,
        tx.details,
        tx.receiptKey ? 'Yes' : 'No',
        tx.id,
      ]
        .map(csvCell)
        .join(',')
    );
  }

  // UTF-8 BOM so Excel renders Hindi & symbols cleanly
  const csv = `\uFEFF${lines.join('\r\n')}`;
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="vkinfratec-ledger.csv"',
    },
  });
});
