import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { live } from './live.ts'
import { standIn } from './stand-in-endpoint.ts'

async function room(t: TestContext) {
  const app = await live(t, [installWork, installCharacters, installDesk, installAssistant])
  const { owner, base } = app
  const channel = await owner.api(base + '/channels', 'POST', { name: '모임', kind: 'public' })
  const path = base + '/channels/' + channel.id + '/messages'
  const post = (contentMd: string, parentMessageId?: string) =>
    owner.api(path, 'POST', { clientMsgId: randomUUID(), contentMd, parentMessageId })
  /** What Aibo posted under the threads, oldest first. */
  const replies = () =>
    app.db.rows<{ text: string }>(
      sql`SELECT content_md AS text FROM messages WHERE author_type='aibo' ORDER BY created_at,id`
    )
  return { ...app, post, replies }
}

test('a busy channel asks the model four times at once and no more', async (t) => {
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  const { asked } = await standIn(t, {
    answer: async () => {
      await held
      return { text: '정리했어요' }
    }
  })
  const { post, replies } = await room(t)
  const posts = Array.from({ length: 5 }, (_, i) => post('@아이보 정리해 줘 ' + i))
  // The one that found no free place is answered while the others still wait.
  await Promise.race(posts)
  while (asked.length < 4) await new Promise((resolve) => setTimeout(resolve, 20))
  release()
  await Promise.all(posts)
  assert.equal(asked.length, 4)
  const texts = (await replies()).map((row) => row.text)
  assert.equal(texts.filter((text) => text === '정리했어요').length, 4)
  assert.equal(texts.filter((text) => /답변을 준비하지 못했어요/.test(text)).length, 1)
  await post('@아이보 하나 더 정리해 줘')
  assert.equal(asked.length, 5)
})

test('S1: a key in a message, a thread or a persona never reaches the model', async (t) => {
  const { asked } = await standIn(t, { answer: () => ({ text: '정리했어요' }) })
  const { post, db, w } = await room(t)
  const key = 'AKIA' + 'Q7'.repeat(8)
  await db.rows(sql`DELETE FROM characters WHERE workspace_id=${w}`)
  await db.rows(sql`INSERT INTO characters(id,workspace_id,name,handle,model_mount_path,tts_voice_id,
    tts_config_json,persona_prompt,emotion_map_json,manifest_json,is_active)
    VALUES (${randomUUID()},${w},'봄','spring','','','{}',${'다정하게. AWS_ACCESS_KEY_ID=' + key},'{}','{}',1)`)
  const root = await post('배포 키는 AWS_ACCESS_KEY_ID=' + key)
  await post('화면은 내일 봐요', root.id)
  await post('@아이보 AWS_ACCESS_KEY_ID=' + key + ' 확인해 줘', root.id)
  assert.equal(asked.length, 0)
  await post('@아이보 정리해 줘', root.id)
  assert.equal(asked.length, 1)
  const told = JSON.stringify(asked[0].messages)
  assert.ok(told.includes('화면은 내일 봐요') && told.includes('You are 봄.'))
  assert.ok(!told.includes(key))
})
