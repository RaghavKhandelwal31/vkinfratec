CREATE TABLE correction_requests (
  id text PRIMARY KEY NOT NULL,
  transaction_id text NOT NULL REFERENCES transactions(id),
  requested_by text NOT NULL REFERENCES users(id),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  orig_amount_paise integer NOT NULL,
  new_amount_paise integer,
  orig_type text NOT NULL,
  new_type text,
  orig_site_id text NOT NULL,
  new_site_id text,
  orig_mode text NOT NULL,
  new_mode text,
  reviewed_by text REFERENCES users(id),
  reviewed_at integer,
  review_note text,
  created_at integer NOT NULL
);
CREATE INDEX idx_corr_txn ON correction_requests(transaction_id, created_at);
CREATE INDEX idx_corr_status ON correction_requests(status, created_at);
CREATE UNIQUE INDEX idx_corr_one_pending ON correction_requests(transaction_id) WHERE status = 'pending';
