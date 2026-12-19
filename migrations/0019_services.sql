-- Other Nassau services that share Probe's sign-in and get their access from here (first: Chopper).
-- Probe is the hub: it decides who may use a service, and the service asks Probe (api/services).
CREATE TABLE IF NOT EXISTS service_access (
  user_id TEXT NOT NULL,
  service TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  added_by TEXT,
  created INTEGER NOT NULL,
  PRIMARY KEY (user_id, service)
);
CREATE INDEX IF NOT EXISTS service_access_service ON service_access (service);

-- Invitations by email to a service. The access is granted the first time someone signs in with
-- that verified address (or right away when the address already belongs to a Probe user).
CREATE TABLE IF NOT EXISTS service_invites (
  id TEXT PRIMARY KEY,
  service TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  invited_by TEXT NOT NULL,
  created INTEGER NOT NULL,
  accepted_by TEXT,
  accepted_at INTEGER,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS service_invites_email ON service_invites (email, service);
