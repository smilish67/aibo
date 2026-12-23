import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { connect, sql } from '../db/connect.ts'

test('upgrade a populated v1 database twice without changing messages, cursors, files or issue IDs', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'aibo-upgrade-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'v1.db')
  const legacy = new DatabaseSync(path)
  try {
    legacy.exec(
      'PRAGMA foreign_keys=ON; CREATE TABLE aibo_migrations(name TEXT PRIMARY KEY,digest TEXT NOT NULL)'
    )
    for (const name of [
      '001_identity.sql',
      '002_work.sql',
      '003_personal.sql',
      '004_search.sqlite.sql'
    ]) {
      const raw = await readFile(new URL('../db/migrations/' + name, import.meta.url), 'utf8')
      legacy.exec(raw.replaceAll('__now__', "strftime('%Y-%m-%dT%H:%M:%fZ','now')"))
      legacy
        .prepare('INSERT INTO aibo_migrations VALUES(?,?)')
        .run(name, createHash('sha256').update(raw).digest('hex'))
    }
    legacy.exec(`INSERT INTO users(id,email,name,password_hash) VALUES('u','example@example.invalid','테스트','!');
      INSERT INTO workspaces(id,name,slug) VALUES('w','제작','production');
      INSERT INTO workspace_members(workspace_id,user_id,role) VALUES('w','u','owner');
      INSERT INTO projects(id,workspace_id,key_prefix,name,next_issue_number) VALUES('p','w','TE','자막',8);
      INSERT INTO channels(id,workspace_id,project_id,name,kind,created_by) VALUES('c','w','p','번역','private','u');
      INSERT INTO channel_members(channel_id,user_id,role) VALUES('c','u','owner');
      INSERT INTO issue_states(id,project_id,name,state_group,color,position) VALUES('s','p','대기','backlog','#fff',1);
      INSERT INTO issues(id,project_id,sequence_id,issue_key,title,state_id,reporter_id,assignee_id)
        VALUES('i','p',7,'TE-7','대본 점검','s','u','u');
      INSERT INTO messages(id,channel_id,author_id,author_type,content_md,linked_issue_id)
        VALUES('m','c','u','user','번역 완료','i');
      INSERT INTO messages(id,channel_id,author_id,author_type,content_md,parent_message_id)
        VALUES('r','c','u','user','확인','m');
      INSERT INTO read_cursors(user_id,channel_id,last_read_message_id,unread_count) VALUES('u','c','m',1);
      INSERT INTO attachments(id,workspace_id,project_id,message_id,filename,mime_type,size_bytes,storage_path,created_by)
        VALUES('a','w','p','m','한국어.srt','text/plain',88,'test-file','u');
      INSERT INTO board_cards(id,project_id,card_type,payload_json,x,y,created_by)
        VALUES('b','p','material','{"title":"번역안"}',33,42,'u')`)
  } finally {
    legacy.close()
  }
  for (const run of [1, 2]) {
    const db = await connect('sqlite:' + path)
    try {
      assert.deepEqual(await db.rows(sql`PRAGMA foreign_key_check`), [])
      assert.deepEqual(
        await db.rows(sql`SELECT m.id,m.content_md,m.linked_issue_id,r.shared_to_channel,
        r.reply_to_id,c.archived_at,c.is_solo,f.filename,k.unread_count
        FROM messages m JOIN messages r ON r.parent_message_id=m.id
        JOIN channels c ON c.id=m.channel_id JOIN read_cursors k ON k.channel_id=c.id
        JOIN attachments f ON f.message_id=m.id`),
        [
          {
            id: 'm',
            content_md: '번역 완료',
            linked_issue_id: 'i',
            shared_to_channel: 0,
            reply_to_id: null,
            archived_at: null,
            is_solo: 0,
            filename: '한국어.srt',
            unread_count: 1
          }
        ],
        'upgrade pass ' + run
      )
      assert.deepEqual(
        await db.rows(
          sql`SELECT i.issue_key,a.user_id FROM issues i JOIN issue_assignees a ON a.issue_id=i.id`
        ),
        [{ issue_key: 'TE-7', user_id: 'u' }]
      )
      // A reversible deletion must not break the source message's reference.
      if (run === 1) {
        assert.equal((await db.one(sql`SELECT id FROM active_issues`))?.id, 'i')
        await db.rows(sql`INSERT INTO work_trash(id,project_id,kind,target_id,label,actor_id)
          VALUES('event','p','issues','i','TE-7','u')`)
        await db.rows(sql`UPDATE issues SET trash_id='event' WHERE id='i'`)
      }
      assert.deepEqual(await db.rows(sql`SELECT id FROM active_issues`), [])
      if (run === 2) {
        await db.rows(sql`DELETE FROM work_trash WHERE id='event'`)
        assert.equal(
          (
            await db.one(sql`SELECT i.issue_key FROM active_issues i JOIN messages m
            ON m.linked_issue_id=i.id WHERE m.id='m'`)
          )?.issue_key,
          'TE-7'
        )
      }
      assert.equal(
        (await db.one(sql`SELECT id FROM messages_fts WHERE messages_fts MATCH '번역'`))?.id,
        'm'
      )
      assert.deepEqual(await db.one(sql`SELECT x,y,payload_json FROM board_cards WHERE id='b'`), {
        x: 33,
        y: 42,
        payload_json: '{"title":"번역안"}'
      })
    } finally {
      await db.close()
    }
  }
})
