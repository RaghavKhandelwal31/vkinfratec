ALTER TABLE transactions ADD COLUMN received_source text;
ALTER TABLE transactions ADD COLUMN payer_name text;
ALTER TABLE transactions ADD COLUMN verification_status text;
ALTER TABLE transactions ADD COLUMN verified_by text REFERENCES users(id);
ALTER TABLE transactions ADD COLUMN verified_at integer;

CREATE TABLE cash_handovers (
  id text PRIMARY KEY NOT NULL,
  owner_id text NOT NULL REFERENCES users(id),
  supervisor_id text NOT NULL REFERENCES users(id),
  site_id text NOT NULL REFERENCES sites(id),
  amount_paise integer NOT NULL,
  mode text NOT NULL,
  handover_date text NOT NULL,
  note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending',
  dispute_reason text,
  responded_at integer,
  transaction_id text UNIQUE REFERENCES transactions(id),
  created_at integer NOT NULL
);
CREATE INDEX idx_handover_sup_status ON cash_handovers(supervisor_id, status, created_at);
