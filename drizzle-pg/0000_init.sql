-- VK Infratec Postgres schema (mirrors Cloudflare D1 migrations 0000..0014)
-- Server-only access via Drizzle / Postgres connection string; RLS enabled on all tables with zero public policies.

CREATE TABLE users (
  id text PRIMARY KEY,
  name text NOT NULL,
  phone text NOT NULL UNIQUE,
  pin_hash text NOT NULL,
  pin_salt text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'supervisor')),
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until bigint,
  lockout_count integer NOT NULL DEFAULT 0,
  session_version integer NOT NULL DEFAULT 0,
  can_review_others boolean NOT NULL DEFAULT false,
  can_review_salary boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at bigint NOT NULL
);

CREATE TABLE sites (
  id text PRIMARY KEY,
  name text NOT NULL,
  code text NOT NULL UNIQUE,
  is_active boolean NOT NULL DEFAULT true,
  created_at bigint NOT NULL
);

CREATE TABLE supervisor_sites (
  supervisor_id text NOT NULL REFERENCES users(id),
  site_id text NOT NULL REFERENCES sites(id),
  PRIMARY KEY (supervisor_id, site_id)
);

CREATE TABLE categories (
  id text PRIMARY KEY,
  name_en text NOT NULL,
  name_hi text NOT NULL,
  sort_order integer NOT NULL DEFAULT 100,
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE heads (
  id text PRIMARY KEY,
  category_id text NOT NULL REFERENCES categories(id),
  name_en text NOT NULL,
  name_hi text NOT NULL,
  sort_order integer NOT NULL DEFAULT 100,
  is_active boolean NOT NULL DEFAULT true
);
CREATE INDEX idx_heads_category ON heads(category_id);

CREATE TABLE transactions (
  id text PRIMARY KEY,
  client_mutation_id text NOT NULL UNIQUE,
  supervisor_id text NOT NULL REFERENCES users(id),
  site_id text NOT NULL REFERENCES sites(id),
  type text NOT NULL CHECK (type IN ('received', 'paid')),
  amount_paise bigint NOT NULL,
  mode text NOT NULL CHECK (mode IN ('cash', 'upi', 'bank')),
  txn_date text NOT NULL,
  category_id text NOT NULL REFERENCES categories(id),
  head_id text NOT NULL REFERENCES heads(id),
  details text NOT NULL DEFAULT '',
  receipt_key text,
  received_source text CHECK (received_source IN ('owner_handover', 'party_client', 'owner_direct')),
  payer_name text,
  verification_status text CHECK (verification_status IN ('verified', 'unverified')),
  verified_by text REFERENCES users(id),
  verified_at bigint,
  limit_at_save_paise bigint NOT NULL DEFAULT 500000,
  is_large_flagged boolean NOT NULL DEFAULT false,
  flag_reason text,
  review_status text NOT NULL DEFAULT 'unreviewed' CHECK (review_status IN ('unreviewed', 'queried', 'checked')),
  reviewed_by text REFERENCES users(id),
  reviewed_at bigint,
  cancelled_at bigint,
  cancelled_by text REFERENCES users(id),
  cancel_reason text,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);
CREATE INDEX idx_txn_sup_date ON transactions(supervisor_id, txn_date);
CREATE INDEX idx_txn_site_date ON transactions(site_id, txn_date);
CREATE INDEX idx_txn_date_type ON transactions(txn_date, type);

CREATE TABLE audit_logs (
  id text PRIMARY KEY,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  actor_id text NOT NULL REFERENCES users(id),
  action text NOT NULL,
  before_json text,
  after_json text,
  created_at bigint NOT NULL
);
CREATE INDEX idx_audit_created ON audit_logs(created_at);
CREATE INDEX idx_audit_entity_action ON audit_logs(entity_type, entity_id, action);
CREATE INDEX idx_audit_reviewer_access ON audit_logs(actor_id, entity_type, entity_id, action, created_at);

CREATE TABLE correction_requests (
  id text PRIMARY KEY,
  transaction_id text NOT NULL REFERENCES transactions(id),
  requested_by text NOT NULL REFERENCES users(id),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  orig_amount_paise bigint NOT NULL,
  new_amount_paise bigint,
  orig_type text NOT NULL CHECK (orig_type IN ('received', 'paid')),
  new_type text CHECK (new_type IN ('received', 'paid')),
  orig_site_id text NOT NULL,
  new_site_id text,
  orig_mode text NOT NULL CHECK (orig_mode IN ('cash', 'upi', 'bank')),
  new_mode text CHECK (new_mode IN ('cash', 'upi', 'bank')),
  reviewed_by text REFERENCES users(id),
  reviewed_at bigint,
  review_note text,
  created_at bigint NOT NULL
);
CREATE INDEX idx_corr_txn ON correction_requests(transaction_id, created_at);
CREATE INDEX idx_corr_status ON correction_requests(status, created_at);
CREATE UNIQUE INDEX idx_corr_one_pending ON correction_requests(transaction_id) WHERE status = 'pending';

CREATE TABLE cash_handovers (
  id text PRIMARY KEY,
  owner_id text NOT NULL REFERENCES users(id),
  supervisor_id text NOT NULL REFERENCES users(id),
  site_id text NOT NULL REFERENCES sites(id),
  amount_paise bigint NOT NULL,
  mode text NOT NULL CHECK (mode IN ('cash', 'upi', 'bank')),
  handover_date text NOT NULL,
  note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'disputed', 'cancelled')),
  dispute_reason text,
  responded_at bigint,
  cancelled_at bigint,
  cancelled_by text REFERENCES users(id),
  cancel_reason text,
  transaction_id text UNIQUE REFERENCES transactions(id),
  created_at bigint NOT NULL
);
CREATE INDEX idx_handover_sup_status ON cash_handovers(supervisor_id, status, created_at);

