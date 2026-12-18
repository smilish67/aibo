CREATE TABLE issue_states (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 name TEXT NOT NULL, state_group TEXT NOT NULL CHECK(state_group IN ('backlog','unstarted','started','completed','cancelled')),
 color TEXT NOT NULL, position INTEGER NOT NULL, UNIQUE(project_id,id), UNIQUE(project_id,name)
);
CREATE TABLE cycles (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL,
 start_date TEXT, end_date TEXT, status TEXT NOT NULL, UNIQUE(project_id,id)
);
CREATE TABLE modules (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', lead_id TEXT REFERENCES users(id), UNIQUE(project_id,id)
);
CREATE TABLE labels (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 name TEXT NOT NULL, color TEXT NOT NULL, UNIQUE(project_id,id), UNIQUE(project_id,name)
);
CREATE TABLE issues (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, sequence_id INTEGER NOT NULL CHECK(sequence_id>0),
 issue_key TEXT NOT NULL, title TEXT NOT NULL, description_md TEXT NOT NULL DEFAULT '', state_id TEXT NOT NULL,
 priority TEXT NOT NULL DEFAULT 'none' CHECK(priority IN ('urgent','high','medium','low','none')),
 assignee_id TEXT REFERENCES users(id), reporter_id TEXT NOT NULL REFERENCES users(id), cycle_id TEXT, module_id TEXT, due_date TEXT,
 created_at TEXT NOT NULL DEFAULT (__now__), updated_at TEXT NOT NULL DEFAULT (__now__),
 FOREIGN KEY(project_id,state_id) REFERENCES issue_states(project_id,id),
 FOREIGN KEY(project_id,cycle_id) REFERENCES cycles(project_id,id),
 FOREIGN KEY(project_id,module_id) REFERENCES modules(project_id,id),
 UNIQUE(project_id,id), UNIQUE(project_id,sequence_id), UNIQUE(project_id,issue_key)
);
CREATE INDEX issue_filters ON issues(project_id,state_id,priority,assignee_id);
CREATE TABLE issue_labels (
 project_id TEXT NOT NULL, issue_id TEXT NOT NULL, label_id TEXT NOT NULL,
 FOREIGN KEY(project_id,issue_id) REFERENCES issues(project_id,id) ON DELETE CASCADE,
 FOREIGN KEY(project_id,label_id) REFERENCES labels(project_id,id) ON DELETE CASCADE, PRIMARY KEY(issue_id,label_id)
);
CREATE TABLE issue_comments (
 id TEXT PRIMARY KEY, issue_id TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
 author_id TEXT NOT NULL, author_type TEXT NOT NULL CHECK(author_type IN ('user','aibo')),
 body_md TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (__now__)
);
CREATE INDEX issue_comments_time ON issue_comments(issue_id,created_at);
CREATE TABLE channels (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, project_id TEXT,
 name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('public','private','dm','group_dm')), topic TEXT NOT NULL DEFAULT '',
 created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (__now__),
 FOREIGN KEY(workspace_id,project_id) REFERENCES projects(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX channel_workspace ON channels(workspace_id,project_id);
CREATE TABLE channel_members (
 channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 role TEXT NOT NULL DEFAULT 'member', notify_level TEXT NOT NULL DEFAULT 'all', joined_at TEXT NOT NULL DEFAULT (__now__),
 PRIMARY KEY(channel_id,user_id)
);
CREATE TABLE messages (
 id TEXT PRIMARY KEY, channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE, parent_message_id TEXT,
 author_id TEXT NOT NULL, author_type TEXT NOT NULL CHECK(author_type IN ('user','aibo')),
 client_msg_id TEXT, content_md TEXT NOT NULL, is_pinned INTEGER NOT NULL DEFAULT 0 CHECK(is_pinned IN (0,1)),
 linked_issue_id TEXT REFERENCES issues(id) ON DELETE SET NULL,
 created_at TEXT NOT NULL DEFAULT (__now__), edited_at TEXT, deleted_at TEXT,
 UNIQUE(channel_id,id), UNIQUE(channel_id,author_id,client_msg_id),
 FOREIGN KEY(channel_id,parent_message_id) REFERENCES messages(channel_id,id) ON DELETE CASCADE
);
CREATE INDEX messages_history ON messages(channel_id,parent_message_id,created_at DESC,id DESC);
CREATE TABLE message_reactions (
 message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 emoji TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (__now__), PRIMARY KEY(message_id,user_id,emoji)
);
CREATE TABLE attachments (
 id TEXT PRIMARY KEY, message_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
 project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, filename TEXT NOT NULL, mime_type TEXT NOT NULL,
 size_bytes BIGINT NOT NULL CHECK(size_bytes>=0), storage_path TEXT NOT NULL,
 created_by TEXT NOT NULL REFERENCES users(id), workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 created_at TEXT NOT NULL DEFAULT (__now__)
);
CREATE INDEX attachment_message ON attachments(message_id);
CREATE TABLE read_cursors (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
 last_read_message_id TEXT, unread_count INTEGER NOT NULL DEFAULT 0 CHECK(unread_count>=0),
 updated_at TEXT NOT NULL DEFAULT (__now__), PRIMARY KEY(user_id,channel_id),
 FOREIGN KEY(channel_id,last_read_message_id) REFERENCES messages(channel_id,id)
);
