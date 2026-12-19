CREATE TABLE reviewer_notes (
  id text PRIMARY KEY NOT NULL,
  transaction_id text NOT NULL REFERENCES transactions(id),
  author_id text NOT NULL REFERENCES users(id),
  note text NOT NULL,
  created_at integer NOT NULL
);
CREATE INDEX idx_reviewer_notes_txn ON reviewer_notes(transaction_id, created_at);
