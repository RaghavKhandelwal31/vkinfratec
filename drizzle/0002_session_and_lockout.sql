ALTER TABLE users ADD COLUMN session_version integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN lockout_count integer NOT NULL DEFAULT 0;
