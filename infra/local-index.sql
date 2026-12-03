-- SQLite local index foundation. Not wired to project persistence yet.
PRAGMA user_version = 1;
CREATE TABLE IF NOT EXISTS project_index (
 project_id TEXT PRIMARY KEY,
 revision INTEGER NOT NULL CHECK (revision >= 0),
 schema_version TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
