import { integer, primaryKey, sqliteTable, text, index } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  phone: text('phone').notNull().unique(),
  pinHash: text('pin_hash').notNull(),
  pinSalt: text('pin_salt').notNull(),
  role: text('role', { enum: ['owner', 'supervisor'] }).notNull(),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lockedUntil: integer('locked_until'),
  lockoutCount: integer('lockout_count').notNull().default(0),
  sessionVersion: integer('session_version').notNull().default(0),
  canReviewOthers: integer('can_review_others', { mode: 'boolean' }).notNull().default(false),
  canReviewSalary: integer('can_review_salary', { mode: 'boolean' }).notNull().default(false),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  createdAt: integer('created_at').notNull(),
});

export const sites = sqliteTable('sites', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  code: text('code').notNull().unique(),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  createdAt: integer('created_at').notNull(),
});

export const supervisorSites = sqliteTable(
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

export const categories = sqliteTable('categories', {
  id: text('id').primaryKey(),
  nameEn: text('name_en').notNull(),
  nameHi: text('name_hi').notNull(),
  sortOrder: integer('sort_order').notNull().default(100),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
});

export const heads = sqliteTable(
  'heads',
  {
    id: text('id').primaryKey(),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id),
    nameEn: text('name_en').notNull(),
    nameHi: text('name_hi').notNull(),
    sortOrder: integer('sort_order').notNull().default(100),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  },
  (table) => [index('idx_heads_category').on(table.categoryId)]
);

export const transactions = sqliteTable(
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
    amountPaise: integer('amount_paise').notNull(),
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
    verifiedAt: integer('verified_at'),
    limitAtSavePaise: integer('limit_at_save_paise').notNull().default(500_000),
    isLargeFlagged: integer('is_large_flagged', { mode: 'boolean' }).notNull().default(false),
    flagReason: text('flag_reason'),
    reviewStatus: text('review_status', { enum: ['unreviewed', 'queried', 'checked'] })
      .notNull()
      .default('unreviewed'),
    reviewedBy: text('reviewed_by').references(() => users.id),
    reviewedAt: integer('reviewed_at'),
    cancelledAt: integer('cancelled_at'),
    cancelledBy: text('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_txn_sup_date').on(table.supervisorId, table.txnDate),
    index('idx_txn_site_date').on(table.siteId, table.txnDate),
    index('idx_txn_date_type').on(table.txnDate, table.type),
  ]
);

export const auditLogs = sqliteTable(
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
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_audit_created').on(table.createdAt)]
);

export const correctionRequests = sqliteTable(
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
    origAmountPaise: integer('orig_amount_paise').notNull(),
    newAmountPaise: integer('new_amount_paise'),
    origType: text('orig_type', { enum: ['received', 'paid'] }).notNull(),
    newType: text('new_type', { enum: ['received', 'paid'] }),
    origSiteId: text('orig_site_id').notNull(),
    newSiteId: text('new_site_id'),
    origMode: text('orig_mode', { enum: ['cash', 'upi', 'bank'] }).notNull(),
    newMode: text('new_mode', { enum: ['cash', 'upi', 'bank'] }),
    reviewedBy: text('reviewed_by').references(() => users.id),
    reviewedAt: integer('reviewed_at'),
    reviewNote: text('review_note'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('idx_corr_txn').on(table.transactionId, table.createdAt),
    index('idx_corr_status').on(table.status, table.createdAt),
  ]
);

export const cashHandovers = sqliteTable(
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
    amountPaise: integer('amount_paise').notNull(),
    mode: text('mode', { enum: ['cash', 'upi', 'bank'] }).notNull(),
    handoverDate: text('handover_date').notNull(),
    note: text('note').notNull().default(''),
    status: text('status', { enum: ['pending', 'confirmed', 'disputed', 'cancelled'] })
      .notNull()
      .default('pending'),
    disputeReason: text('dispute_reason'),
    respondedAt: integer('responded_at'),
    cancelledAt: integer('cancelled_at'),
    cancelledBy: text('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    transactionId: text('transaction_id').references(() => transactions.id),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_handover_sup_status').on(table.supervisorId, table.status, table.createdAt)]
);

export const cashCounts = sqliteTable(
  'cash_counts',
  {
    id: text('id').primaryKey(),
    supervisorId: text('supervisor_id')
      .notNull()
      .references(() => users.id),
    countedPaise: integer('counted_paise').notNull(),
    expectedPaise: integer('expected_paise').notNull(),
    differencePaise: integer('difference_paise').notNull(),
    note: text('note').notNull().default(''),
    countKind: text('count_kind', { enum: ['weekly', 'surprise'] })
      .notNull()
      .default('weekly'),
    requestId: text('request_id'),
    isBaselineAccepted: integer('is_baseline_accepted', { mode: 'boolean' })
      .notNull()
      .default(false),
    acceptedBy: text('accepted_by').references(() => users.id),
    acceptedAt: integer('accepted_at'),
    voidedAt: integer('voided_at'),
    voidedBy: text('voided_by').references(() => users.id),
    voidReason: text('void_reason'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_cash_counts_sup_created').on(table.supervisorId, table.createdAt)]
);

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
  updatedBy: text('updated_by').references(() => users.id),
});

export const transactionReviews = sqliteTable(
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
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_reviews_txn').on(table.transactionId, table.createdAt)]
);

export const reviewerNotes = sqliteTable(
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
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_reviewer_notes_txn').on(table.transactionId, table.createdAt)]
);

export const cashCountRequests = sqliteTable(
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
    requestedAt: integer('requested_at').notNull(),
    submittedAt: integer('submitted_at'),
  },
  (table) => [index('idx_count_req_sup').on(table.supervisorId, table.status, table.requestedAt)]
);

export const salaryPayees = sqliteTable('salary_payees', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  linkedUserId: text('linked_user_id').references(() => users.id),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  note: text('note').notNull().default(''),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const salaryPayments = sqliteTable(
  'salary_payments',
  {
    id: text('id').primaryKey(),
    payeeId: text('payee_id')
      .notNull()
      .references(() => salaryPayees.id),
    month: text('month').notNull(),
    kind: text('kind', { enum: ['salary', 'advance', 'recovery'] }).notNull(),
    method: text('method', { enum: ['direct_bank', 'cash_courier', 'recovery'] }).notNull(),
    amountPaise: integer('amount_paise').notNull(),
    paymentDate: text('payment_date').notNull(),
    note: text('note').notNull().default(''),
    siteId: text('site_id').references(() => sites.id),
    proofPhotoKey: text('proof_photo_key'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    courierSupervisorId: text('courier_supervisor_id').references(() => users.id),
    courierConfirmedAt: integer('courier_confirmed_at'),
    courierConfirmedBy: text('courier_confirmed_by').references(() => users.id),
    courierDepositedAt: integer('courier_deposited_at'),
    courierDepositedBy: text('courier_deposited_by').references(() => users.id),
    depositedAmountPaise: integer('deposited_amount_paise'),
    depositSlipKey: text('deposit_slip_key'),
    depositMismatchFlag: integer('deposit_mismatch_flag', { mode: 'boolean' })
      .notNull()
      .default(false),
    mismatchResolvedAt: integer('mismatch_resolved_at'),
    mismatchResolvedBy: text('mismatch_resolved_by').references(() => users.id),
    payeeConfirmedAt: integer('payee_confirmed_at'),
    payeeConfirmedBy: text('payee_confirmed_by').references(() => users.id),
    cancelledAt: integer('cancelled_at'),
    cancelledBy: text('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_salary_pay_payee_month').on(table.payeeId, table.month, table.createdAt)]
);
