import {
  bigint,
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  phone: text('phone').notNull().unique(),
  pinHash: text('pin_hash').notNull(),
  pinSalt: text('pin_salt').notNull(),
  role: text('role', { enum: ['owner', 'supervisor'] }).notNull(),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lockedUntil: bigint('locked_until', { mode: 'number' }),
  lockoutCount: integer('lockout_count').notNull().default(0),
  sessionVersion: integer('session_version').notNull().default(0),
  canReviewOthers: boolean('can_review_others').notNull().default(false),
  canReviewSalary: boolean('can_review_salary').notNull().default(false),
  workRole: text('work_role'),
  hasOpsAccess: boolean('has_ops_access').notNull().default(true),
  hasCashAccess: boolean('has_cash_access').notNull().default(true),
  reportsTo: text('reports_to'),
  cashCountStartAt: bigint('cash_count_start_at', { mode: 'number' }),
  lastSeenAt: bigint('last_seen_at', { mode: 'number' }),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
});

export const workRoles = pgTable('work_roles', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
});

export const sites = pgTable('sites', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  code: text('code').notNull().unique(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
});

export const supervisorSites = pgTable(
  'supervisor_sites',
  {
    supervisorId: text('supervisor_id')
      .notNull()
      .references(() => users.id),
    siteId: text('site_id')
      .notNull()
      .references(() => sites.id),
  },
  (table) => [primaryKey({ columns: [table.supervisorId, table.siteId] })]
);

export const categories = pgTable('categories', {
  id: text('id').primaryKey(),
  nameEn: text('name_en').notNull(),
  nameHi: text('name_hi').notNull(),
  sortOrder: integer('sort_order').notNull().default(100),
  isActive: boolean('is_active').notNull().default(true),
});

export const heads = pgTable(
  'heads',
  {
    id: text('id').primaryKey(),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id),
    nameEn: text('name_en').notNull(),
    nameHi: text('name_hi').notNull(),
    sortOrder: integer('sort_order').notNull().default(100),
    isActive: boolean('is_active').notNull().default(true),
  },
  (table) => [index('idx_heads_category').on(table.categoryId)]
);

