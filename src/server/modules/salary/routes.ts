import { Hono } from 'hono';
import { and, asc, desc, eq, isNotNull, isNull, ne } from 'drizzle-orm';
import type { AppEnv } from '../../types';
import { salaryPayees, salaryPayments, sites, users } from '../../db/schema';
import {
  CancelSalaryPaymentSchema,
  CreateSalaryPayeeSchema,
  CreateSalaryPaymentSchema,
  UpdateSalaryPayeeSchema,
} from '../../../shared/schemas';
import { canViewSalary, requireAuth, requireOwner, requireOwnerOrSalaryReviewer } from '../../middleware/auth';
import { insertAuditOnce, recordAudit, recordReviewerAccessOnce } from '../../lib/audit';
import { csvCell } from '../../lib/csv';
import {
  contentAddressedKey,
  putObjectOnce,
  readImageFromRequest,
  validateImageBytes,
} from '../../lib/uploads';
import {
  createOnce,
  findPriorUse,
  IDEMPOTENCY_CONFLICT_BODY,
  INVALID_IDEMPOTENCY_KEY_BODY,
  readIdempotencyKey,
} from '../../lib/idempotency';
import { computeSalarySummaries } from './helpers';

export const salaryRoutes = new Hono<AppEnv>();
salaryRoutes.use('*', requireAuth);

// --- Payee Management (Owner only) ---

salaryRoutes.get('/payees', requireOwnerOrSalaryReviewer, async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  if (actor.role === 'supervisor' && actor.canReviewOthers) {
    await recordReviewerAccessOnce(db, {
      actorId: actor.id,
      entityType: 'salary_payee',
      entityId: 'list',
      action: 'reviewer_view',
      item: { view: 'salary_payees' },
    });
  }
  const [payees, allUsers, allPayments] = await Promise.all([
    db.select().from(salaryPayees).orderBy(asc(salaryPayees.name)),
    db
      .select({ id: users.id, name: users.name, role: users.role, isActive: users.isActive })
      .from(users)
      .orderBy(asc(users.name)),
    db
      .select({
        payeeId: salaryPayments.payeeId,
        month: salaryPayments.month,
        kind: salaryPayments.kind,
        amountPaise: salaryPayments.amountPaise,
        cancelledAt: salaryPayments.cancelledAt,
      })
      .from(salaryPayments),
  ]);

  const userNameMap = new Map(allUsers.map((u) => [u.id, u.name]));
  const { advanceBalances } = computeSalarySummaries(payees, allPayments);
  const balanceMap = new Map(advanceBalances.map((b) => [b.payeeId, b]));

  return c.json({
    payees: payees.map((p) => ({
      ...p,
      linkedUserName: p.linkedUserId ? (userNameMap.get(p.linkedUserId) ?? p.linkedUserId) : null,
      advanceBalancePaise: balanceMap.get(p.id)?.currentAdvanceBalancePaise ?? 0,
      totalSalaryPaidPaise: balanceMap.get(p.id)?.totalSalaryPaidPaise ?? 0,
    })),
    appUsers: allUsers.filter((u) => u.isActive),
  });
});

salaryRoutes.post('/payees', requireOwner, async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const keyRes = readIdempotencyKey(c);
  if (!keyRes.ok) return c.json(INVALID_IDEMPOTENCY_KEY_BODY, 400);
  const replayPayee = async (payeeId: string) => {
    const saved = (await db.select().from(salaryPayees).where(eq(salaryPayees.id, payeeId)).limit(1))[0];
    return saved ? c.json({ payee: saved, idempotent: true }, 200) : c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  };
  const prior = await findPriorUse(db, keyRes.key, actor.id, 'salary_payee.create');
  if (prior.kind === 'conflict') return c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  if (prior.kind === 'replay') return replayPayee(prior.entityId);

  const body = await c.req.json().catch(() => null);
  const parsed = CreateSalaryPayeeSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid payee input' }, 400);
  }

  const input = parsed.data;
  const linkedUserId = input.linkedUserId || null;

  if (linkedUserId) {
    const [uRow, dupRow] = await Promise.all([
      db
        .select({ id: users.id, isActive: users.isActive })
        .from(users)
        .where(eq(users.id, linkedUserId))
        .limit(1),
      db
        .select({ id: salaryPayees.id })
        .from(salaryPayees)
        .where(eq(salaryPayees.linkedUserId, linkedUserId))
        .limit(1),
    ]);
    if (!uRow[0] || !uRow[0].isActive) {
      return c.json({ error: 'Selected active app user not found' }, 400);
    }
    if (dupRow[0]) {
      return c.json({ error: 'Selected app user is already linked to another payee' }, 409);
    }
  }

  const now = Date.now();
  const id = `pay_${crypto.randomUUID()}`;
  const record = {
    id,
    name: input.name,
    linkedUserId,
    isActive: true,
    note: input.note,
    createdAt: now,
    updatedAt: now,
  };

  const outcome = await createOnce(
    db,
    { key: keyRes.key, actorId: actor.id, scope: 'salary_payee.create', entityId: id, now },
    async (trx) => {
      await trx.insert(salaryPayees).values(record);
      await recordAudit(trx, {
        entityType: 'salary_payee',
        entityId: id,
        actorId: actor.id,
        action: 'create',
        after: record,
      });
    }
  );
  if (outcome.kind === 'conflict') return c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  if (outcome.kind === 'replay') return replayPayee(outcome.entityId);

  return c.json({ payee: record }, 201);
});

