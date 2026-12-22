-- Companies: a shared space across Nassau's services. People belong to a company as owner, Pro (edits) or
-- Basic (views). Chopper keeps company kitchens, Probe projects can be connected so that the company's
-- people get the same access there, and a company can be tied to the company name tours are shared under
-- in Viztus Studio.
CREATE TABLE IF NOT EXISTS orgs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT,                       -- brand colour, e.g. #2F3C33
  logo TEXT,                        -- https URL of a logo
  viztus_company TEXT,              -- the company name tours are shared under in Viztus Studio (set by the service owner)
  created_by TEXT NOT NULL,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  archived INTEGER                  -- when the owner removed it; the owner can bring it back
);

CREATE TABLE IF NOT EXISTS org_members (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'pro', 'basic')),
  added_by TEXT,
  created INTEGER NOT NULL,
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX IF NOT EXISTS org_members_user ON org_members (user_id);

-- Invitations by email. Accepted the first time someone signs in with that verified address.
-- services: JSON list of services the invitation also opens (e.g. ["chopper"]).
CREATE TABLE IF NOT EXISTS org_invites (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('pro', 'basic')),
  services TEXT,
  invited_by TEXT NOT NULL,
  created INTEGER NOT NULL,
  accepted_by TEXT,
  accepted_at INTEGER,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS org_invites_email ON org_invites (email);

-- A Probe project connected to a company; its people get the same access through the company.
ALTER TABLE projects ADD COLUMN org_id TEXT;
-- Project members who are there because of a company (removed again when they leave it).
ALTER TABLE project_members ADD COLUMN via_org TEXT;
