-- Work roles (custom categories) and per-user Daily Work vs Cash Ledger access flags
CREATE TABLE IF NOT EXISTS work_roles (
  id text PRIMARY KEY,
  name text NOT NULL UNIQUE,
  is_active boolean NOT NULL DEFAULT true,
  created_at bigint NOT NULL
);

ALTER TABLE work_roles ENABLE ROW LEVEL SECURITY;

INSERT INTO work_roles (id, name, is_active, created_at) VALUES
  ('wrl_supervisor', 'Supervisor', true, 1735689600000),
  ('wrl_site_staff', 'Site Staff', true, 1735689600000),
  ('wrl_storekeeper', 'Storekeeper', true, 1735689600000),
  ('wrl_foreman', 'Foreman', true, 1735689600000),
  ('wrl_operator', 'Operator', true, 1735689600000),
  ('wrl_mechanic', 'Mechanic', true, 1735689600000)
ON CONFLICT (name) DO NOTHING;

ALTER TABLE users ADD COLUMN IF NOT EXISTS work_role text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS has_ops_access boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS has_cash_access boolean NOT NULL DEFAULT true;
