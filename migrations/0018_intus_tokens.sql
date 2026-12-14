-- Personal tokens for the Viztus Blender add-on: it lists and downloads the person's own tours.
-- Only a hash of the token is stored; hint is its last four characters, for telling tokens apart.
CREATE TABLE intus_tokens (
  id        TEXT PRIMARY KEY,
  user_id   TEXT NOT NULL,
  name      TEXT NOT NULL,
  hash      TEXT NOT NULL UNIQUE,
  hint      TEXT NOT NULL,
  created   INTEGER NOT NULL,
  last_used INTEGER,
  revoked   INTEGER
);
CREATE INDEX intus_tokens_user ON intus_tokens (user_id, created);
