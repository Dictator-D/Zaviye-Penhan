CREATE TABLE IF NOT EXISTS users (
  phone TEXT PRIMARY KEY,
  pass_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  iterations INTEGER NOT NULL,
  token_version INTEGER NOT NULL DEFAULT 0,
  save_data TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0
);