CREATE TABLE cash_counts (
  id text PRIMARY KEY,
  supervisor_id text NOT NULL REFERENCES users(id),
  counted_paise bigint NOT NULL,
  expected_paise bigint NOT NULL,
  difference_paise bigint NOT NULL,
  note text NOT NULL DEFAULT '',
  count_kind text NOT NULL DEFAULT 'weekly' CHECK (count_kind IN ('weekly', 'surprise')),
  request_id text,
  is_baseline_accepted boolean NOT NULL DEFAULT false,
  accepted_by text REFERENCES users(id),
  accepted_at bigint,
  voided_at bigint,
  voided_by text REFERENCES users(id),
  void_reason text,
  created_at bigint NOT NULL
);
CREATE INDEX idx_cash_counts_sup_created ON cash_counts(supervisor_id, created_at);

CREATE TABLE app_settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at bigint NOT NULL,
  updated_by text REFERENCES users(id)
);

CREATE TABLE transaction_reviews (
  id text PRIMARY KEY,
  transaction_id text NOT NULL REFERENCES transactions(id),
  actor_id text NOT NULL REFERENCES users(id),
  actor_role text NOT NULL CHECK (actor_role IN ('owner', 'supervisor')),
  action text NOT NULL CHECK (action IN ('checked', 'query', 'reply', 'reopened')),
  note text NOT NULL DEFAULT '',
  photo_key text,
  created_at bigint NOT NULL
);
CREATE INDEX idx_reviews_txn ON transaction_reviews(transaction_id, created_at);

CREATE TABLE reviewer_notes (
  id text PRIMARY KEY,
  transaction_id text NOT NULL REFERENCES transactions(id),
  author_id text NOT NULL REFERENCES users(id),
  note text NOT NULL,
  created_at bigint NOT NULL
);
CREATE INDEX idx_reviewer_notes_txn ON reviewer_notes(transaction_id, created_at);

CREATE TABLE cash_count_requests (
  id text PRIMARY KEY,
  supervisor_id text NOT NULL REFERENCES users(id),
  requested_by text NOT NULL REFERENCES users(id),
  note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'submitted')),
  cash_count_id text REFERENCES cash_counts(id),
  requested_at bigint NOT NULL,
  submitted_at bigint
);
CREATE INDEX idx_count_req_sup ON cash_count_requests(supervisor_id, status, requested_at);
CREATE UNIQUE INDEX idx_count_req_one_pending ON cash_count_requests(supervisor_id) WHERE status = 'pending';

CREATE TABLE salary_payees (
  id text PRIMARY KEY,
  name text NOT NULL,
  linked_user_id text REFERENCES users(id),
  is_active boolean NOT NULL DEFAULT true,
  note text NOT NULL DEFAULT '',
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);
CREATE UNIQUE INDEX idx_salary_payee_user ON salary_payees(linked_user_id) WHERE linked_user_id IS NOT NULL;

