CREATE TABLE users (
  github_id INTEGER PRIMARY KEY,
  login TEXT NOT NULL,
  avatar_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  github_id INTEGER NOT NULL REFERENCES users(github_id),
  access_token TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  flash TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE courses_cache (
  id TEXT PRIMARY KEY,
  repo TEXT NOT NULL,
  project TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  language TEXT NOT NULL,
  topics TEXT NOT NULL,
  difficulty TEXT NOT NULL,
  prerequisites TEXT NOT NULL,
  estimated_hours REAL,
  stages TEXT NOT NULL,
  result_schema INTEGER NOT NULL,
  synced_at TEXT NOT NULL,
  position INTEGER NOT NULL
);

CREATE TABLE progress (
  github_id INTEGER NOT NULL REFERENCES users(github_id),
  course_id TEXT NOT NULL,
  fork_repo TEXT,
  summary_status TEXT,
  passed INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  stages TEXT,
  last_run_url TEXT,
  last_commit TEXT,
  last_source TEXT,
  last_graded_at TEXT,
  last_refresh_at TEXT,
  refresh_state TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (github_id, course_id)
);

CREATE TABLE result_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  github_id INTEGER NOT NULL REFERENCES users(github_id),
  course_id TEXT NOT NULL,
  source TEXT NOT NULL,
  run_url TEXT,
  commit_sha TEXT,
  result_json TEXT NOT NULL,
  result_hash TEXT,
  graded_at TEXT NOT NULL,
  imported_at TEXT NOT NULL
);
CREATE INDEX idx_snapshots_user_course ON result_snapshots(github_id, course_id, imported_at);
CREATE UNIQUE INDEX idx_snapshots_run ON result_snapshots(github_id, course_id, run_url) WHERE run_url IS NOT NULL;
CREATE UNIQUE INDEX idx_snapshots_upload ON result_snapshots(github_id, course_id, graded_at, result_hash) WHERE source = 'upload';
