CREATE VIRTUAL TABLE issues_fts USING fts5(id UNINDEXED,issue_key,title,description_md);
CREATE VIRTUAL TABLE messages_fts USING fts5(id UNINDEXED,content_md);
CREATE TRIGGER issue_insert AFTER INSERT ON issues BEGIN
 INSERT INTO issues_fts VALUES(new.id,new.issue_key,new.title,new.description_md);
END;
CREATE TRIGGER issue_update AFTER UPDATE ON issues BEGIN
 DELETE FROM issues_fts WHERE id=old.id;
 INSERT INTO issues_fts VALUES(new.id,new.issue_key,new.title,new.description_md);
END;
CREATE TRIGGER issue_delete AFTER DELETE ON issues BEGIN DELETE FROM issues_fts WHERE id=old.id; END;
CREATE TRIGGER message_insert AFTER INSERT ON messages BEGIN
 INSERT INTO messages_fts VALUES(new.id,new.content_md);
END;
CREATE TRIGGER message_update AFTER UPDATE ON messages BEGIN
 DELETE FROM messages_fts WHERE id=old.id;
 INSERT INTO messages_fts SELECT new.id,new.content_md WHERE new.deleted_at IS NULL;
END;
CREATE TRIGGER message_delete AFTER DELETE ON messages BEGIN DELETE FROM messages_fts WHERE id=old.id; END;
CREATE TRIGGER note_lock BEFORE UPDATE ON arcadia_notes BEGIN SELECT RAISE(ABORT,'Arcadia notes are append only'); END;
CREATE TRIGGER note_removal BEFORE DELETE ON arcadia_notes WHEN
 EXISTS(SELECT 1 FROM workspaces WHERE id=old.workspace_id) AND
 (old.project_id IS NULL OR EXISTS(SELECT 1 FROM projects WHERE id=old.project_id))
 BEGIN SELECT RAISE(ABORT,'Arcadia notes are append only'); END;