salaryRoutes.patch('/payees/:id', requireOwner, async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id') ?? '';
  const body = await c.req.json().catch(() => null);
  const parsed = UpdateSalaryPayeeSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid payee update' }, 400);
  }

  const existing = (await db.select().from(salaryPayees).where(eq(salaryPayees.id, id)).limit(1))[0];
  if (!existing) return c.json({ error: 'Payee not found' }, 404);

  const input = parsed.data;
  const nextLinkedUserId = input.linkedUserId === undefined ? existing.linkedUserId : input.linkedUserId || null;
  if (nextLinkedUserId && nextLinkedUserId !== existing.linkedUserId) {
    const [uRow, dupRow] = await Promise.all([
      db
        .select({ id: users.id, isActive: users.isActive })
        .from(users)
        .where(eq(users.id, nextLinkedUserId))
        .limit(1),
      db
        .select({ id: salaryPayees.id })
        .from(salaryPayees)
        .where(and(eq(salaryPayees.linkedUserId, nextLinkedUserId), ne(salaryPayees.id, id)))
        .limit(1),
    ]);
    if (!uRow[0] || !uRow[0].isActive) {
      return c.json({ error: 'Selected active app user not found' }, 400);
    }
    if (dupRow[0]) {
      return c.json({ error: 'Selected app user is already linked to another payee' }, 409);
    }
  }

  const now = Date.now();
  const updated = {
    ...existing,
    name: input.name ?? existing.name,
    linkedUserId: nextLinkedUserId,
    isActive: input.isActive ?? existing.isActive,
    note: input.note ?? existing.note,
    updatedAt: now,
  };

  await db
    .update(salaryPayees)
    .set({
      name: updated.name,
      linkedUserId: updated.linkedUserId,
      isActive: updated.isActive,
      note: updated.note,
      updatedAt: now,
    })
    .where(eq(salaryPayees.id, id));

  await recordAudit(db, {
    entityType: 'salary_payee',
    entityId: id,
    actorId: actor.id,
    action: 'update',
    before: existing,
    after: updated,
  });

  return c.json({ payee: updated });
});

// --- Owner Register, Payment Creation, Cancellation, Mismatch Ack, CSV Export ---

salaryRoutes.get('/payments', requireOwnerOrSalaryReviewer, async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const monthFilter = c.req.query('month')?.trim() || '';
  const payeeFilter = c.req.query('payeeId')?.trim() || '';
  if (actor.role === 'supervisor' && actor.canReviewOthers) {
    const scopeKey = monthFilter || payeeFilter ? `list:${monthFilter}:${payeeFilter}` : 'list';
    await recordReviewerAccessOnce(db, {
      actorId: actor.id,
      entityType: 'salary_payment',
      entityId: scopeKey,
      action: 'reviewer_view',
      item: { view: 'salary_payments', month: monthFilter || null, payeeId: payeeFilter || null },
    });
  }

  const [payeesList, allRows, allUsers, allSites] = await Promise.all([
    db.select().from(salaryPayees).orderBy(asc(salaryPayees.name)),
    db.select().from(salaryPayments).orderBy(desc(salaryPayments.paymentDate), desc(salaryPayments.createdAt)),
    db.select({ id: users.id, name: users.name }).from(users),
    db.select({ id: sites.id, name: sites.name, code: sites.code }).from(sites),
  ]);

  const payeeMap = new Map(payeesList.map((p) => [p.id, p]));
  const userNameMap = new Map(allUsers.map((u) => [u.id, u.name]));
  const siteMap = new Map(allSites.map((s) => [s.id, s]));

  const filtered = allRows.filter((row) => {
    if (monthFilter && row.month !== monthFilter) return false;
    if (payeeFilter && row.payeeId !== payeeFilter) return false;
    return true;
  });

  const { monthlySummary, advanceBalances } = computeSalarySummaries(
    payeesList,
    payeeFilter ? allRows.filter((r) => r.payeeId === payeeFilter) : allRows
  );
  const filteredMonthlySummary = monthFilter
    ? monthlySummary.filter((m) => m.month === monthFilter)
    : monthlySummary;

  return c.json({
    payments: filtered.map((p) => {
      const payee = payeeMap.get(p.payeeId);
      const site = p.siteId ? siteMap.get(p.siteId) : undefined;
      return {
        ...p,
        payeeName: payee?.name ?? p.payeeId,
        payeeHasAccount: Boolean(payee?.linkedUserId),
        courierName: p.courierSupervisorId
          ? (userNameMap.get(p.courierSupervisorId) ?? p.courierSupervisorId)
          : null,
        siteName: site?.name ?? null,
        siteCode: site?.code ?? null,
        cancelledByName: p.cancelledBy ? (userNameMap.get(p.cancelledBy) ?? p.cancelledBy) : null,
      };
    }),
    monthlySummary: filteredMonthlySummary,
    advanceBalances,
  });
});