CREATE TABLE salary_payments (
  id text PRIMARY KEY,
  payee_id text NOT NULL REFERENCES salary_payees(id),
  month text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('salary', 'advance', 'recovery')),
  method text NOT NULL CHECK (method IN ('direct_bank', 'cash_courier', 'recovery')),
  amount_paise bigint NOT NULL,
  payment_date text NOT NULL,
  note text NOT NULL DEFAULT '',
  site_id text REFERENCES sites(id),
  proof_photo_key text,
  created_by text NOT NULL REFERENCES users(id),
  courier_supervisor_id text REFERENCES users(id),
  courier_confirmed_at bigint,
  courier_confirmed_by text REFERENCES users(id),
  courier_deposited_at bigint,
  courier_deposited_by text REFERENCES users(id),
  deposited_amount_paise bigint,
  deposit_slip_key text,
  deposit_mismatch_flag boolean NOT NULL DEFAULT false,
  mismatch_resolved_at bigint,
  mismatch_resolved_by text REFERENCES users(id),
  payee_confirmed_at bigint,
  payee_confirmed_by text REFERENCES users(id),
  cancelled_at bigint,
  cancelled_by text REFERENCES users(id),
  cancel_reason text,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);
CREATE INDEX idx_salary_pay_payee_month ON salary_payments(payee_id, month, created_at);

-- Enable Row Level Security on every table (no anon/authenticated policies => deny-all for PostgREST).
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE supervisor_sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE heads ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE correction_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_handovers ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_counts ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE transaction_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE reviewer_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_count_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE salary_payees ENABLE ROW LEVEL SECURITY;
ALTER TABLE salary_payments ENABLE ROW LEVEL SECURITY;

-- Seed standard categories & heads (matches drizzle/0001_standard_heads.sql)
INSERT INTO categories (id, name_en, name_hi, sort_order, is_active) VALUES
  ('cat_fuel', 'Vehicle & Machine', 'गाड़ी और मशीन', 10, true),
  ('cat_labor', 'Labour & Staff', 'मजदूरी और स्टाफ', 20, true),
  ('cat_site', 'Food & Site', 'राशन और साइट', 30, true),
  ('cat_party', 'Transfer & Party', 'ट्रांसफर और पार्टी', 40, true),
  ('cat_office', 'Office & Others', 'ऑफिस और अन्य', 50, true)
ON CONFLICT (id) DO UPDATE SET
  name_en = EXCLUDED.name_en,
  name_hi = EXCLUDED.name_hi,
  sort_order = EXCLUDED.sort_order,
  is_active = true;

INSERT INTO heads (id, category_id, name_en, name_hi, sort_order, is_active) VALUES
  ('hd_maintenance', 'cat_fuel', 'Maintenance', 'मेंटेनेंस / मरम्मत', 10, true),
  ('hd_petrol', 'cat_fuel', 'Petrol', 'पेट्रोल', 20, true),
  ('hd_diesel', 'cat_fuel', 'Diesel', 'डीज़ल', 30, true),
  ('hd_machine_rent', 'cat_fuel', 'Machine Rent', 'मशीन किराया', 40, true),
  ('hd_peti_contractor', 'cat_labor', 'Peti Contractor', 'पेटी ठेकेदार', 50, true),
  ('hd_labour', 'cat_labor', 'Labour', 'लेबर / मजदूरी', 60, true),
  ('hd_salary', 'cat_labor', 'Salary', 'सैलरी / वेतन', 70, true),
  ('hd_food', 'cat_site', 'Food', 'खाना / नाश्ता', 80, true),
  ('hd_ration', 'cat_site', 'Ration', 'राशन', 90, true),
  ('hd_rent', 'cat_site', 'Rent', 'किराया', 100, true),
  ('hd_electricity', 'cat_site', 'Electricity', 'बिजली बिल', 110, true),
  ('hd_transfer', 'cat_party', 'Transfer', 'ट्रांसफर', 120, true),
  ('hd_party_payment', 'cat_party', 'Party Payment', 'पार्टी पेमेंट', 130, true),
  ('hd_office', 'cat_office', 'Office', 'ऑफिस खर्च', 140, true),
  ('hd_others', 'cat_office', 'Others', 'अन्य खर्च', 150, true)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  name_en = EXCLUDED.name_en,
  name_hi = EXCLUDED.name_hi,
  sort_order = EXCLUDED.sort_order,
  is_active = true;
