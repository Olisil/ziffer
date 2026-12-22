-- Keys that let an AI agent (an MCP connection) use one of Nassau's services as the person who made the key.
-- Only a hash of the key is kept; the key itself is shown once.
CREATE TABLE IF NOT EXISTS service_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  service TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  name TEXT NOT NULL,
  created INTEGER NOT NULL,
  last_used INTEGER,
  revoked INTEGER
);
CREATE INDEX IF NOT EXISTS service_keys_user ON service_keys (user_id, service);
