-- Existing channels stay open and existing replies keep their thread-only visibility.
ALTER TABLE channels ADD COLUMN archived_at TEXT;
ALTER TABLE channels ADD COLUMN is_solo INTEGER NOT NULL DEFAULT 0 CHECK(is_solo IN (0,1));
ALTER TABLE messages ADD COLUMN reply_to_id TEXT REFERENCES messages(id) ON DELETE SET NULL;
ALTER TABLE messages ADD COLUMN shared_to_channel INTEGER NOT NULL DEFAULT 0 CHECK(shared_to_channel IN (0,1));
CREATE INDEX messages_quoted ON messages(reply_to_id) WHERE reply_to_id IS NOT NULL;
CREATE INDEX channels_active ON channels(workspace_id,archived_at,kind);