salaryRoutes.post('/payments', requireOwner, async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const keyRes = readIdempotencyKey(c);
  if (!keyRes.ok) return c.json(INVALID_IDEMPOTENCY_KEY_BODY, 400);
  const replayPayment = async (paymentId: string) => {
    const saved = (await db.select().from(salaryPayments).where(eq(salaryPayments.id, paymentId)).limit(1))[0];
    return saved ? c.json({ payment: saved, idempotent: true }, 200) : c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  };
  const prior = await findPriorUse(db, keyRes.key, actor.id, 'salary_payment.create');
  if (prior.kind === 'conflict') return c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  if (prior.kind === 'replay') return replayPayment(prior.entityId);

  const body = await c.req.json().catch(() => null);
  const parsed = CreateSalaryPaymentSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid salary payment input' }, 400);
  }

  const input = parsed.data;
  const siteId = input.siteId || null;
  const courierId = input.method === 'cash_courier' ? (input.courierSupervisorId || null) : null;

  const [payeeRow, courierRow, siteRow] = await Promise.all([
    db.select().from(salaryPayees).where(eq(salaryPayees.id, input.payeeId)).limit(1),
    courierId
      ? db
          .select({ id: users.id, role: users.role, isActive: users.isActive })
          .from(users)
          .where(eq(users.id, courierId))
          .limit(1)
      : Promise.resolve([]),
    siteId
      ? db.select({ id: sites.id }).from(sites).where(eq(sites.id, siteId)).limit(1)
      : Promise.resolve([]),
  ]);

  if (!payeeRow[0] || !payeeRow[0].isActive) {
    return c.json({ error: 'Selected active salary payee not found' }, 400);
  }
  if (courierId && (!courierRow[0] || !courierRow[0].isActive || courierRow[0].role !== 'supervisor')) {
    return c.json({ error: 'Selected active courier supervisor not found' }, 400);
  }
  if (siteId && !siteRow[0]) {
    return c.json({ error: 'Selected site not found' }, 400);
  }

  const now = Date.now();
  const id = `sal_${crypto.randomUUID()}`;
  const effectiveMethod = input.kind === 'recovery' ? 'recovery' : input.method;

  const record = {
    id,
    payeeId: input.payeeId,
    month: input.month,
    kind: input.kind,
    method: effectiveMethod as 'direct_bank' | 'cash_courier' | 'recovery',
    amountPaise: input.amountPaise,
    paymentDate: input.paymentDate,
    note: input.note,
    siteId,
    proofPhotoKey: null,
    createdBy: actor.id,
    courierSupervisorId: courierId,
    courierConfirmedAt: null,
    courierConfirmedBy: null,
    courierDepositedAt: null,
    courierDepositedBy: null,
    depositedAmountPaise: null,
    depositSlipKey: null,
    depositMismatchFlag: false,
    mismatchResolvedAt: null,
    mismatchResolvedBy: null,
    payeeConfirmedAt: null,
    payeeConfirmedBy: null,
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
    createdAt: now,
    updatedAt: now,
  };

  const outcome = await createOnce(
    db,
    { key: keyRes.key, actorId: actor.id, scope: 'salary_payment.create', entityId: id, now },
    async (trx) => {
      await trx.insert(salaryPayments).values(record);
      await recordAudit(trx, {
        entityType: 'salary_payment',
        entityId: id,
        actorId: actor.id,
        action: 'create',
        after: record,
      });
    }
  );
  if (outcome.kind === 'conflict') return c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  if (outcome.kind === 'replay') return replayPayment(outcome.entityId);

  return c.json({ payment: record }, 201);
});

