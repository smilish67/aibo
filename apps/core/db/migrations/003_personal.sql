CREATE TABLE characters (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 name TEXT NOT NULL, handle TEXT NOT NULL, model_mount_path TEXT NOT NULL, tts_voice_id TEXT NOT NULL,
 tts_config_json TEXT NOT NULL, persona_prompt TEXT NOT NULL, emotion_map_json TEXT NOT NULL,
 manifest_json TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 0 CHECK(is_active IN (0,1)), UNIQUE(workspace_id,handle)
);
CREATE UNIQUE INDEX active_character ON characters(workspace_id) WHERE is_active=1;
CREATE TABLE global_apps (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 owner_id TEXT NOT NULL REFERENCES users(id), slug TEXT NOT NULL, name TEXT NOT NULL, source_artifact_id TEXT,
 manifest_json TEXT NOT NULL, cron_expr TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
 last_run_at TEXT, last_status TEXT, UNIQUE(workspace_id,slug)
);
CREATE TABLE global_app_kv (
 app_id TEXT NOT NULL REFERENCES global_apps(id) ON DELETE CASCADE, key TEXT NOT NULL, value_json TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT (__now__), PRIMARY KEY(app_id,key)
);
CREATE TABLE arcadia_notes (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id), project_id TEXT,
 source_transcript_id TEXT NOT NULL, content_md TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'candidate',
 created_at TEXT NOT NULL DEFAULT (__now__),
 FOREIGN KEY(workspace_id,project_id) REFERENCES projects(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX arcadia_scope ON arcadia_notes(workspace_id,user_id,project_id,created_at);
CREATE TABLE arcadia_morning_questions (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id), pattern_summary TEXT NOT NULL, proposed_rule_md TEXT NOT NULL,
 evidence_transcript_ids_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','dismissed')),
 shown_date TEXT NOT NULL, UNIQUE(workspace_id,user_id,shown_date)
);
CREATE TABLE worker_leases (
 name TEXT PRIMARY KEY, holder TEXT NOT NULL, expires_at TEXT NOT NULL
);
