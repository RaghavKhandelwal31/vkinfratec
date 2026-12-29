import { z } from 'zod';

export const USER_ROLES = ['owner', 'supervisor'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const TXN_TYPES = ['received', 'paid'] as const;
export type TxnType = (typeof TXN_TYPES)[number];

export const PAYMENT_MODES = ['cash', 'upi', 'bank'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const PhoneSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, '').replace(/^\+91/, ''))
  .pipe(z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number'));

export const PinSchema = z
  .string()
  .trim()
  .regex(/^\d{4}$/, 'PIN must be exactly 4 digits');

export const DateYmdSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

export const LoginSchema = z.object({
  phone: PhoneSchema,
  pin: PinSchema,
});

export const CreateTransactionSchema = z.object({
  clientMutationId: z.string().uuid('Invalid mutation id'),
  siteId: z.string().min(1, 'Site is required'),
  type: z.enum(TXN_TYPES),
  amountPaise: z.number().int().positive('Amount must be greater than 0').max(1_000_000_000),
  mode: z.enum(PAYMENT_MODES),
  txnDate: DateYmdSchema,
  categoryId: z.string().min(1, 'Category is required'),
  headId: z.string().min(1, 'Head is required'),
  details: z.string().trim().max(200, 'Details max 200 characters').default(''),
  entryUserId: z.string().optional(),
  receivedSource: z.enum(['owner', 'owner_handover', 'party_client', 'owner_direct']).optional(),
  payerName: z.string().trim().max(120).optional(),
});

export const UpdateTransactionSchema = z.object({
  siteId: z.string().min(1),
  type: z.enum(TXN_TYPES),
  amountPaise: z.number().int().positive().max(1_000_000_000),
  mode: z.enum(PAYMENT_MODES),
  txnDate: DateYmdSchema,
  categoryId: z.string().min(1),
  headId: z.string().min(1),
  details: z.string().trim().max(200).default(''),
  supervisorId: z.string().optional(),
});

export const CancelTransactionSchema = z.object({
  reason: z.string().trim().min(3, 'Cancellation reason is required (min 3 chars)').max(300),
});

export const CreateCorrectionRequestSchema = z.object({
  amountPaise: z.number().int().positive().max(1_000_000_000).optional(),
  type: z.enum(TXN_TYPES).optional(),
  siteId: z.string().min(1).optional(),
  mode: z.enum(PAYMENT_MODES).optional(),
  reason: z.string().trim().min(3, 'Reason is required (min 3 chars)').max(300),
});

export const ReviewCorrectionRequestSchema = z.object({
  reviewNote: z.string().trim().max(300).optional(),
});

export const CreateHandoverSchema = z.object({
  supervisorId: z.string().min(1, 'Supervisor is required'),
  siteId: z.string().min(1, 'Site is required'),
  amountPaise: z.number().int().positive('Amount must be greater than 0').max(1_000_000_000),
  mode: z.enum(PAYMENT_MODES),
  handoverDate: DateYmdSchema,
  note: z.string().trim().max(200).default(''),
  /** Vikram sir confirmed this is different money from what the supervisor already wrote */
  allowPossibleDuplicate: z.boolean().optional(),
});

export const DisputeHandoverSchema = z.object({
  reason: z.string().trim().min(3, 'Dispute reason is required (min 3 chars)').max(300),
});

export const CancelHandoverSchema = z.object({
  reason: z.string().trim().min(3, 'Cancellation reason is required (min 3 chars)').max(300),
});

export const CreateCashCountSchema = z.object({
  countedPaise: z.number().int().min(0).max(1_000_000_000),
  note: z.string().trim().max(200).default(''),
  hasUnsynced: z.boolean().optional(),
});

export const VoidCashCountSchema = z.object({
  reason: z.string().trim().min(3, 'Void reason is required (min 3 chars)').max(300),
});

export const UpdateSettingsSchema = z.object({
  largeExpenseLimitPaise: z.number().int().positive('Limit must be greater than 0').max(1_000_000_000),
});

export const OwnerReviewActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('checked'),
    note: z.string().trim().max(300).optional(),
  }),
  z.object({
    action: z.literal('query'),
    note: z.string().trim().min(2, 'Query note is required (min 2 chars)').max(300),
  }),
]);

export const SupervisorReplySchema = z.object({
  note: z.string().trim().min(2, 'Explanation is required (min 2 chars)').max(300),
});

export const ReviewerNoteSchema = z.object({
  note: z.string().trim().min(2, 'Note is required (min 2 chars)').max(300, 'Note max 300 characters'),
});

export const RequestSurpriseCountSchema = z.object({
  supervisorId: z.string().min(1, 'Supervisor is required'),
  note: z.string().trim().max(200).default(''),
});

export const CreateWorkRoleSchema = z.object({
  name: z.string().trim().min(2, 'Role name min 2 characters').max(40, 'Role name max 40 characters'),
});