salaryRoutes.put('/payments/:id/proof', requireOwner, async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id') ?? '';

  const existing = (await db.select().from(salaryPayments).where(eq(salaryPayments.id, id)).limit(1))[0];
  if (!existing) return c.json({ error: 'Salary payment not found' }, 404);
  if (existing.cancelledAt) return c.json({ error: 'Cancelled salary payment cannot be modified' }, 409);

  // Accepts a raw image body or a multipart form with a `file` field (the current Salary screen sends a form)
  const image = await readImageFromRequest(c, 'Proof');
  if (!image.ok) {
    return c.json({ error: image.error }, 400);
  }

  const proofPhotoKey = await contentAddressedKey(
    `salary-proofs/${existing.month}/${existing.id}`,
    image.bytes,
    image.ext
  );
  if (existing.proofPhotoKey === proofPhotoKey) {
    return c.json({ proofPhotoKey, idempotent: true });
  }
  if (existing.proofPhotoKey) {
    return c.json({ error: 'Proof photo already attached' }, 409);
  }
  await putObjectOnce(c.get('storage'), proofPhotoKey, image.bytes, image.contentType);

  const now = Date.now();
  const updated = await db
    .update(salaryPayments)
    .set({ proofPhotoKey, updatedAt: now })
    .where(and(eq(salaryPayments.id, id), isNull(salaryPayments.proofPhotoKey)))
    .returning({ id: salaryPayments.id });
  if (!updated[0]) {
    return c.json({ error: 'Proof photo already attached' }, 409);
  }

  await recordAudit(db, {
    entityType: 'salary_payment',
    entityId: id,
    actorId: actor.id,
    action: 'proof_upload',
    after: { proofPhotoKey },
  });

  return c.json({ proofPhotoKey });
});

salaryRoutes.patch('/payments/:id', (c) => {
  return c.json({ error: 'Salary payments cannot be edited; Vikram sir may cancel with a reason' }, 403);
});

salaryRoutes.delete('/payments/:id', (c) => {
  return c.json({ error: 'Salary payments cannot be deleted; Vikram sir may cancel with a reason' }, 403);
});

salaryRoutes.post('/payments/:id/cancel', requireOwner, async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id') ?? '';
  const body = await c.req.json().catch(() => null);
  const parsed = CancelSalaryPaymentSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Cancellation reason required' }, 400);
  }

  const existing = (await db.select().from(salaryPayments).where(eq(salaryPayments.id, id)).limit(1))[0];
  if (!existing) return c.json({ error: 'Salary payment not found' }, 404);
  if (existing.cancelledAt) {
    return c.json({ ok: true, idempotent: true, payment: existing });
  }

  const now = Date.now();
  const reason = parsed.data.reason;
  const updated = {
    ...existing,
    cancelledAt: now,
    cancelledBy: actor.id,
    cancelReason: reason,
    updatedAt: now,
  };

  await db.transaction(async (trx) => {
    await trx
      .update(salaryPayments)
      .set({
        cancelledAt: now,
        cancelledBy: actor.id,
        cancelReason: reason,
        updatedAt: now,
      })
      .where(and(eq(salaryPayments.id, id), isNull(salaryPayments.cancelledAt)));

    await insertAuditOnce(trx, {
      entityType: 'salary_payment',
      entityId: id,
      actorId: actor.id,
      action: 'cancel',
      before: existing,
      after: updated,
      now,
    });
  });

  const fresh = (await db.select().from(salaryPayments).where(eq(salaryPayments.id, id)).limit(1))[0] ?? updated;
  return c.json({ ok: true, idempotent: false, payment: fresh });
});

salaryRoutes.post('/payments/:id/resolve-mismatch', requireOwner, async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id') ?? '';

  const existing = (await db.select().from(salaryPayments).where(eq(salaryPayments.id, id)).limit(1))[0];
  if (!existing) return c.json({ error: 'Salary payment not found' }, 404);
  if (existing.cancelledAt) return c.json({ error: 'Cancelled payment cannot be resolved' }, 409);
  if (!existing.depositMismatchFlag) return c.json({ error: 'No mismatch on this payment' }, 400);
  if (existing.mismatchResolvedAt) {
    return c.json({ ok: true, idempotent: true, payment: existing });
  }

  const now = Date.now();
  const updated = {
    ...existing,
    mismatchResolvedAt: now,
    mismatchResolvedBy: actor.id,
    updatedAt: now,
  };

  await db.transaction(async (trx) => {
    await trx
      .update(salaryPayments)
      .set({
        mismatchResolvedAt: now,
        mismatchResolvedBy: actor.id,
        updatedAt: now,
      })
      .where(and(eq(salaryPayments.id, id), isNull(salaryPayments.mismatchResolvedAt)));

    await insertAuditOnce(trx, {
      entityType: 'salary_payment',
      entityId: id,
      actorId: actor.id,
      action: 'mismatch_ack',
      before: existing,
      after: updated,
      now,
    });
  });

  return c.json({ ok: true, idempotent: false, payment: updated });
});

