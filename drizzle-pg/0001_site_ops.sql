-- Additive Site Operations schema (Machines, Fuel Stock & Supplier Ledger, Cement/Metal Stock, Attendance)
-- Safe on existing databases: only creates new tables; touches zero existing ledger tables.

CREATE TABLE site_machines (
  id text PRIMARY KEY,
  site_id text NOT NULL REFERENCES sites(id),
  name text NOT NULL,
  machine_type text NOT NULL CHECK (machine_type IN ('ajax', 'jcb', 'excavator', 'hyva', 'tractor', 'generator', 'vibrator', 'other')),
  meter_unit text NOT NULL DEFAULT 'hrs' CHECK (meter_unit IN ('hrs', 'km', 'none')),
  has_meter boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_at bigint NOT NULL
);
CREATE INDEX idx_site_machines_site ON site_machines(site_id, is_active);

CREATE TABLE fuel_suppliers (
  id text PRIMARY KEY,
  name text NOT NULL,
  diesel_rate_paise bigint NOT NULL DEFAULT 0,
  petrol_rate_paise bigint NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE TABLE machine_logs (
  id text PRIMARY KEY,
  site_id text NOT NULL REFERENCES sites(id),
  machine_id text NOT NULL REFERENCES site_machines(id),
  supervisor_id text NOT NULL REFERENCES users(id),
  log_date text NOT NULL,
  is_stopped boolean NOT NULL DEFAULT false,
  stop_reason text NOT NULL DEFAULT '',
  opening_tenths bigint,
  closing_tenths bigint,
  meter_override boolean NOT NULL DEFAULT false,
  diesel_ml bigint NOT NULL DEFAULT 0,
  fuel_supplier_id text REFERENCES fuel_suppliers(id),
  work_note text NOT NULL DEFAULT '',
  remark text NOT NULL DEFAULT '',
  cancelled_at bigint,
  cancelled_by text REFERENCES users(id),
  cancel_reason text,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);
CREATE INDEX idx_machine_logs_machine_date ON machine_logs(machine_id, log_date, created_at);
CREATE INDEX idx_machine_logs_site_date ON machine_logs(site_id, log_date);

CREATE TABLE fuel_ledger_entries (
  id text PRIMARY KEY,
  site_id text NOT NULL REFERENCES sites(id),
  supplier_id text REFERENCES fuel_suppliers(id),
  machine_log_id text REFERENCES machine_logs(id),
  supervisor_id text NOT NULL REFERENCES users(id),
  entry_date text NOT NULL,
  fuel_type text NOT NULL CHECK (fuel_type IN ('diesel', 'petrol')),
  entry_kind text NOT NULL CHECK (entry_kind IN ('inward', 'used', 'payment')),
  qty_ml bigint NOT NULL DEFAULT 0,
  rate_paise bigint NOT NULL DEFAULT 0,
  amount_paise bigint NOT NULL DEFAULT 0,
  mode text CHECK (mode IN ('cash', 'upi', 'bank')),
  vehicle_note text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  cancelled_at bigint,
  cancelled_by text REFERENCES users(id),
  cancel_reason text,
  created_at bigint NOT NULL
);
CREATE INDEX idx_fuel_ledger_site_date ON fuel_ledger_entries(site_id, fuel_type, entry_date);
CREATE INDEX idx_fuel_ledger_supplier ON fuel_ledger_entries(supplier_id, entry_date);
CREATE INDEX idx_fuel_ledger_machine_log ON fuel_ledger_entries(machine_log_id);

CREATE TABLE material_entries (
  id text PRIMARY KEY,
  site_id text NOT NULL REFERENCES sites(id),
  supervisor_id text NOT NULL REFERENCES users(id),
  entry_date text NOT NULL,
  material_type text NOT NULL CHECK (material_type IN ('cement', 'metal_10mm', 'metal_20mm', 'metal_40mm')),
  direction text NOT NULL CHECK (direction IN ('in', 'out')),
  qty_num bigint NOT NULL CHECK (qty_num > 0),
  usage_kind text CHECK (usage_kind IN ('concrete', 'repair')),
  challan_no text NOT NULL DEFAULT '',
  party_name text NOT NULL DEFAULT '',
  vehicle_no text NOT NULL DEFAULT '',
  photo_key text,
  remark text NOT NULL DEFAULT '',
  cancelled_at bigint,
  cancelled_by text REFERENCES users(id),
  cancel_reason text,
  created_at bigint NOT NULL
);
CREATE INDEX idx_material_entries_site_type ON material_entries(site_id, material_type, entry_date);
CREATE INDEX idx_material_entries_challan ON material_entries(site_id, challan_no);

CREATE TABLE site_workers (
  id text PRIMARY KEY,
  site_id text NOT NULL REFERENCES sites(id),
  name text NOT NULL,
  role_label text NOT NULL DEFAULT '',
  worker_kind text NOT NULL DEFAULT 'staff' CHECK (worker_kind IN ('staff', 'labour')),
  is_active boolean NOT NULL DEFAULT true,
  created_at bigint NOT NULL
);
CREATE INDEX idx_site_workers_site ON site_workers(site_id, is_active);

CREATE TABLE attendance_logs (
  id text PRIMARY KEY,
  site_id text NOT NULL REFERENCES sites(id),
  worker_id text NOT NULL REFERENCES site_workers(id),
  supervisor_id text NOT NULL REFERENCES users(id),
  att_date text NOT NULL,
  status text NOT NULL CHECK (status IN ('present', 'half', 'absent')),
  updated_at bigint NOT NULL
);
CREATE UNIQUE INDEX idx_attendance_worker_date ON attendance_logs(worker_id, att_date);
CREATE INDEX idx_attendance_site_date ON attendance_logs(site_id, att_date);

CREATE TABLE daily_labour_counts (
  id text PRIMARY KEY,
  site_id text NOT NULL REFERENCES sites(id),
  supervisor_id text NOT NULL REFERENCES users(id),
  att_date text NOT NULL,
  headcount integer NOT NULL DEFAULT 0 CHECK (headcount >= 0),
  note text NOT NULL DEFAULT '',
  updated_at bigint NOT NULL
);
CREATE UNIQUE INDEX idx_labour_count_site_date ON daily_labour_counts(site_id, att_date);

-- Deny-all RLS for PostgREST (app accesses Postgres exclusively through authenticated server API)
ALTER TABLE site_machines ENABLE ROW LEVEL SECURITY;
ALTER TABLE fuel_suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE machine_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE fuel_ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE material_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_workers ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_labour_counts ENABLE ROW LEVEL SECURITY;