export const transactions = pgTable(
  'transactions',
  {
    id: text('id').primaryKey(),
    clientMutationId: text('client_mutation_id').notNull().unique(),
    supervisorId: text('supervisor_id')
      .notNull()
      .references(() => users.id),
    siteId: text('site_id')
      .notNull()
      .references(() => sites.id),
    type: text('type', { enum: ['received', 'paid'] }).notNull(),
    amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
    mode: text('mode', { enum: ['cash', 'upi', 'bank'] }).notNull(),
    txnDate: text('txn_date').notNull(),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id),
    headId: text('head_id')
      .notNull()
      .references(() => heads.id),
    details: text('details').notNull().default(''),
    receiptKey: text('receipt_key'),
    receivedSource: text('received_source', {
      enum: ['owner_handover', 'party_client', 'owner_direct'],
    }),
    payerName: text('payer_name'),
    verificationStatus: text('verification_status', { enum: ['verified', 'unverified'] }),
    verifiedBy: text('verified_by').references(() => users.id),
    verifiedAt: bigint('verified_at', { mode: 'number' }),
    limitAtSavePaise: bigint('limit_at_save_paise', { mode: 'number' }).notNull().default(500_000),
    isLargeFlagged: boolean('is_large_flagged').notNull().default(false),
    flagReason: text('flag_reason'),
    reviewStatus: text('review_status', { enum: ['unreviewed', 'queried', 'checked'] })
      .notNull()
      .default('unreviewed'),
    reviewedBy: text('reviewed_by').references(() => users.id),
    reviewedAt: bigint('reviewed_at', { mode: 'number' }),
    cancelledAt: bigint('cancelled_at', { mode: 'number' }),
    cancelledBy: text('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    index('idx_txn_sup_date').on(table.supervisorId, table.txnDate),
    index('idx_txn_site_date').on(table.siteId, table.txnDate),
    index('idx_txn_date_type').on(table.txnDate, table.type),
  ]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    actorId: text('actor_id')
      .notNull()
      .references(() => users.id),
    action: text('action').notNull(),
    beforeJson: text('before_json'),
    afterJson: text('after_json'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (table) => [index('idx_audit_created').on(table.createdAt)]
);

export const correctionRequests = pgTable(
  'correction_requests',
  {
    id: text('id').primaryKey(),
    transactionId: text('transaction_id')
      .notNull()
      .references(() => transactions.id),
    requestedBy: text('requested_by')
      .notNull()
      .references(() => users.id),
    reason: text('reason').notNull(),
    status: text('status', { enum: ['pending', 'approved', 'rejected'] })
      .notNull()
      .default('pending'),
    origAmountPaise: bigint('orig_amount_paise', { mode: 'number' }).notNull(),
    newAmountPaise: bigint('new_amount_paise', { mode: 'number' }),
    origType: text('orig_type', { enum: ['received', 'paid'] }).notNull(),
    newType: text('new_type', { enum: ['received', 'paid'] }),
    origSiteId: text('orig_site_id').notNull(),
    newSiteId: text('new_site_id'),
    origMode: text('orig_mode', { enum: ['cash', 'upi', 'bank'] }).notNull(),
    newMode: text('new_mode', { enum: ['cash', 'upi', 'bank'] }),
    reviewedBy: text('reviewed_by').references(() => users.id),
    reviewedAt: bigint('reviewed_at', { mode: 'number' }),
    reviewNote: text('review_note'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    index('idx_corr_txn').on(table.transactionId, table.createdAt),
    index('idx_corr_status').on(table.status, table.createdAt),
    uniqueIndex('idx_corr_one_pending')
      .on(table.transactionId)
      .where(sql`${table.status} = 'pending'`),
  ]
);

export const cashHandovers = pgTable(
  'cash_handovers',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id),
    supervisorId: text('supervisor_id')
      .notNull()
      .references(() => users.id),
    siteId: text('site_id')
      .notNull()
      .references(() => sites.id),
    amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
    mode: text('mode', { enum: ['cash', 'upi', 'bank'] }).notNull(),
    handoverDate: text('handover_date').notNull(),
    note: text('note').notNull().default(''),
    status: text('status', { enum: ['pending', 'confirmed', 'disputed', 'cancelled'] })
      .notNull()
      .default('pending'),
    disputeReason: text('dispute_reason'),
    respondedAt: bigint('responded_at', { mode: 'number' }),
    cancelledAt: bigint('cancelled_at', { mode: 'number' }),
    cancelledBy: text('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    transactionId: text('transaction_id').unique().references(() => transactions.id),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (table) => [index('idx_handover_sup_status').on(table.supervisorId, table.status, table.createdAt)]
);

export const cashCounts = pgTable(
  'cash_counts',
  {
    id: text('id').primaryKey(),
    supervisorId: text('supervisor_id')
      .notNull()
      .references(() => users.id),
    countedPaise: bigint('counted_paise', { mode: 'number' }).notNull(),
    expectedPaise: bigint('expected_paise', { mode: 'number' }).notNull(),
    differencePaise: bigint('difference_paise', { mode: 'number' }).notNull(),
    note: text('note').notNull().default(''),
    countKind: text('count_kind', { enum: ['weekly', 'surprise'] })
      .notNull()
      .default('weekly'),
    requestId: text('request_id'),
    isBaselineAccepted: boolean('is_baseline_accepted').notNull().default(false),
    acceptedBy: text('accepted_by').references(() => users.id),
    acceptedAt: bigint('accepted_at', { mode: 'number' }),
    voidedAt: bigint('voided_at', { mode: 'number' }),
    voidedBy: text('voided_by').references(() => users.id),
    voidReason: text('void_reason'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (table) => [index('idx_cash_counts_sup_created').on(table.supervisorId, table.createdAt)]
);

export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  updatedBy: text('updated_by').references(() => users.id),
});

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    key: text('key').primaryKey(),
    actorId: text('actor_id')
      .notNull()
      .references(() => users.id),
    scope: text('scope').notNull(),
    entityId: text('entity_id').notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (table) => [index('idx_idempotency_actor_created').on(table.actorId, table.createdAt)]
);

export const transactionReviews = pgTable(
  'transaction_reviews',
  {
    id: text('id').primaryKey(),
    transactionId: text('transaction_id')
      .notNull()
      .references(() => transactions.id),
    actorId: text('actor_id')
      .notNull()
      .references(() => users.id),
    actorRole: text('actor_role', { enum: ['owner', 'supervisor'] }).notNull(),
    action: text('action', { enum: ['checked', 'query', 'reply', 'reopened'] }).notNull(),
    note: text('note').notNull().default(''),
    photoKey: text('photo_key'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (table) => [index('idx_reviews_txn').on(table.transactionId, table.createdAt)]
);

export const reviewerNotes = pgTable(
  'reviewer_notes',
  {
    id: text('id').primaryKey(),
    transactionId: text('transaction_id')
      .notNull()
      .references(() => transactions.id),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id),
    note: text('note').notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (table) => [index('idx_reviewer_notes_txn').on(table.transactionId, table.createdAt)]
);

export const cashCountRequests = pgTable(
  'cash_count_requests',
  {
    id: text('id').primaryKey(),
    supervisorId: text('supervisor_id')
      .notNull()
      .references(() => users.id),
    requestedBy: text('requested_by')
      .notNull()
      .references(() => users.id),
    note: text('note').notNull().default(''),
    status: text('status', { enum: ['pending', 'submitted'] })
      .notNull()
      .default('pending'),
    cashCountId: text('cash_count_id').references(() => cashCounts.id),
    requestedAt: bigint('requested_at', { mode: 'number' }).notNull(),
    submittedAt: bigint('submitted_at', { mode: 'number' }),
  },
  (table) => [
    index('idx_count_req_sup').on(table.supervisorId, table.status, table.requestedAt),
    uniqueIndex('idx_count_req_one_pending')
      .on(table.supervisorId)
      .where(sql`${table.status} = 'pending'`),
  ]
);

export const salaryPayees = pgTable(
  'salary_payees',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    linkedUserId: text('linked_user_id').references(() => users.id),
    isActive: boolean('is_active').notNull().default(true),
    note: text('note').notNull().default(''),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    uniqueIndex('idx_salary_payee_user')
      .on(table.linkedUserId)
      .where(sql`${table.linkedUserId} IS NOT NULL`),
  ]
);

export const salaryPayments = pgTable(
  'salary_payments',
  {
    id: text('id').primaryKey(),
    payeeId: text('payee_id')
      .notNull()
      .references(() => salaryPayees.id),
    month: text('month').notNull(),
    kind: text('kind', { enum: ['salary', 'advance', 'recovery'] }).notNull(),
    method: text('method', { enum: ['direct_bank', 'cash_courier', 'recovery'] }).notNull(),
    amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
    paymentDate: text('payment_date').notNull(),
    note: text('note').notNull().default(''),
    siteId: text('site_id').references(() => sites.id),
    proofPhotoKey: text('proof_photo_key'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    courierSupervisorId: text('courier_supervisor_id').references(() => users.id),
    courierConfirmedAt: bigint('courier_confirmed_at', { mode: 'number' }),
    courierConfirmedBy: text('courier_confirmed_by').references(() => users.id),
    courierDepositedAt: bigint('courier_deposited_at', { mode: 'number' }),
    courierDepositedBy: text('courier_deposited_by').references(() => users.id),
    depositedAmountPaise: bigint('deposited_amount_paise', { mode: 'number' }),
    depositSlipKey: text('deposit_slip_key'),
    depositMismatchFlag: boolean('deposit_mismatch_flag').notNull().default(false),
    mismatchResolvedAt: bigint('mismatch_resolved_at', { mode: 'number' }),
    mismatchResolvedBy: text('mismatch_resolved_by').references(() => users.id),
    payeeConfirmedAt: bigint('payee_confirmed_at', { mode: 'number' }),
    payeeConfirmedBy: text('payee_confirmed_by').references(() => users.id),
    cancelledAt: bigint('cancelled_at', { mode: 'number' }),
    cancelledBy: text('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (table) => [index('idx_salary_pay_payee_month').on(table.payeeId, table.month, table.createdAt)]
);

// === Site Operations (Machines, Fuel & Supplier Ledger, Cement/Metal, Attendance) ===

export const siteMachines = pgTable(
  'site_machines',
  {
    id: text('id').primaryKey(),
    siteId: text('site_id')
      .notNull()
      .references(() => sites.id),
    name: text('name').notNull(),
    machineType: text('machine_type', {
      enum: ['ajax', 'jcb', 'excavator', 'hyva', 'tractor', 'generator', 'vibrator', 'other'],
    }).notNull(),
    meterUnit: text('meter_unit', { enum: ['hrs', 'km', 'none'] })
      .notNull()
      .default('hrs'),
    ownership: text('ownership', { enum: ['own', 'rented'] })
      .notNull()
      .default('own'),
    hasMeter: boolean('has_meter').notNull().default(true),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (table) => [index('idx_site_machines_site').on(table.siteId, table.isActive)]
);

export const fuelSuppliers = pgTable('fuel_suppliers', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  dieselRatePaise: bigint('diesel_rate_paise', { mode: 'number' }).notNull().default(0),
  petrolRatePaise: bigint('petrol_rate_paise', { mode: 'number' }).notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
});

export const machineLogs = pgTable(
  'machine_logs',
  {
    id: text('id').primaryKey(),
    siteId: text('site_id')
      .notNull()
      .references(() => sites.id),
    machineId: text('machine_id')
      .notNull()
      .references(() => siteMachines.id),
    supervisorId: text('supervisor_id')
      .notNull()
      .references(() => users.id),
    logDate: text('log_date').notNull(),
    isStopped: boolean('is_stopped').notNull().default(false),
    stopReason: text('stop_reason').notNull().default(''),
    openingTenths: bigint('opening_tenths', { mode: 'number' }),
    closingTenths: bigint('closing_tenths', { mode: 'number' }),
    meterOverride: boolean('meter_override').notNull().default(false),
    dieselMl: bigint('diesel_ml', { mode: 'number' }).notNull().default(0),
    fuelSupplierId: text('fuel_supplier_id').references(() => fuelSuppliers.id),
    workNote: text('work_note').notNull().default(''),
    remark: text('remark').notNull().default(''),
    cancelledAt: bigint('cancelled_at', { mode: 'number' }),
    cancelledBy: text('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    index('idx_machine_logs_machine_date').on(table.machineId, table.logDate, table.createdAt),
    index('idx_machine_logs_site_date').on(table.siteId, table.logDate),
  ]
);

export const fuelLedgerEntries = pgTable(
  'fuel_ledger_entries',
  {
    id: text('id').primaryKey(),
    siteId: text('site_id')
      .notNull()
      .references(() => sites.id),
    supplierId: text('supplier_id').references(() => fuelSuppliers.id),
    machineLogId: text('machine_log_id').references(() => machineLogs.id),
    supervisorId: text('supervisor_id')
      .notNull()
      .references(() => users.id),
    entryDate: text('entry_date').notNull(),
    fuelType: text('fuel_type', { enum: ['diesel', 'petrol'] }).notNull(),
    entryKind: text('entry_kind', { enum: ['inward', 'used', 'payment'] }).notNull(),
    qtyMl: bigint('qty_ml', { mode: 'number' }).notNull().default(0),
    ratePaise: bigint('rate_paise', { mode: 'number' }).notNull().default(0),
    amountPaise: bigint('amount_paise', { mode: 'number' }).notNull().default(0),
    expectedAmountPaise: bigint('expected_amount_paise', { mode: 'number' }),
    isAmountFlagged: boolean('is_amount_flagged').notNull().default(false),
    mode: text('mode', { enum: ['cash', 'upi', 'bank'] }),
    vehicleNote: text('vehicle_note').notNull().default(''),
    note: text('note').notNull().default(''),
    cancelledAt: bigint('cancelled_at', { mode: 'number' }),
    cancelledBy: text('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    index('idx_fuel_ledger_site_date').on(table.siteId, table.fuelType, table.entryDate),
    index('idx_fuel_ledger_supplier').on(table.supplierId, table.entryDate),
    index('idx_fuel_ledger_machine_log').on(table.machineLogId),
  ]
);

export const materialEntries = pgTable(
  'material_entries',
  {
    id: text('id').primaryKey(),
    siteId: text('site_id')
      .notNull()
      .references(() => sites.id),
    supervisorId: text('supervisor_id')
      .notNull()
      .references(() => users.id),
    entryDate: text('entry_date').notNull(),
    materialType: text('material_type', {
      enum: ['cement', 'metal_10mm', 'metal_20mm', 'metal_40mm'],
    }).notNull(),
    direction: text('direction', { enum: ['in', 'out'] }).notNull(),
    qtyNum: bigint('qty_num', { mode: 'number' }).notNull(),
    usageKind: text('usage_kind', { enum: ['concrete', 'repair'] }),
    challanNo: text('challan_no').notNull().default(''),
    partyName: text('party_name').notNull().default(''),
    vehicleNo: text('vehicle_no').notNull().default(''),
    photoKey: text('photo_key'),
    remark: text('remark').notNull().default(''),
    cancelledAt: bigint('cancelled_at', { mode: 'number' }),
    cancelledBy: text('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    index('idx_material_entries_site_type').on(table.siteId, table.materialType, table.entryDate),
    index('idx_material_entries_challan').on(table.siteId, table.challanNo),
  ]
);

export const siteWorkers = pgTable(
  'site_workers',
  {
    id: text('id').primaryKey(),
    siteId: text('site_id')
      .notNull()
      .references(() => sites.id),
    name: text('name').notNull(),
    roleLabel: text('role_label').notNull().default(''),
    workerKind: text('worker_kind', { enum: ['staff', 'labour'] })
      .notNull()
      .default('staff'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (table) => [index('idx_site_workers_site').on(table.siteId, table.isActive)]
);

export const attendanceLogs = pgTable(
  'attendance_logs',
  {
    id: text('id').primaryKey(),
    siteId: text('site_id')
      .notNull()
      .references(() => sites.id),
    workerId: text('worker_id')
      .notNull()
      .references(() => siteWorkers.id),
    supervisorId: text('supervisor_id')
      .notNull()
      .references(() => users.id),
    attDate: text('att_date').notNull(),
    status: text('status', { enum: ['present', 'half', 'absent'] }).notNull(),
    ownerLocked: boolean('owner_locked').notNull().default(false),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    uniqueIndex('idx_attendance_worker_date').on(table.workerId, table.attDate),
    index('idx_attendance_site_date').on(table.siteId, table.attDate),
  ]
);

export const dailyLabourCounts = pgTable(
  'daily_labour_counts',
  {
    id: text('id').primaryKey(),
    siteId: text('site_id')
      .notNull()
      .references(() => sites.id),
    supervisorId: text('supervisor_id')
      .notNull()
      .references(() => users.id),
    attDate: text('att_date').notNull(),
    headcount: integer('headcount').notNull().default(0),
    note: text('note').notNull().default(''),
    ownerLocked: boolean('owner_locked').notNull().default(false),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (table) => [uniqueIndex('idx_labour_count_site_date').on(table.siteId, table.attDate)]
);
