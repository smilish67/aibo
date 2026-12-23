import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { AssistantLinks, BoardCard } from '@aibo/protocol'
import { sql } from '../db/connect.ts'
import { fileAction, type FileRequest } from '../src/assistant/files.ts'
import { installDesk } from '../src/desk/index.ts'
import { membership } from '../src/security/identity.ts'
import { live } from './live.ts'

async function setup(t: TestContext) {
  const f = await live(t, [installDesk])
  const { ctx, db, owner, w, p, project, origin } = f
  const actor = await membership(db, await owner.api('/api/auth/me'), w, true, p)
  const run = (input: FileRequest, selected: string[] = []) => fileAction(ctx, actor, p, input, selected)
  async function upload(filename: string, body: string, personal = true) {
    const form = new FormData()
    form.set('file', new Blob([body]), filename)
    const path = personal ? '/companion-files?requestId=' + randomUUID() : '/files'
    const result = await fetch(origin + project + path, {
      method: 'POST',
      headers: { origin, cookie: owner.cookie },
      body: form
    })
    assert.equal(result.status, 200)
    const item = await result.json()
    if (personal) return BoardCard.parse(item)
    return BoardCard.parse(
      await owner.api(project + '/board', 'POST', {
        cardType: 'material',
        payload: { title: '다른 제목', attachmentId: item.id, summary: '카드 설명' }
      })
    )
  }
  return { ...f, actor, run, upload }
}

test('a private handoff lists and opens the native card, reads a bounded masked excerpt and leaves the board intact', async (t) => {
  const { run, upload, owner, project, p } = await setup(t)
  const empty = await run({ action: 'list' })
  assert.equal(empty.links, undefined)
  const card = await upload('검토.txt', '첫 줄\npassword=example\n' + '가'.repeat(900) + '마지막 줄')
  const list = await run({ action: 'list' })
  const [link] = AssistantLinks.parse(list.links)
  assert.deepEqual(link, { kind: 'board', id: card.id, projectId: p, label: '검토.txt · 나만 보기' })
  assert.equal(list.reveal, undefined)
  const open = await run({ action: 'open', name: '검토.txt'.normalize('NFD') })
  assert.deepEqual(open.links, list.links)
  assert.equal(open.reveal, true)
  assert.deepEqual(open.target, { tabId: 'board', blockId: card.id })
  assert.doesNotMatch(JSON.stringify([list, open]), /첫 줄|example|companion-.*project-files/)
  const read = await run({ action: 'read' }, [card.id])
  assert.deepEqual(read.links, list.links)
  assert.match(read.text, /첫 줄\npassword=\[가림\]/)
  assert.doesNotMatch(read.text, /example|마지막 줄/)
  assert.ok(read.text.length < 850)
  assert.deepEqual(await owner.api(project + '/board'), [card])
})

test('mixed selections keep file order and disambiguate exact names by one-based position without widening scope', async (t) => {
  const { run, upload, owner, project } = await setup(t)
  const shared = await upload('같은.txt', '공유 본문', false)
  const personal = await upload('같은.txt', '개인 본문')
  const extra = await upload('별도.txt', '선택 밖')
  const note = await owner.api(project + '/board', 'POST', {
    cardType: 'material',
    payload: { title: '같은.txt', text: '메모 본문' }
  })
  const ids = [personal.id, note.id, shared.id, personal.id]
  const both = await run({ action: 'read' }, ids)
  assert.match(both.text, /개인 본문[\s\S]*공유 본문/)
  assert.doesNotMatch(both.text, /메모 본문|선택 밖|카드 설명/)
  assert.deepEqual(
    both.links?.map((l) => l.kind === 'board' && l.id),
    [personal.id, shared.id]
  )
  for (const action of ['open', 'read'] as const) {
    const ambiguous = await run({ action, name: '같은.txt' }, ids)
    assert.deepEqual(ambiguous.links, both.links)
    assert.equal(ambiguous.reveal, undefined)
    assert.doesNotMatch(ambiguous.text, /개인 본문|공유 본문/)
  }
  const second = await run({ action: 'read', name: '같은.txt', index: 2 }, ids)
  assert.match(second.text, /공유 본문/)
  assert.doesNotMatch(second.text, /개인 본문/)
  assert.equal((await run({ action: 'open', index: 1 }, ids)).target?.blockId, personal.id)
  assert.equal((await run({ action: 'read', name: '별도.txt' }, ids)).links, undefined)
  assert.equal((await run({ action: 'read' }, [note.id])).links, undefined)
  assert.equal((await run({ action: 'read' }, [extra.id, randomUUID()])).links, undefined)
  assert.equal((await run({ action: 'read' })).links?.length, 3)
  assert.equal((await run({ action: 'read', name: '다른 제목' })).links, undefined)
})

