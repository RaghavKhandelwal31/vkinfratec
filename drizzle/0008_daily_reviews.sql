ALTER TABLE transactions ADD COLUMN review_status text NOT NULL DEFAULT 'unreviewed';
ALTER TABLE transactions ADD COLUMN reviewed_by text REFERENCES users(id);
ALTER TABLE transactions ADD COLUMN reviewed_at integer;

CREATE TABLE transaction_reviews (
  id text PRIMARY KEY NOT NULL,
  transaction_id text NOT NULL REFERENCES transactions(id),
  actor_id text NOT NULL REFERENCES users(id),
  actor_role text NOT NULL,
  action text NOT NULL,
  note text NOT NULL DEFAULT '',
  photo_key text,
  created_at integer NOT NULL
);
CREATE INDEX idx_reviews_txn ON transaction_reviews(transaction_id, created_at);
