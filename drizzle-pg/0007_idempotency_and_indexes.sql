-- Idempotency keys: clients may send an Idempotency-Key header on create requests so a retry
-- after a network timeout returns the saved record instead of creating a duplicate.
-- Additive and safe for older app code, which never reads or writes this table.
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key text PRIMARY KEY,
  actor_id text NOT NULL REFERENCES users(id),
  scope text NOT NULL,
  entity_id text NOT NULL,
  created_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_idempotency_actor_created ON idempotency_keys(actor_id, created_at);
ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;

-- The review queue and Daily Summary filter on these columns on every load.
CREATE INDEX IF NOT EXISTS idx_txn_review_open
  ON transactions(created_at)
  WHERE review_status IN ('unreviewed', 'queried');
CREATE INDEX IF NOT EXISTS idx_txn_unverified
  ON transactions(created_at)
  WHERE verification_status = 'unverified';

-- Expected cash for each courier supervisor looks up their salary cash.
CREATE INDEX IF NOT EXISTS idx_salary_pay_courier
  ON salary_payments(courier_supervisor_id)
  WHERE courier_supervisor_id IS NOT NULL;
