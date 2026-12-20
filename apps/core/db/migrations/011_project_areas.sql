-- A project's board and documents are shared. Existing tab rows are the main
-- area. Private host paths and per-area layouts never enter board payloads.
CREATE TABLE project_areas (
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 id TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('managed','folder','worktree')),
 folder TEXT, host TEXT NOT NULL DEFAULT 'local', branch TEXT,
 tabs_json TEXT, active_tab_id TEXT, created_at TEXT NOT NULL DEFAULT (__now__),
 PRIMARY KEY(project_id,user_id,id),
 UNIQUE(project_id,user_id,name)
);
ALTER TABLE session_anchors ADD COLUMN area_id TEXT NOT NULL DEFAULT 'main';
CREATE INDEX anchors_area ON session_anchors(project_id,user_id,area_id);
CREATE TABLE desktop_preferences (
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 value_json TEXT NOT NULL, PRIMARY KEY(workspace_id,user_id)
);
