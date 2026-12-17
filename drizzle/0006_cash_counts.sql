CREATE TABLE cash_counts (
  id text PRIMARY KEY NOT NULL,
  supervisor_id text NOT NULL REFERENCES users(id),
  counted_paise integer NOT NULL,
  expected_paise integer NOT NULL,
  difference_paise integer NOT NULL,
  note text NOT NULL DEFAULT '',
  count_kind text NOT NULL DEFAULT 'weekly',
  is_baseline_accepted integer NOT NULL DEFAULT 0,
  accepted_by text REFERENCES users(id),
  accepted_at integer,
  created_at integer NOT NULL
);
CREATE INDEX idx_cash_counts_sup_created ON cash_counts(supervisor_id, created_at);
