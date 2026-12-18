-- One document per material card. Moving the card and saving a document use
-- distinct revisions. Deleting a project cascades through the board.
CREATE TABLE project_documents (
 card_id TEXT PRIMARY KEY REFERENCES board_cards(id) ON DELETE CASCADE,
 title TEXT NOT NULL, default_mode TEXT NOT NULL CHECK(default_mode IN ('page','edgeless')),
 is_template INTEGER NOT NULL DEFAULT 0 CHECK(is_template IN (0,1)),
 snapshot_b64 TEXT, plain_text TEXT NOT NULL DEFAULT '',
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
 updated_at TEXT NOT NULL DEFAULT (__now__), edited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
 archived_at TEXT
);
CREATE INDEX document_recent ON project_documents(updated_at DESC,card_id);
CREATE TABLE document_versions (
 card_id TEXT NOT NULL REFERENCES project_documents(card_id) ON DELETE CASCADE,
 revision INTEGER NOT NULL, title TEXT NOT NULL, snapshot_b64 TEXT, plain_text TEXT NOT NULL,
 default_mode TEXT NOT NULL CHECK(default_mode IN ('page','edgeless')),
 references_json TEXT NOT NULL DEFAULT '[]',
 edited_by TEXT REFERENCES users(id) ON DELETE SET NULL, updated_at TEXT NOT NULL,
 saved_at TEXT NOT NULL DEFAULT (__now__), PRIMARY KEY(card_id,revision)
);
CREATE TABLE document_links (
 source_id TEXT NOT NULL REFERENCES project_documents(card_id) ON DELETE CASCADE,
 target_id TEXT NOT NULL REFERENCES project_documents(card_id) ON DELETE CASCADE,
 PRIMARY KEY(source_id,target_id), CHECK(source_id<>target_id)
);
CREATE INDEX document_backlinks ON document_links(target_id,source_id);
CREATE TABLE document_assets (
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, blob_key TEXT NOT NULL,
 attachment_id TEXT NOT NULL UNIQUE REFERENCES attachments(id) ON DELETE CASCADE,
 sha256 TEXT NOT NULL, PRIMARY KEY(project_id,blob_key)
);
