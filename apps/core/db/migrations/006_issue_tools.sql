-- Optional extensions. Existing issues and pinned references retain their IDs.
CREATE TABLE issue_details (
 issue_id TEXT PRIMARY KEY REFERENCES issues(id) ON DELETE CASCADE,
 parent_id TEXT REFERENCES issues(id) ON DELETE SET NULL,
 start_date TEXT, archived_at TEXT, sort_order DOUBLE PRECISION,
 links_json TEXT NOT NULL DEFAULT '[]', related_json TEXT NOT NULL DEFAULT '[]',
 CHECK(parent_id IS NULL OR parent_id<>issue_id)
);
CREATE INDEX issue_children ON issue_details(parent_id);
CREATE TABLE issue_assignees (
 issue_id TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(issue_id,user_id)
);
INSERT INTO issue_assignees(issue_id,user_id,position)
 SELECT id,assignee_id,0 FROM issues WHERE assignee_id IS NOT NULL;
CREATE INDEX issue_assigned_user ON issue_assignees(user_id,issue_id);
CREATE TABLE issue_subscriptions (
 issue_id TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(issue_id,user_id)
);
CREATE TABLE issue_activity (
 id TEXT PRIMARY KEY, issue_id TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
 actor_id TEXT REFERENCES users(id) ON DELETE SET NULL, changes_json TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (__now__)
);
CREATE INDEX issue_activity_by_issue ON issue_activity(issue_id,created_at);
CREATE TABLE issue_views (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
 config_json TEXT NOT NULL, locked INTEGER NOT NULL DEFAULT 0 CHECK(locked IN (0,1))
);
CREATE INDEX issue_views_by_project ON issue_views(project_id,owner_id);
CREATE TABLE issue_settings (
 project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
 intake INTEGER NOT NULL DEFAULT 0 CHECK(intake IN (0,1)),
 cycles INTEGER NOT NULL DEFAULT 1 CHECK(cycles IN (0,1)),
 modules INTEGER NOT NULL DEFAULT 1 CHECK(modules IN (0,1)),
 views INTEGER NOT NULL DEFAULT 1 CHECK(views IN (0,1)), timezone TEXT NOT NULL DEFAULT 'Asia/Seoul'
);
CREATE TABLE issue_intake (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 author_id TEXT REFERENCES users(id) ON DELETE SET NULL, title TEXT NOT NULL,
 description_md TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, snoozed_until TEXT,
 issue_id TEXT REFERENCES issues(id) ON DELETE SET NULL, created_at TEXT NOT NULL DEFAULT (__now__)
);
CREATE INDEX issue_intake_by_project ON issue_intake(project_id,status,created_at);