export const CreateUserSchema = z.object({
  name: z.string().trim().min(2).max(80),
  phone: PhoneSchema,
  pin: PinSchema,
  role: z.enum(USER_ROLES).default('supervisor'),
  siteIds: z.array(z.string().min(1)).default([]),
  workRole: z.string().trim().max(40).nullable().optional(),
  hasOpsAccess: z.boolean().default(true),
  hasCashAccess: z.boolean().default(true),
});

export const UpdateUserSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  isActive: z.boolean().optional(),
  siteIds: z.array(z.string().min(1)).optional(),
  unlock: z.boolean().optional(),
  canReviewOthers: z.boolean().optional(),
  canReviewSalary: z.boolean().optional(),
  workRole: z.string().trim().max(40).nullable().optional(),
  hasOpsAccess: z.boolean().optional(),
  hasCashAccess: z.boolean().optional(),
  cashCountsEnabled: z.boolean().optional(),
  reportsTo: z.string().trim().min(1).nullable().optional(),
  /** Rollout switch for the new simple screens (supervisors only) */
  newUi: z.boolean().optional(),
});

export const ResetPinSchema = z.object({
  pin: PinSchema,
});

export const CreateSiteSchema = z.object({
  name: z.string().trim().min(2).max(100),
  code: z
    .string()
    .trim()
    .min(2)
    .max(20)
    .transform((v) => v.toUpperCase()),
});

export const UpdateSiteSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  code: z
    .string()
    .trim()
    .min(2)
    .max(20)
    .transform((v) => v.toUpperCase())
    .optional(),
  isActive: z.boolean().optional(),
});

export const CreateCategorySchema = z.object({
  nameEn: z.string().trim().min(1).max(60),
  nameHi: z.string().trim().min(1).max(60),
  sortOrder: z.number().int().min(0).max(999).default(100),
});

export const CreateHeadSchema = z.object({
  categoryId: z.string().min(1),
  nameEn: z.string().trim().min(1).max(60),
  nameHi: z.string().trim().min(1).max(60),
  sortOrder: z.number().int().min(0).max(999).default(100),
});

export const SALARY_KINDS = ['salary', 'advance', 'recovery'] as const;
export type SalaryKind = (typeof SALARY_KINDS)[number];

export const SALARY_METHODS = ['direct_bank', 'cash_courier', 'recovery'] as const;
export type SalaryMethod = (typeof SALARY_METHODS)[number];

export const SalaryMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must be YYYY-MM');

export const CreateSalaryPayeeSchema = z.object({
  name: z.string().trim().min(2, 'Payee name is required').max(100),
  linkedUserId: z.string().min(1).nullable().optional(),
  note: z.string().trim().max(300).default(''),
});

export const UpdateSalaryPayeeSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  linkedUserId: z.string().min(1).nullable().optional(),
  isActive: z.boolean().optional(),
  note: z.string().trim().max(300).optional(),
});

export const CreateSalaryPaymentSchema = z
  .object({
    payeeId: z.string().min(1, 'Payee is required'),
    month: SalaryMonthSchema,
    kind: z.enum(SALARY_KINDS),
    method: z.enum(SALARY_METHODS),
    amountPaise: z.number().int().positive('Amount must be greater than ₹0').max(1_000_000_000),
    paymentDate: DateYmdSchema,
    note: z.string().trim().max(300).default(''),
    siteId: z.string().min(1).nullable().optional(),
    courierSupervisorId: z.string().min(1).nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.kind === 'recovery' && val.method === 'cash_courier') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Recovery reduces advance balance without moving cash and cannot use a courier',
        path: ['method'],
      });
    }
    if (val.method === 'cash_courier' && !val.courierSupervisorId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Courier supervisor is required for cash delivery',
        path: ['courierSupervisorId'],
      });
    }
    if (val.kind !== 'recovery' && val.method === 'recovery') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Salary or advance payments require Direct Bank or Cash Courier method',
        path: ['method'],
      });
    }
  });

export const CancelSalaryPaymentSchema = z.object({
  reason: z.string().trim().min(3, 'Cancellation reason is required (min 3 chars)').max(300),
});

// === Site Operations Schemas ===
export const MACHINE_TYPES = [
  'ajax',
  'jcb',
  'excavator',
  'hyva',
  'tractor',
  'generator',
  'vibrator',
  'other',
] as const;
export type MachineType = (typeof MACHINE_TYPES)[number];

export const METER_UNITS = ['hrs', 'km', 'none'] as const;
export type MeterUnit = (typeof METER_UNITS)[number];

export const MACHINE_OWNERSHIPS = ['own', 'rented'] as const;
export type MachineOwnership = (typeof MACHINE_OWNERSHIPS)[number];

export const FUEL_TYPES = ['diesel', 'petrol'] as const;
export type FuelType = (typeof FUEL_TYPES)[number];

