import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { BoardCard } from '@aibo/protocol'
import type { Actor } from '../src/contract.ts'
import { insertCard } from '../src/desk/board.ts'
import { installDesk } from '../src/desk/index.ts'
import { readView, saveView } from '../src/desk/views.ts'
import { installWork } from '../src/work/index.ts'
import { live } from './live.ts'
import { machine } from './stand-in-pc.ts'

async function canvas(t: TestContext) {
  await machine(t)
  const { owner, project, p, w, ctx, origin } = await live(t, [installWork, installDesk])
  const actor: Actor = {
    user: (await owner.api('/api/auth/me')).user,
    workspaceId: w,
    role: 'owner',
    deviceId: owner.deviceId
  }
  const board = project + '/board'
  const cards = () => owner.api(board) as Promise<BoardCard[]>
  const card = async (id: string) => (await cards()).find((c) => c.id === id)!
  const note = (position: object = {}, status = 200) =>
    owner.api(board, 'POST', { cardType: 'material', payload: { text: '내 메모' }, ...position }, status)
  const url = (id: string) => project + '/views/' + id
  // Save without waiting for a renderer. Send the renderer's measurement separately.
  const save = (id: string, title: string, html = '<p>내용</p>', width?: number) =>
    saveView(ctx, actor, p, id, { title, html, width }, AbortSignal.abort())
  const draw = (id: string, version: number, height: number) =>
    owner.api(url(id) + '/drawn', 'POST', { version, height })
  return { owner, project, p, ctx, origin, actor, cards, card, note, url, save, draw }
}

function overlaps(a: BoardCard, b: BoardCard) {
  return (
    a.x < b.x + (b.width ?? 300) &&
    b.x < a.x + (a.width ?? 300) &&
    a.y < b.y + (b.height ?? 176) &&
    b.y < a.y + (a.height ?? 176)
  )
}

test('K2: two additions to a full board clear all 500 cards and each other', async (t) => {
  const { note, cards, ctx, actor, p } = await canvas(t)
  await note({ width: 0 }, 400)
  await note({ height: 0 }, 400)
  await ctx.db.transaction(async (tx) => {
    for (let i = 0; i < 500; i++)
      await insertCard(tx, actor, p, {
        cardType: 'material',
        payload: { title: String(i) },
        x: 32 + (i % 5) * 330,
        y: 36 + Math.floor(i / 5) * 224,
        width: 300,
        height: i >= 495 ? 1000000 : 176
      })
  })
  const before = await cards()
  assert.equal(before.length, 500)
  const [first, second] = await Promise.all([note({ width: 910 }), note({ width: 920 })])
  assert.equal(overlaps(first, second), false)
  for (const old of before) assert.equal(overlaps(first, old) || overlaps(second, old), false)
  assert.equal((await cards()).length, 502)
})

test('K2: restoring a document leaves room for a note partly across its old position', async (t) => {
  const { owner, project, card, note } = await canvas(t)
  const doc = await owner.api(project + '/documents', 'POST', { title: '원고' })
  const at = await card(doc.id)
  const url = project + '/documents/' + doc.id
  const archived = await owner.api(url, 'PUT', { revision: doc.revision, archived: true })
  const mine = await note({ x: at.x + 100, y: at.y + 20 })
  await owner.api(url, 'PUT', { revision: archived.revision, archived: false })
  assert.deepEqual(await card(mine.id), mine)
  assert.equal(overlaps(await card(doc.id), mine), false)
})

test('K2: updating a view above a note cannot cover the note', async (t) => {
  const { card, save, draw, note } = await canvas(t)
  const id = randomUUID()
  await save(id, '표')
  await draw(id, 1, 150)
  const first = await card(id)
  const mine = await note({ x: first.x, y: first.y + first.height! + 30 })
  assert.equal(overlaps(first, mine), false)
  await save(id, '표', '<p>더 긴 내용</p>')
  await draw(id, 2, 700)
  assert.deepEqual(await card(mine.id), mine)
  assert.equal(overlaps(await card(id), mine), false)
})

test('K2: widening a view leaves the neighbouring card visible even before it draws', async (t) => {
  const { card, save, note } = await canvas(t)
  const id = randomUUID()
  await save(id, '표')
  const first = await card(id)
  const mine = await note({ x: first.x + first.width! + 30, y: first.y })
  await save(id, '표', '<p>더 넓은 표</p>', 950)
  assert.equal(overlaps(await card(id), mine), false)
})

test('K3: opening a terminal leaves the canvas empty until the person takes it out', async (t) => {
  const { cards, owner, project, p } = await canvas(t)
  const id = randomUUID()
  await owner.api(project + '/tabs', 'PUT', {
    projectId: p,
    activeTabId: id,
    tabs: [
      { id: 'board', title: '보드', kind: 'board' },
      { id, title: '터미널', kind: 'terminal', launch: { agent: 'shell' } }
    ]
  })
  assert.deepEqual(await cards(), [])
  const take = () => owner.api(project + '/windows', 'POST', { window: 'session', refId: id })
  const [one, two] = await Promise.all([take(), take()])
  assert.equal(one.id, two.id)
  assert.deepEqual(
    (await cards()).map((c) => [c.id, c.payload.refId, c.personal]),
    [[one.id, id, true]]
  )
})

test('K4: a view cannot list other views through its cards feed', async (t) => {
  const { save, url, owner } = await canvas(t)
  const one = randomUUID(),
    two = randomUUID()
  await save(one, '일정')
  await save(two, '다른 화면')
  const { value } = await owner.api(url(one) + '/data/cards')
  assert.equal(
    value.some((row: { id: string; title: string }) => row.id === two || row.title === '다른 화면'),
    false
  )
})

test('K4: a view one byte too large leaves the previous page and its private state intact', async (t) => {
  const { save, url, owner, origin, ctx, actor, p, cards } = await canvas(t)
  const one = randomUUID(),
    two = randomUUID()
  const html = '가'.repeat(133333) + '!'
  assert.equal(Buffer.byteLength(html), 400000)
  await save(one, '첫째', html)
  await save(two, '둘째')
  await owner.api(url(one) + '/state', 'PUT', { value: { count: 4 } })
  await assert.rejects(save(one, '수정', html + '!'), { code: 'view_too_large' })
  const kept = await readView(ctx, actor, p, one)
  assert.equal(kept?.version, 1)
  assert.equal(kept?.html === html, true)
  assert.equal((await cards()).length, 2)
  assert.deepEqual((await owner.api(url(one) + '/state')).value, { count: 4 })
  assert.equal((await owner.api(url(two) + '/state')).value, null)
  const page = await fetch(origin + url(one) + '/1', { headers: { cookie: owner.cookie } })
  await page.text()
  assert.equal(page.status, 200)
  const policy = page.headers.get('content-security-policy')!
  assert.match(policy, /sandbox allow-scripts allow-forms;/)
  assert.match(policy, /form-action 'none'/)
  assert.doesNotMatch(policy, /allow-same-origin|allow-popups|allow-top-navigation/)
  assert.match(policy, /connect-src 'none'/)
})
