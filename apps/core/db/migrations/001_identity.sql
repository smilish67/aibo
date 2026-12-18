-- Common DDL. __now__ is bootstrapped as a UTC ISO timestamp by the migrator.
CREATE TABLE users (
 id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE CHECK(email=lower(email)),
 name TEXT NOT NULL, avatar_url TEXT, password_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (__now__)
);
CREATE TABLE workspaces (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT (__now__)
);
CREATE TABLE workspace_members (
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 role TEXT NOT NULL CHECK(role IN ('owner','member','guest')), PRIMARY KEY (workspace_id,user_id)
);
CREATE INDEX memberships_user ON workspace_members(user_id);
CREATE TABLE projects (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 key_prefix TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', archived_at TEXT,
 next_issue_number INTEGER NOT NULL DEFAULT 1 CHECK(next_issue_number>0),
 UNIQUE(workspace_id,key_prefix), UNIQUE(workspace_id,id)
);
CREATE TABLE project_tab_spaces (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, tabs_json TEXT NOT NULL, active_tab_id TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT (__now__), UNIQUE(project_id,user_id)
);
CREATE TABLE session_anchors (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL, goal_prompt TEXT NOT NULL,
 color_accent TEXT NOT NULL, owned_tab_ids_json TEXT NOT NULL DEFAULT '[]',
 status TEXT NOT NULL CHECK(status IN ('active','waiting_approval','waiting_2fa','completed','archived')),
 created_at TEXT NOT NULL DEFAULT (__now__), closed_at TEXT, UNIQUE(project_id,id)
);
CREATE INDEX anchors_project ON session_anchors(project_id,user_id,status);
CREATE TABLE board_cards (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 card_type TEXT NOT NULL CHECK(card_type IN ('material','live_ref','anchor','artifact')),
 payload_json TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, width REAL, height REAL,
 revision INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT (__now__), updated_at TEXT NOT NULL DEFAULT (__now__)
);
CREATE INDEX board_project ON board_cards(project_id,created_at);
CREATE TABLE auth_sessions (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 device_id TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (__now__), expires_at TEXT NOT NULL
);
CREATE INDEX user_auth ON auth_sessions(user_id,expires_at);
CREATE TABLE google_connections (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 token_ciphertext TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (__now__)
);
CREATE TABLE oauth_states (
 state_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 device_id TEXT NOT NULL, verifier TEXT NOT NULL, expires_at TEXT NOT NULL
);
CREATE TABLE approvals (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id), project_id TEXT, action TEXT NOT NULL, label TEXT NOT NULL,
 payload_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','expired','consumed')),
 created_at TEXT NOT NULL DEFAULT (__now__), resolved_at TEXT, expires_at TEXT,
 FOREIGN KEY (workspace_id,project_id) REFERENCES projects(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX approvals_queue ON approvals(workspace_id,user_id,status);
CREATE TABLE auth_challenges (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, project_id TEXT NOT NULL,
 user_id TEXT NOT NULL REFERENCES users(id), device_id TEXT NOT NULL, anchor_id TEXT NOT NULL,
 approval_id TEXT NOT NULL REFERENCES approvals(id) ON DELETE CASCADE, label TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (__now__), expires_at TEXT NOT NULL, consumed_at TEXT,
 FOREIGN KEY(workspace_id,project_id) REFERENCES projects(workspace_id,id) ON DELETE CASCADE,
 FOREIGN KEY(project_id,anchor_id) REFERENCES session_anchors(project_id,id) ON DELETE CASCADE
);
CREATE INDEX challenge_expiry ON auth_challenges(expires_at,consumed_at);