export const MATERIAL_TYPES = ['cement', 'metal_10mm', 'metal_20mm', 'metal_40mm'] as const;
export type MaterialType = (typeof MATERIAL_TYPES)[number];

export const ATTENDANCE_STATUSES = ['present', 'half', 'absent'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const CreateMachineSchema = z.object({
  siteId: z.string().min(1),
  name: z.string().trim().min(2).max(80),
  machineType: z.enum(MACHINE_TYPES),
  meterUnit: z.enum(METER_UNITS).default('hrs'),
  ownership: z.enum(MACHINE_OWNERSHIPS).default('own'),
  hasMeter: z.boolean().default(true),
});

export const UpdateMachineSchema = z.object({
  isActive: z.boolean().optional(),
  name: z.string().trim().min(2).max(80).optional(),
  meterUnit: z.enum(METER_UNITS).optional(),
  ownership: z.enum(MACHINE_OWNERSHIPS).optional(),
  hasMeter: z.boolean().optional(),
});

export const CreateFuelSupplierSchema = z.object({
  name: z.string().trim().min(2).max(80),
  dieselRatePaise: z.number().int().min(0).max(1_000_000).default(0),
  petrolRatePaise: z.number().int().min(0).max(1_000_000).default(0),
});

export const UpdateFuelSupplierSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  dieselRatePaise: z.number().int().min(0).max(1_000_000).optional(),
  petrolRatePaise: z.number().int().min(0).max(1_000_000).optional(),
  isActive: z.boolean().optional(),
});

export const CreateMachineLogSchema = z.object({
  siteId: z.string().min(1),
  machineId: z.string().min(1),
  logDate: DateYmdSchema,
  isStopped: z.boolean().default(false),
  stopReason: z.string().trim().max(200).default(''),
  openingTenths: z.number().int().min(0).max(100_000_000).nullable().optional(),
  closingTenths: z.number().int().min(0).max(100_000_000).nullable().optional(),
  meterOverride: z.boolean().default(false),
  dieselMl: z.number().int().min(0).max(5_000_000).default(0),
  fuelSupplierId: z.string().min(1).nullable().optional(),
  workNote: z.string().trim().max(250).default(''),
  remark: z.string().trim().max(250).default(''),
});

export const CreateFuelEntrySchema = z.object({
  siteId: z.string().min(1),
  supplierId: z.string().min(1).nullable().optional(),
  entryDate: DateYmdSchema,
  fuelType: z.enum(FUEL_TYPES),
  entryKind: z.enum(['inward', 'used', 'payment']),
  qtyMl: z.number().int().min(0).max(50_000_000).default(0),
  ratePaise: z.number().int().min(0).max(1_000_000).optional(),
  amountPaise: z.number().int().min(0).max(1_000_000_000).optional(),
  mode: z.enum(PAYMENT_MODES).nullable().optional(),
  vehicleNote: z.string().trim().max(120).default(''),
  note: z.string().trim().max(250).default(''),
});

export const CreateMaterialEntrySchema = z.object({
  siteId: z.string().min(1),
  entryDate: DateYmdSchema,
  materialType: z.enum(MATERIAL_TYPES),
  direction: z.enum(['in', 'out']),
  qtyNum: z.number().int().positive('Quantity must be greater than 0').max(1_000_000),
  usageKind: z.enum(['concrete', 'repair']).nullable().optional(),
  challanNo: z.string().trim().max(60).default(''),
  partyName: z.string().trim().max(100).default(''),
  vehicleNo: z.string().trim().max(40).default(''),
  remark: z.string().trim().max(250).default(''),
});

export const CreateSiteWorkerSchema = z.object({
  siteId: z.string().min(1),
  name: z.string().trim().min(2).max(80),
  roleLabel: z.string().trim().max(60).default(''),
  workerKind: z.enum(['staff', 'labour']).default('staff'),
});

export const UpdateSiteWorkerSchema = z.object({
  isActive: z.boolean().optional(),
  name: z.string().trim().min(2).max(80).optional(),
  roleLabel: z.string().trim().max(60).optional(),
});

export const UpsertAttendanceSchema = z.object({
  siteId: z.string().min(1),
  workerId: z.string().min(1),
  attDate: DateYmdSchema,
  status: z.enum(ATTENDANCE_STATUSES),
});

export const UpsertLabourCountSchema = z.object({
  siteId: z.string().min(1),
  attDate: DateYmdSchema,
  headcount: z.number().int().min(0).max(5_000),
  note: z.string().trim().max(200).default(''),
});

export const OpsCancelSchema = z.object({
  reason: z.string().trim().min(3, 'Reason is required (min 3 chars)').max(300),
});

export type CreateTransactionInput = z.infer<typeof CreateTransactionSchema>;
export type UpdateTransactionInput = z.infer<typeof UpdateTransactionSchema>;
