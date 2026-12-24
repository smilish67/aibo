import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { asking } from './asking.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'
import { watching } from './watching.ts'

// What takes longer than a moment is made beside the talk (docs/policy.md, L and M).

type Steps = [string, unknown][]
type Kind = 'agy' | 'codex'
async function room(t: TestContext, ...agents: Kind[]) {
  const root = await mkdtemp(join(tmpdir(), 'aibo-makings-'))
  const restore = await fakeAgent(root, ...agents)
  t.after(async () => {
    restore()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  })
  const app = await live(t, [installWork, installDesk, installAssistant])
  const seen = await watching(t, app)
  const ask = asking(app)
  const { owner, project, db, p } = app
  /** One request that wants something made, and what whoever makes it does. */
  const make = (title: string, desk: Steps, kind = 'document', more: Steps = []) =>
    ask([
      ['say', '바로 할게요.'],
      ['quiet', ['make', { title, kind }]],
      ['desk', { [title]: desk }],
      ...more,
      ['say', '…']
    ])
  const cards = () =>
    db.rows<{ id: string; x: number; y: number; title: string; text: string }>(
      sql`SELECT b.id,b.x,b.y,d.title,d.plain_text AS text FROM board_cards b
        JOIN project_documents d ON d.card_id=b.id
        WHERE b.project_id=${p} AND b.removed_at IS NULL AND d.archived_at IS NULL ORDER BY b.created_at`
    )
  /** Aibo is asked whether there is something to tell. */
  async function news(status = 200) {
    const response = await fetch(app.origin + project + '/companion', {
      method: 'POST',
      headers: {
        origin: app.origin,
        cookie: owner.cookie,
        accept: 'application/x-ndjson',
        'content-type': 'application/json'
      },
      body: JSON.stringify({ action: 'news', id: randomUUID() })
    })
    assert.equal(response.status, status)
    const frames = (await response.text())
      .split('\n')
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line))
    return {
      frames,
      spoken: frames.filter((f) => f.type === 'speak').map((f) => f.text),
      result: frames.at(-1)?.result
    }
  }
  return { ...app, ask, make, seen, cards, news }
}
const page = (title: string, ...pieces: string[]): Steps =>
  pieces.map((piece, i) => [
    'say',
    (i ? '' : `<document title="${title}">\n`) + piece + (i === pieces.length - 1 ? '\n</document>' : '')
  ])

test('what is asked for is written beside the talk, in the place where it will lie', async (t) => {
  const { make, seen, cards, news, ask } = await room(t)
  const [first, ...rest] = page('인수인계', '# 할 일\n', '- 열쇠 넘기기')
  const said = await make('인수인계', [
    first,
    ['wait', 600],
    ...rest,
    ['say', '다 썼어요. 담당자만 비워 뒀어요.']
  ])
  // The answer is there at once, and it is only what was said.
  assert.equal(said.text, '바로 할게요.')
  const begun = await seen.making('인수인계')
  assert.equal(begun.state, 'working')
  assert.ok(begun.mine && begun.place)
  assert.deepEqual([begun.place.width, begun.place.height], [400, 560])
  assert.equal(begun.card, undefined)
  await seen.until('its first line', (f) => f.type === 'laid' && f.text!.includes('할 일'))
  assert.equal((await cards()).length, 0)

  const done = await seen.making('인수인계', ({ state }) => state === 'done')
  assert.equal(done.id, begun.id)
  // What could be watched becomes the real card, with the same id and in the same place.
  assert.equal(seen.written(begun.id), '# 할 일\n- 열쇠 넘기기\n')
  assert.equal(done.card, begun.id)
  const [card, ...others] = await cards()
  assert.equal(others.length, 0)
  assert.deepEqual(
    [card.id, card.title, card.x, card.y],
    [begun.id, '인수인계', begun.place.x, begun.place.y]
  )
  assert.match(card.text, /할 일[^]*열쇠 넘기기/)

  // It says what came of it when there is a moment, and only once.
  assert.ok(done.news)
  const told = await news()
  assert.deepEqual(told.spoken, ['다 썼어요.', '담당자만 비워 뒀어요.'])
  assert.equal(told.result.text, '다 썼어요. 담당자만 비워 뒀어요.')
  assert.equal(told.result.links[0].id, begun.id)
  await seen.making('인수인계', (making) => making.state === 'done' && !making.news)
  await news(404)
  const [knows] = (await ask([['told', 0]])).text.split('\n')
  assert.match(
    knows,
    /beside this conversation:.*You finished “인수인계” and told the user: 다 썼어요\./
  )
})
