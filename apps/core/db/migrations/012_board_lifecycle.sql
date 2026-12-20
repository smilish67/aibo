-- Detach a card without deleting an underlying file, message, issue or session.
-- Project documents already own their archive flag and revision history.
ALTER TABLE board_cards ADD COLUMN removed_at TEXT;
ALTER TABLE board_cards ADD COLUMN personal INTEGER NOT NULL DEFAULT 0 CHECK(personal IN (0,1));
CREATE INDEX board_visibility ON board_cards(project_id,removed_at,created_at,id);