// Same people who can open the salary register (Vikram sir, or a Viewer with Salary view on)
salaryRoutes.get('/export.csv', requireOwnerOrSalaryReviewer, async (c) => {
  const db = c.get('db');
  const monthFilter = c.req.query('month')?.trim() || '';
  const payeeFilter = c.req.query('payeeId')?.trim() || '';

  const [payeesList, allRows, allUsers, allSites] = await Promise.all([
    db.select().from(salaryPayees),
    db.select().from(salaryPayments).orderBy(desc(salaryPayments.paymentDate), desc(salaryPayments.createdAt)),
    db.select({ id: users.id, name: users.name }).from(users),
    db.select({ id: sites.id, name: sites.name }).from(sites),
  ]);

  const payeeMap = new Map(payeesList.map((p) => [p.id, p.name]));
  const userMap = new Map(allUsers.map((u) => [u.id, u.name]));
  const siteMap = new Map(allSites.map((s) => [s.id, s.name]));

  const rows = allRows.filter((r) => {
    if (monthFilter && r.month !== monthFilter) return false;
    if (payeeFilter && r.payeeId !== payeeFilter) return false;
    return true;
  });

  const headers = [
    'Payment Date',
    'Month',
    'Payee',
    'Kind',
    'Method',
    'Amount (INR)',
    'Courier',
    'Deposited (INR)',
    'Mismatch',
    'Payee Confirmed',
    'Site',
    'Note',
    'Status',
    'Cancel Reason',
    'Payment ID',
  ];

  const lines = [headers.map(csvCell).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.paymentDate,
        r.month,
        payeeMap.get(r.payeeId) ?? r.payeeId,
        r.kind.toUpperCase(),
        r.method.toUpperCase(),
        (r.amountPaise / 100).toFixed(2),
        r.courierSupervisorId ? (userMap.get(r.courierSupervisorId) ?? r.courierSupervisorId) : '',
        r.depositedAmountPaise !== null ? (r.depositedAmountPaise / 100).toFixed(2) : '',
        r.depositMismatchFlag ? 'YES' : 'NO',
        r.payeeConfirmedAt ? 'YES' : r.method === 'cash_courier' ? 'PENDING' : 'N/A',
        r.siteId ? (siteMap.get(r.siteId) ?? r.siteId) : '',
        r.note,
        r.cancelledAt ? 'CANCELLED' : 'ACTIVE',
        r.cancelReason ?? '',
        r.id,
      ]
        .map(csvCell)
        .join(',')
    );
  }

  // UTF-8 BOM so Excel shows Hindi payee names correctly (same as the ledger export)
  return new Response(`\uFEFF${lines.join('\r\n')}`, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="vk-salary-${monthFilter || 'all'}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
});

// --- Courier Supervisor Endpoints (strictly minimal projection: payee name & amount only) ---

salaryRoutes.get('/courier-jobs', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');

  const [rows, payeesList] = await Promise.all([
    db
      .select({
        id: salaryPayments.id,
        payeeId: salaryPayments.payeeId,
        amountPaise: salaryPayments.amountPaise,
        paymentDate: salaryPayments.paymentDate,
        courierConfirmedAt: salaryPayments.courierConfirmedAt,
        courierDepositedAt: salaryPayments.courierDepositedAt,
        depositedAmountPaise: salaryPayments.depositedAmountPaise,
        depositMismatchFlag: salaryPayments.depositMismatchFlag,
        depositSlipKey: salaryPayments.depositSlipKey,
        cancelledAt: salaryPayments.cancelledAt,
        cancelReason: salaryPayments.cancelReason,
        createdAt: salaryPayments.createdAt,
      })
      .from(salaryPayments)
      .where(
        and(
          eq(salaryPayments.method, 'cash_courier'),
          eq(salaryPayments.courierSupervisorId, user.id)
        )
      )
      .orderBy(desc(salaryPayments.createdAt)),
    db.select({ id: salaryPayees.id, name: salaryPayees.name }).from(salaryPayees),
  ]);

  const payeeNameMap = new Map(payeesList.map((p) => [p.id, p.name]));

  // Strictly return ONLY payee name, amount, and courier workflow state (no month, kind, note, balance, or site)
  return c.json({
    jobs: rows.map((r) => ({
      id: r.id,
      payeeName: payeeNameMap.get(r.payeeId) ?? 'Worker',
      amountPaise: r.amountPaise,
      paymentDate: r.paymentDate,
      courierConfirmedAt: r.courierConfirmedAt,
      courierDepositedAt: r.courierDepositedAt,
      depositedAmountPaise: r.depositedAmountPaise,
      depositMismatchFlag: Boolean(r.depositMismatchFlag),
      hasDepositSlip: Boolean(r.depositSlipKey),
      cancelledAt: r.cancelledAt,
      cancelReason: r.cancelReason,
    })),
  });
});

