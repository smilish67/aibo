-- A human delete is reversible. Keep an issue's identity and all of its
-- children, history and references while excluding it from active queries.
-- Each deletion gets a fresh key so an old Undo cannot undo a later delete.
CREATE TABLE work_trash (
 id TEXT PRIMARY KEY,
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('issues','cycles','modules','labels')),
 target_id TEXT NOT NULL,
 label TEXT NOT NULL,
 actor_id TEXT NOT NULL,
 deleted_at TEXT NOT NULL DEFAULT (__now__),
 snapshot_json TEXT NOT NULL DEFAULT '{}',
 UNIQUE(project_id,kind,target_id)
);
CREATE INDEX project_trash_time ON work_trash(project_id,deleted_at,id);
ALTER TABLE issues ADD COLUMN trash_id TEXT REFERENCES work_trash(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX issue_trash_id ON issues(trash_id) WHERE trash_id IS NOT NULL;
CREATE VIEW active_issues AS SELECT * FROM issues WHERE trash_id IS NULL;
