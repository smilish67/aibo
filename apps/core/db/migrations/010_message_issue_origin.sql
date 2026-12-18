-- Only messages promoted to work items need an incoming link lookup.
CREATE INDEX messages_issue_origin ON messages(linked_issue_id)
 WHERE linked_issue_id IS NOT NULL AND deleted_at IS NULL;