salaryRoutes.post('/payments/:id/courier-confirm', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id') ?? '';

  const existing = (await db.select().from(salaryPayments).where(eq(salaryPayments.id, id)).limit(1))[0];
  if (!existing) return c.json({ error: 'Salary payment not found' }, 404);
  if (existing.courierSupervisorId !== user.id) {
    return c.json({ error: 'Only the assigned courier supervisor can confirm receipt' }, 403);
  }
  if (existing.method !== 'cash_courier') {
    return c.json({ error: 'Only cash courier payments require courier confirmation' }, 409);
  }
  if (existing.cancelledAt) {
    return c.json({ error: 'Cancelled salary payment cannot be confirmed' }, 409);
  }
  if (existing.courierConfirmedAt) {
    return c.json({ ok: true, idempotent: true, payment: existing });
  }

  const now = Date.now();
  const won = await db.transaction(async (trx) => {
    const updatedRows = await trx
      .update(salaryPayments)
      .set({
        courierConfirmedAt: now,
        courierConfirmedBy: user.id,
        updatedAt: now,
      })
      .where(
        and(
          eq(salaryPayments.id, id),
          eq(salaryPayments.courierSupervisorId, user.id),
          isNull(salaryPayments.cancelledAt),
          isNull(salaryPayments.courierConfirmedAt)
        )
      )
      .returning();

    await insertAuditOnce(trx, {
      entityType: 'salary_payment',
      entityId: id,
      actorId: user.id,
      action: 'courier_confirm',
      before: existing,
      after: { ...existing, courierConfirmedAt: now, courierConfirmedBy: user.id, updatedAt: now },
      now,
    });
    return updatedRows.length > 0;
  });

  const fresh = (await db.select().from(salaryPayments).where(eq(salaryPayments.id, id)).limit(1))[0] ?? existing;
  return c.json({ ok: true, idempotent: !won, payment: fresh });
});

salaryRoutes.post('/payments/:id/courier-deposit', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id') ?? '';

  const existing = (await db.select().from(salaryPayments).where(eq(salaryPayments.id, id)).limit(1))[0];
  if (!existing) return c.json({ error: 'Salary payment not found' }, 404);
  if (existing.courierSupervisorId !== user.id) {
    return c.json({ error: 'Only the assigned courier supervisor can deposit this salary cash' }, 403);
  }
  if (existing.method !== 'cash_courier' || existing.cancelledAt) {
    return c.json({ error: 'Salary payment is not active for cash deposit' }, 409);
  }
  if (!existing.courierConfirmedAt) {
    return c.json({ error: 'Confirm receipt of salary cash before marking deposited' }, 409);
  }

  const formData = await c.req.formData().catch(() => null);
  if (!formData) {
    return c.json({ error: 'Deposit slip photo and deposited amount are required' }, 400);
  }

  const rawAmount = formData.get('depositedAmountPaise');
  const depositedAmountPaise = Number(rawAmount);
  if (!Number.isSafeInteger(depositedAmountPaise) || depositedAmountPaise <= 0 || depositedAmountPaise > 1_000_000_000) {
    return c.json({ error: 'Enter a valid deposited amount' }, 400);
  }

  const fileEntry = formData.get('file');
  if (!fileEntry || typeof fileEntry === 'string') {
    return c.json({ error: 'Deposit slip photo is required' }, 400);
  }

  const image = validateImageBytes(fileEntry.type || '', await fileEntry.arrayBuffer(), 'Deposit slip');
  if (!image.ok) {
    return c.json({ error: image.error }, 400);
  }

  const depositSlipKey = await contentAddressedKey(
    `salary-slips/${existing.month}/${existing.id}`,
    image.bytes,
    image.ext
  );
  if (existing.courierDepositedAt) {
    // A retry of the same deposit (same slip and amount) succeeds without changing anything
    if (existing.depositSlipKey === depositSlipKey && existing.depositedAmountPaise === depositedAmountPaise) {
      return c.json({ ok: true, idempotent: true, payment: existing });
    }
    return c.json({ error: 'Deposit already recorded' }, 409);
  }
  await putObjectOnce(c.get('storage'), depositSlipKey, image.bytes, image.contentType);

  const now = Date.now();
  const isMismatch = depositedAmountPaise !== existing.amountPaise;
  const updated = {
    ...existing,
    courierDepositedAt: now,
    courierDepositedBy: user.id,
    depositedAmountPaise,
    depositSlipKey,
    depositMismatchFlag: isMismatch,
    updatedAt: now,
  };

  await db.transaction(async (trx) => {
    await trx
      .update(salaryPayments)
      .set({
        courierDepositedAt: now,
        courierDepositedBy: user.id,
        depositedAmountPaise,
        depositSlipKey,
        depositMismatchFlag: isMismatch,
        updatedAt: now,
      })
      .where(
        and(
          eq(salaryPayments.id, id),
          eq(salaryPayments.courierSupervisorId, user.id),
          isNull(salaryPayments.cancelledAt),
          isNotNull(salaryPayments.courierConfirmedAt),
          isNull(salaryPayments.courierDepositedAt)
        )
      );

    await insertAuditOnce(trx, {
      entityType: 'salary_payment',
      entityId: id,
      actorId: user.id,
      action: 'courier_deposit',
      before: existing,
      after: updated,
      now,
    });

    if (isMismatch) {
      await insertAuditOnce(trx, {
        entityType: 'salary_payment',
        entityId: id,
        actorId: user.id,
        action: 'deposit_mismatch',
        before: { expectedPaise: existing.amountPaise },
        after: { expectedPaise: existing.amountPaise, depositedAmountPaise },
        now,
      });
    }
  });
  const fresh = (await db.select().from(salaryPayments).where(eq(salaryPayments.id, id)).limit(1))[0] ?? updated;
  return c.json({ ok: true, payment: fresh });
});

