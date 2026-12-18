CREATE TABLE salary_payees (
  id text PRIMARY KEY NOT NULL,
  name text NOT NULL,
  linked_user_id text REFERENCES users(id),
  is_active integer NOT NULL DEFAULT 1,
  note text NOT NULL DEFAULT '',
  created_at integer NOT NULL,
  updated_at integer NOT NULL
);
CREATE UNIQUE INDEX idx_salary_payee_user ON salary_payees(linked_user_id) WHERE linked_user_id IS NOT NULL;

CREATE TABLE salary_payments (
  id text PRIMARY KEY NOT NULL,
  payee_id text NOT NULL REFERENCES salary_payees(id),
  month text NOT NULL,
  kind text NOT NULL,
  method text NOT NULL,
  amount_paise integer NOT NULL,
  payment_date text NOT NULL,
  note text NOT NULL DEFAULT '',
  site_id text REFERENCES sites(id),
  proof_photo_key text,
  created_by text NOT NULL REFERENCES users(id),
  courier_supervisor_id text REFERENCES users(id),
  courier_confirmed_at integer,
  courier_confirmed_by text REFERENCES users(id),
  courier_deposited_at integer,
  courier_deposited_by text REFERENCES users(id),
  deposited_amount_paise integer,
  deposit_slip_key text,
  deposit_mismatch_flag integer NOT NULL DEFAULT 0,
  mismatch_resolved_at integer,
  mismatch_resolved_by text REFERENCES users(id),
  payee_confirmed_at integer,
  payee_confirmed_by text REFERENCES users(id),
  cancelled_at integer,
  cancelled_by text REFERENCES users(id),
  cancel_reason text,
  created_at integer NOT NULL,
  updated_at integer NOT NULL
);
CREATE INDEX idx_salary_pay_payee_month ON salary_payments(payee_id, month, created_at);
CREATE INDEX idx_salary_pay_courier ON salary_payments(courier_supervisor_id, cancelled_at, courier_confirmed_at, courier_deposited_at);
