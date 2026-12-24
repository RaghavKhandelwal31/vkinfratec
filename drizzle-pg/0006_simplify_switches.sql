-- Simplification switches: opt-in per-supervisor cash counts (NULL = off) and throttled last_seen_at
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS cash_count_start_at bigint;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS last_seen_at bigint;