// --- Linked Payee Self-View & Confirmation ---

salaryRoutes.get('/my-payments', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');

  const payeeRows = await db
    .select()
    .from(salaryPayees)
    .where(eq(salaryPayees.linkedUserId, user.id))
    .limit(1);
  const myPayee = payeeRows[0] ?? null;
  if (!myPayee) {
    return c.json({
      payee: null,
      payments: [],
      monthlySummary: [],
      currentAdvanceBalancePaise: 0,
    });
  }

  const [myPayments, allUsers, allSites] = await Promise.all([
    db
      .select()
      .from(salaryPayments)
      .where(eq(salaryPayments.payeeId, myPayee.id))
      .orderBy(desc(salaryPayments.paymentDate), desc(salaryPayments.createdAt)),
    db.select({ id: users.id, name: users.name }).from(users),
    db.select({ id: sites.id, name: sites.name }).from(sites),
  ]);

  const userMap = new Map(allUsers.map((u) => [u.id, u.name]));
  const siteMap = new Map(allSites.map((s) => [s.id, s.name]));
  const { monthlySummary, advanceBalances } = computeSalarySummaries([myPayee], myPayments);

  return c.json({
    payee: { id: myPayee.id, name: myPayee.name, isActive: myPayee.isActive, note: myPayee.note },
    payments: myPayments.map((p) => ({
      id: p.id,
      month: p.month,
      kind: p.kind,
      method: p.method,
      amountPaise: p.amountPaise,
      paymentDate: p.paymentDate,
      note: p.note,
      siteName: p.siteId ? (siteMap.get(p.siteId) ?? null) : null,
      courierName: p.courierSupervisorId ? (userMap.get(p.courierSupervisorId) ?? null) : null,
      courierConfirmedAt: p.courierConfirmedAt,
      courierDepositedAt: p.courierDepositedAt,
      depositedAmountPaise: p.depositedAmountPaise,
      depositMismatchFlag: Boolean(p.depositMismatchFlag),
      payeeConfirmedAt: p.payeeConfirmedAt,
      cancelledAt: p.cancelledAt,
      cancelReason: p.cancelReason,
      hasProofPhoto: Boolean(p.proofPhotoKey),
      hasDepositSlip: Boolean(p.depositSlipKey),
    })),
    monthlySummary,
    currentAdvanceBalancePaise: advanceBalances[0]?.currentAdvanceBalancePaise ?? 0,
  });
});