test('another owner cannot discover a private upload by listing, naming or supplying its card id', async (t) => {
  const { app, w, db, ctx, p, upload, actor } = await setup(t)
  const hidden = await upload('혼자.txt', '비공개 본문')
  const shared = await upload('팀.txt', '공유 본문', false)
  const registration = await app.inject({
    url: '/api/auth/register',
    method: 'POST',
    payload: { name: '동료', email: randomUUID() + '@example.invalid', password: randomUUID() }
  })
  assert.equal(registration.statusCode, 200)
  const principal = registration.json()
  const cookie = String(registration.headers['set-cookie']).split(';')[0]
  const foreign = (await app.inject({ url: '/api/workspaces', headers: { cookie } })).json()[0].id
  await db.rows(
    sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${principal.user.id},'owner')`
  )
  const peer = await membership(db, principal, w, true, p)
  const list = await fileAction(ctx, peer, p, { action: 'list' }, [])
  assert.equal(list.links?.length, 1)
  assert.match(list.text, /팀.txt/)
  assert.doesNotMatch(JSON.stringify(list), /혼자|비공개|companion-/)
  const allowed = await fileAction(ctx, peer, p, { action: 'read' }, [shared.id])
  assert.match(allowed.text, /공유 본문/)
  for (const result of [
    await fileAction(ctx, peer, p, { action: 'read', name: '혼자.txt' }, []),
    await fileAction(ctx, peer, p, { action: 'open' }, [hidden.id]),
    await fileAction(ctx, { ...actor, workspaceId: foreign }, p, { action: 'list' }, []),
    await fileAction(ctx, { ...peer, workspaceId: foreign }, p, { action: 'read' }, [shared.id]),
    await fileAction(ctx, { ...actor, areaId: randomUUID() }, p, { action: 'read' }, [hidden.id])
  ]) {
    assert.equal(result.links, undefined)
    assert.doesNotMatch(JSON.stringify(result), /혼자|비공개|팀.txt|공유 본문|companion-/)
  }
  await db.rows(
    sql`UPDATE workspace_members SET role='member' WHERE user_id=${peer.user.id} AND workspace_id=${w}`
  )
  assert.equal((await fileAction(ctx, peer, p, { action: 'list' }, [])).links, undefined)
  const member = await membership(db, principal, w, true, p)
  const restricted = await fileAction(ctx, member, p, { action: 'read' }, [shared.id])
  assert.equal(restricted.links?.length, 1)
  assert.doesNotMatch(restricted.text, /카드 설명|공유 본문/)
  await db.rows(sql`DELETE FROM workspace_members WHERE user_id=${peer.user.id} AND workspace_id=${w}`)
  assert.equal((await fileAction(ctx, member, p, { action: 'open' }, [shared.id])).links, undefined)
})

test('trash, archive, stale attachment bindings and invalid parameters cannot redirect a file request', async (t) => {
  const { owner, project, p, run, upload, db } = await setup(t)
  const card = await upload('회의.txt', '선택한 내용')
  const other = await upload('회의.txt', '대체 내용')
  for (const input of [
    { action: 'read', name: '../회의.txt' },
    { action: 'open', name: 'C:\\temp\\회의.txt' },
    { action: 'read', name: '/tmp/회의.txt' },
    { action: 'read', name: 'https://example.invalid/회의.txt' },
    { action: 'read', path: '../회의.txt' },
    { action: 'read', index: 0 },
    { action: 'open', index: 1.5 },
    { action: 'read', index: 2 }
  ] as const) {
    const result = await run(input, [card.id])
    assert.equal(result.links, undefined)
    assert.doesNotMatch(result.text, /회의.txt|선택한 내용|대체 내용/)
  }
  await owner.api(project + '/board/trash', 'POST', {
    items: [{ id: card.id, revision: card.revision }]
  })
  assert.equal((await run({ action: 'read', name: '회의.txt' }, [card.id])).links, undefined)
  await db.rows(sql`UPDATE projects SET archived_at='archived' WHERE id=${p}`)
  for (const action of ['list', 'open', 'read'] as const)
    assert.equal((await run({ action }, [])).links, undefined)
  await db.rows(sql`UPDATE projects SET archived_at=NULL WHERE id=${p}`)
  await db.rows(
    sql`UPDATE attachments SET storage_path='../invalid' WHERE id=${String(other.payload.attachmentId)}`
  )
  assert.equal((await run({ action: 'list' })).links, undefined)
})

test('blocked text and binary uploads offer only the card, and large selections require narrowing', async (t) => {
  const { run, upload } = await setup(t)
  const hidden = await upload('credentials.json', '비밀 내용', false)
  const binary = await upload('이미지.bin', '바이너리\0내용')
  const read = await run({ action: 'read' }, [hidden.id, binary.id])
  assert.doesNotMatch(read.text, /비밀 내용|카드 설명|바이너리/)
  assert.equal(read.links?.length, 2)
  const cards = [hidden.id, binary.id]
  while (cards.length < 13) cards.push((await upload('자료.txt', '테스트 본문')).id)
  const many = await run({ action: 'read' }, cards)
  assert.equal(AssistantLinks.parse(many.links).length, 12)
  assert.match(many.text, /13개/)
  assert.doesNotMatch(many.text, /테스트 본문/)
  assert.match((await run({ action: 'read', index: 13 }, cards)).text, /테스트 본문/)
})
