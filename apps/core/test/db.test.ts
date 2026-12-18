import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { connect, sql } from '../db/connect.ts'
import { createApp } from '../src/app.ts'

const url = process.env.TEST_DATABASE_URL ?? 'sqlite::memory:'
test('core health checks a migrated database', async (t) => {
  const db = await connect(url)
  const app = await createApp(db)
  t.after(() => app.close())
  const result = await app.inject({ method: 'GET', url: '/health' })
  assert.equal(result.statusCode, 200)
  assert.equal(result.json().database, db.dialect)
  assert(result.json().migrations >= 4)
})
test('relational boundaries, FTS and append-only notes', async (t) => {
  const db = await connect(url)
  const key = randomUUID()
  const other = randomUUID()
  t.after(async () => {
    await db.rows(sql`DELETE FROM workspaces WHERE id=${key}`)
    await db.rows(sql`DELETE FROM users WHERE id=${key}`)
    await db.close()
  })
  await db.transaction(async (tx) => {
    await tx.rows(
      sql`INSERT INTO users(id,email,name,password_hash) VALUES(${key},${key + '@test.local'},'Tester','!')`
    )
    await tx.rows(sql`INSERT INTO workspaces(id,name,slug) VALUES(${key},'Aibo',${key})`)
    for (const p of [key, other]) {
      await tx.rows(
        sql`INSERT INTO projects(id,workspace_id,key_prefix,name) VALUES(${p},${key},${p === key ? 'DR' : 'AI'},'A')`
      )
      await tx.rows(
        sql`INSERT INTO channels(id,workspace_id,name,kind,created_by) VALUES(${p},${key},'공지','public',${key})`
      )
    }
    await tx.rows(
      sql`INSERT INTO issue_states(id,project_id,name,state_group,color,position) VALUES(${key},${key},'New','backlog','#fff',1)`
    )
    await tx.rows(
      sql`INSERT INTO messages(id,channel_id,author_id,author_type,client_msg_id,content_md) VALUES(${key},${key},${key},'user',${key},'아이보 verification')`
    )
    await tx.rows(
      sql`INSERT INTO arcadia_notes(id,user_id,workspace_id,source_transcript_id,content_md) VALUES(${key},${key},${key},'log','context')`
    )
  })
  const match =
    db.dialect === 'pg'
      ? sql`SELECT id FROM messages WHERE id=${key} AND search_vector @@ plainto_tsquery('simple','아이보')`
      : sql`SELECT id FROM messages_fts WHERE id=${key} AND messages_fts MATCH '아이보'`
  assert.equal((await db.one(match))?.id, key)
  await assert.rejects(
    db.rows(sql`INSERT INTO issues(id,project_id,sequence_id,issue_key,title,state_id,reporter_id)
    VALUES(${key},${other},1,'AI-1','bad state',${key},${key})`)
  )
  await assert.rejects(
    db.rows(
      sql`INSERT INTO messages(id,channel_id,author_id,author_type,parent_message_id,content_md) VALUES(${other},${other},${key},'user',${key},'invalid')`
    )
  )
  await assert.rejects(
    db.rows(
      sql`INSERT INTO messages(id,channel_id,author_id,author_type,client_msg_id,content_md) VALUES(${other},${key},${key},'user',${key},'duplicate')`
    )
  )
  await assert.rejects(db.rows(sql`UPDATE arcadia_notes SET content_md='overwrite' WHERE id=${key}`))
  await assert.rejects(db.rows(sql`DELETE FROM arcadia_notes WHERE id=${key}`))
  const ids = await Promise.all(
    Array.from({ length: 20 }, () =>
      db.transaction(
        async (tx) =>
          (
            await tx.one(
              sql`UPDATE projects SET next_issue_number=next_issue_number+1 WHERE id=${key} RETURNING next_issue_number-1 AS n`
            )
          )?.n
      )
    )
  )
  assert.equal(new Set(ids).size, 20)
  await assert.rejects(
    db.transaction(async (tx) => {
      await tx.rows(sql`DELETE FROM projects WHERE id=${other}`)
      throw Error('cancel')
    })
  )
  assert.equal((await db.one(sql`SELECT id FROM projects WHERE id=${other}`))?.id, other)
})