salaryRoutes.post('/payments/:id/payee-confirm', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id') ?? '';

  const existing = (await db.select().from(salaryPayments).where(eq(salaryPayments.id, id)).limit(1))[0];
  if (!existing) return c.json({ error: 'Salary payment not found' }, 404);

  const payee = (await db.select().from(salaryPayees).where(eq(salaryPayees.id, existing.payeeId)).limit(1))[0];
  if (!payee) return c.json({ error: 'Salary payee not found' }, 404);

  // Payees with an active app account confirm their own. Vikram sir confirms when the payee has
  // no account, or when the linked account was disabled (that person can no longer sign in).
  const linkedUser = payee.linkedUserId
    ? (await db.select({ isActive: users.isActive }).from(users).where(eq(users.id, payee.linkedUserId)).limit(1))[0]
    : undefined;
  const linkedAccountActive = Boolean(linkedUser?.isActive);
  const isLinkedPayee = Boolean(payee.linkedUserId) && user.id === payee.linkedUserId;
  const ownerMayConfirm = user.role === 'owner' && (!payee.linkedUserId || !linkedAccountActive);
  if (!isLinkedPayee && !ownerMayConfirm) {
    return c.json(
      {
        error: payee.linkedUserId
          ? 'Only the payee can confirm receipt on this account'
          : 'Only Vikram sir can mark receipt confirmed for payees without an account',
      },
      403
    );
  }

  if (existing.method !== 'cash_courier' || existing.cancelledAt) {
    return c.json({ error: 'Payment is not an active cash courier delivery' }, 409);
  }
  if (!existing.courierDepositedAt) {
    return c.json({ error: 'Courier must mark salary cash deposited before payee confirmation' }, 409);
  }
  if (existing.payeeConfirmedAt) {
    return c.json({ ok: true, idempotent: true, payment: existing });
  }

  const now = Date.now();
  const updated = {
    ...existing,
    payeeConfirmedAt: now,
    payeeConfirmedBy: user.id,
    updatedAt: now,
  };

  await db.transaction(async (trx) => {
    await trx
      .update(salaryPayments)
      .set({
        payeeConfirmedAt: now,
        payeeConfirmedBy: user.id,
        updatedAt: now,
      })
      .where(
        and(
          eq(salaryPayments.id, id),
          isNull(salaryPayments.cancelledAt),
          isNull(salaryPayments.payeeConfirmedAt)
        )
      );

    await insertAuditOnce(trx, {
      entityType: 'salary_payment',
      entityId: id,
      actorId: user.id,
      action: 'payee_confirm',
      before: existing,
      after: updated,
      now,
    });
  });

  const fresh = (await db.select().from(salaryPayments).where(eq(salaryPayments.id, id)).limit(1))[0] ?? updated;
  return c.json({ ok: true, idempotent: false, payment: fresh });
});

// --- Strictly Scoped Image Downloads ---

salaryRoutes.get('/payments/:id/proof', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id') ?? '';

  const existing = (await db.select().from(salaryPayments).where(eq(salaryPayments.id, id)).limit(1))[0];
  if (!existing || !existing.proofPhotoKey) return c.json({ error: 'Proof photo not found' }, 404);

  const payee = (await db.select().from(salaryPayees).where(eq(salaryPayees.id, existing.payeeId)).limit(1))[0];
  const isLinkedPayee = Boolean(payee?.linkedUserId && payee.linkedUserId === user.id);
  if (!canViewSalary(user) && !isLinkedPayee) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const obj = await c.get('storage').get(existing.proofPhotoKey);
  if (!obj) return c.json({ error: 'Proof photo missing in storage' }, 404);
  if (user.role === 'supervisor' && user.canReviewOthers && !isLinkedPayee) {
    await recordReviewerAccessOnce(db, {
      actorId: user.id,
      entityType: 'salary_payment',
      entityId: id,
      action: 'reviewer_view_proof',
      item: { paymentId: id, month: existing.month },
    });
  }
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.contentType || 'image/jpeg',
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

salaryRoutes.get('/payments/:id/deposit-slip', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id') ?? '';

  const existing = (await db.select().from(salaryPayments).where(eq(salaryPayments.id, id)).limit(1))[0];
  if (!existing || !existing.depositSlipKey) return c.json({ error: 'Deposit slip not found' }, 404);

  const payee = (await db.select().from(salaryPayees).where(eq(salaryPayees.id, existing.payeeId)).limit(1))[0];
  const isLinkedPayee = Boolean(payee?.linkedUserId && payee.linkedUserId === user.id);
  const isCourier = existing.courierSupervisorId === user.id;
  if (!canViewSalary(user) && !isLinkedPayee && !isCourier) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const obj = await c.get('storage').get(existing.depositSlipKey);
  if (!obj) return c.json({ error: 'Deposit slip missing in storage' }, 404);
  if (user.role === 'supervisor' && user.canReviewOthers && !isLinkedPayee && !isCourier) {
    await recordReviewerAccessOnce(db, {
      actorId: user.id,
      entityType: 'salary_payment',
      entityId: id,
      action: 'reviewer_view_deposit_slip',
      item: { paymentId: id, month: existing.month },
    });
  }
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.contentType || 'image/jpeg',
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});
