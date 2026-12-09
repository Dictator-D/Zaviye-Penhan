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

-- Idempotent AI replies (clientMsgId -> stored reply, kept 30 minutes; pruned by the Worker)
CREATE TABLE IF NOT EXISTS ai_replies (
  k TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_replies_created ON ai_replies(created_at);

-- Replay protection for reward / purchase endpoints (X-ZP-Nonce per user, kept 30 minutes)
CREATE TABLE IF NOT EXISTS req_nonces (
  k TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS req_nonces_created ON req_nonces(created_at);
