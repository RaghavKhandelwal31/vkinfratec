ALTER TABLE cash_counts ADD COLUMN request_id text;

CREATE TABLE cash_count_requests (
  id text PRIMARY KEY NOT NULL,
  supervisor_id text NOT NULL REFERENCES users(id),
  requested_by text NOT NULL REFERENCES users(id),
  note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending',
  cash_count_id text REFERENCES cash_counts(id),
  requested_at integer NOT NULL,
  submitted_at integer
);
CREATE INDEX idx_count_req_sup ON cash_count_requests(supervisor_id, status, requested_at);
CREATE UNIQUE INDEX idx_count_req_one_pending ON cash_count_requests(supervisor_id) WHERE status = 'pending';
