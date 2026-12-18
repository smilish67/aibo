ALTER TABLE issues ADD COLUMN search_vector tsvector GENERATED ALWAYS AS
 (to_tsvector('simple',issue_key || ' ' || title || ' ' || description_md)) STORED;
ALTER TABLE messages ADD COLUMN search_vector tsvector GENERATED ALWAYS AS
 (to_tsvector('simple',content_md)) STORED;
CREATE INDEX issues_fts ON issues USING gin(search_vector);
CREATE INDEX messages_fts ON messages USING gin(search_vector);
CREATE FUNCTION forbid_note_edit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' AND pg_trigger_depth()>1 THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'Arcadia notes are append only';
END $$;
CREATE TRIGGER arcadia_append BEFORE UPDATE OR DELETE ON arcadia_notes FOR EACH ROW EXECUTE FUNCTION forbid_note_edit();
