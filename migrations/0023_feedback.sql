-- Feedback from visitors on a website: a rating with an optional comment from the feedback button,
-- or a yes/no answer to "Was this page helpful?". Answers belong to a visit but hold nothing about the person.
CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY,            -- made in the browser, so a comment added a moment later updates the same answer
  env_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  path TEXT NOT NULL,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL,             -- 'rate' (feedback button) or 'help' (helpful question)
  rating INTEGER,                 -- 1 to 5, for 'rate'
  helpful INTEGER,                -- 1 or 0, for 'help'
  comment TEXT,
  sel TEXT,                       -- the element the visitor pointed at, as in clicks.sel
  ei INTEGER,
  label TEXT,                     -- a few words of that element's text, to recognise it by
  device TEXT,
  country TEXT
);
CREATE INDEX IF NOT EXISTS feedback_env_ts ON feedback (env_id, ts);
CREATE INDEX IF NOT EXISTS feedback_session ON feedback (session_id);
-- A website's feedback settings as JSON; NULL means feedback is off.
ALTER TABLE environments ADD COLUMN feedback TEXT;
