-- Intus admin: who may make virtual tours, the tours themselves, uploaded material,
-- the Spirula versions that process it and the processing jobs.

-- People with access to Intus admin, and what the service owner has set for them.
CREATE TABLE intus_access (
  user_id  TEXT PRIMARY KEY,               -- users.id
  enabled  INTEGER NOT NULL DEFAULT 1,
  country  TEXT,                           -- ISO code, e.g. SE
  company  TEXT,                           -- broker firm / company
  brand    TEXT,                           -- JSON: { eyebrow, color, logo } for the tour start screen
  versions TEXT,                           -- JSON list of Spirula version ids; NULL = the default version only
  created  INTEGER NOT NULL,
  updated  INTEGER NOT NULL
);

-- Spirula builds that can process tours. Each is a worker image (and, on a GPU cloud, an endpoint).
CREATE TABLE spirula_versions (
  id        TEXT PRIMARY KEY,              -- e.g. v2026.11.12
  label     TEXT NOT NULL,
  image     TEXT,                          -- container image, e.g. ghcr.io/olisil/intus-worker:spirula-v2026.11.12
  endpoint  TEXT,                          -- GPU cloud endpoint id (RunPod serverless) for this image
  status    TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'testing', 'retired')),
  is_default INTEGER NOT NULL DEFAULT 0,
  notes     TEXT,
  created   INTEGER NOT NULL
);
INSERT INTO spirula_versions (id, label, image, status, is_default, notes, created)
  VALUES ('v2026.11.12', 'Spirula 2026.11.12', 'ghcr.io/olisil/intus-worker:spirula-v2026.11.12', 'active', 1,
          'First cloud version. Masks people, depth and normals, adaptive frame rate.', 1795795200000);

-- One row per tour (the link name is the id, as in ?t=<id>).
CREATE TABLE intus_tours (
  id        TEXT PRIMARY KEY,              -- link name, also the folder in the tour store
  owner_id  TEXT NOT NULL,
  company   TEXT,
  title     TEXT NOT NULL,
  subtitle  TEXT,                          -- usually the address
  eyebrow   TEXT,                          -- small label above the title, usually the broker
  lang      TEXT NOT NULL DEFAULT 'sv',
  status    TEXT NOT NULL DEFAULT 'draft'
            CHECK (status IN ('draft', 'queued', 'processing', 'ready', 'failed')),
  version_id TEXT,                         -- Spirula version of the latest processing
  settings  TEXT,                          -- JSON: the simplified processing settings last used
  published INTEGER NOT NULL DEFAULT 0,    -- files are in the tour store and the link works
  imported  INTEGER NOT NULL DEFAULT 0,    -- found in the tour store (made before Intus admin)
  created   INTEGER NOT NULL,
  updated   INTEGER NOT NULL
);
CREATE INDEX intus_tours_owner ON intus_tours (owner_id, updated);

-- Uploaded material (videos and photos) for a tour, stored in the EU upload store.
CREATE TABLE intus_uploads (
  id        TEXT PRIMARY KEY,
  tour_id   TEXT NOT NULL REFERENCES intus_tours (id) ON DELETE CASCADE,
  name      TEXT NOT NULL,                 -- original file name
  size      INTEGER NOT NULL,
  type      TEXT,
  r2_key    TEXT NOT NULL,
  upload_id TEXT,                          -- multipart upload in progress
  status    TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'done')),
  created   INTEGER NOT NULL
);
CREATE INDEX intus_uploads_tour ON intus_uploads (tour_id, created);

-- Processing jobs. A GPU worker claims a queued job, reports progress and delivers the tour files.
CREATE TABLE intus_jobs (
  id        TEXT PRIMARY KEY,
  tour_id   TEXT NOT NULL REFERENCES intus_tours (id) ON DELETE CASCADE,
  version_id TEXT NOT NULL,
  settings  TEXT NOT NULL,                 -- JSON
  status    TEXT NOT NULL DEFAULT 'queued'
            CHECK (status IN ('queued', 'running', 'done', 'failed', 'cancelled')),
  step      TEXT,                          -- frames | masks | cameras | depth | training | tour | upload
  progress  REAL NOT NULL DEFAULT 0,       -- 0..1 over the whole job
  log       TEXT NOT NULL DEFAULT '',      -- the last lines the worker sent
  worker    TEXT,
  dispatch  TEXT,                          -- GPU cloud request id, when one was started for this job
  error     TEXT,
  result    TEXT,                          -- JSON: splats, file sizes, durations
  created_by TEXT NOT NULL,
  created   INTEGER NOT NULL,
  started   INTEGER,
  heartbeat INTEGER,
  finished  INTEGER
);
CREATE INDEX intus_jobs_status ON intus_jobs (status, created);
CREATE INDEX intus_jobs_tour ON intus_jobs (tour_id, created);
