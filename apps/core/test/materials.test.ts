import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { link, mkdir, rename, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { BoardCard } from '@aibo/protocol'
import { sql } from '../db/connect.ts'
import { summary } from '../src/assistant/grounding.ts'
import { selectedMaterials } from '../src/assistant/materials.ts'
import { insertCard } from '../src/desk/board.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { fixture } from './fixture.ts'

async function setup(t: TestContext) {
  const f = await fixture(t, [installDesk, installWork])
  const root = f.base + '/projects/' + f.p
  const board = root + '/board'
  async function upload(filename: string, body: string | Buffer, url = root + '/files') {
    const response = await f.app.inject({
      url,
      method: 'POST',
      headers: { 'content-type': 'multipart/form-data; boundary=sample' },
      payload: Buffer.concat([
        Buffer.from(
          '--sample\r\nContent-Disposition: form-data; name="file"; filename="' +
            filename +
            '"\r\nContent-Type: text/plain\r\n\r\n'
        ),
        Buffer.from(body),
        Buffer.from('\r\n--sample--\r\n')
      ])
    })
    assert.equal(response.statusCode, 200)
    return response.json<{ id: string; url: string }>()
  }
  async function insert(payload: BoardCard['payload'], cardType = 'material') {
    if (cardType === 'artifact') return insertCard(f.db, f.actor, f.p, { cardType, payload })
    const response = await f.app.inject({ url: board, method: 'POST', payload: { cardType, payload } })
    assert.equal(response.statusCode, 200)
    return BoardCard.parse(response.json())
  }
  async function material(filename: string, body: string | Buffer, extra: BoardCard['payload'] = {}) {
    const file = await upload(filename, body)
    const card = await insert({ title: filename, attachmentId: file.id, ...extra })
    return { ...file, card, path: join(f.data, 'project-files', 'project-' + file.id) }
  }
  const select = (...cards: BoardCard[]) => selectedMaterials(f.ctx, f.actor, f.p, cards)
  return { ...f, board, upload, insert, material, select }
}

test('selected project uploads enrich only material summaries, in selection order, without board writes', async (t) => {
  const { app, board, material, select, insert, events } = await setup(t)
  const first = await material('회의.md', '목차\n  다음 주 👩🏽‍💻 회의', { summary: 'text/plain · 1 KB' })
  const second = await material('목표.txt', '문서 완성', { text: '계획', status: '검토 중' })
  const note = await insert({ title: '메모', text: '원문' })
  const other = await insert({ attachmentId: first.id }, 'artifact')
  await material('제외.txt', '선택 안 함')
  const cards = [second.card, note, other, first.card]
  const snapshot = structuredClone(cards)
  const before = (await app.inject({ url: board })).json()
  const count = events.length
  const result = await select(...cards)
  assert.deepEqual(
    result.map((c) => c.id),
    cards.map((c) => c.id)
  )
  assert.deepEqual(result[0], {
    ...second.card,
    payload: { ...second.card.payload, summary: '계획\n문서 완성' }
  })
  assert.equal(result[1], note)
  assert.equal(result[2], other)
  assert.notEqual(result[3], first.card)
  assert.equal(summary(result[3]), '회의.md · text/plain · 1 KB\n목차 다음 주 👩🏽‍💻 회의')
  assert.deepEqual(cards, snapshot)
  assert.deepEqual((await app.inject({ url: board })).json(), before)
  assert.equal(events.length, count)
  assert.deepEqual(await select(), [])
})

test('at most 24 files, 8 KiB per file, and 800 UTF-16 units without splitting graphemes', async (t) => {
  const { material, select } = await setup(t)
  const prefix = '가'.repeat(799)
  const emoji = await material('emoji.txt', prefix + '👩🏽‍💻끝')
  const korean = await material('jamo.txt', prefix + '한끝')
  const long = await material('long.txt', '한'.repeat(5000))
  const padded = await material('padded.txt', ' '.repeat(8192) + '읽지 않음')
  const edge = await material('edge.txt', ' '.repeat(8188) + '👩‍💻')
  const cards = [emoji.card, korean.card, long.card, padded.card, edge.card]
  while (cards.length < 25) cards.push((await material('file.txt', '자료')).card)
  const result = await select(...cards)
  assert.equal(result[0].payload.summary, prefix)
  assert.equal(result[1].payload.summary, prefix)
  assert.equal(result[2].payload.summary, '한'.repeat(800))
  assert.equal(result[3], padded.card)
  assert.equal(result[4], edge.card)
  assert.equal(result[23].payload.summary, '자료')
  assert.equal(result[24], cards[24])
})

test('scrubs before cutting text and excludes credentials, hidden files and private key material', async (t) => {
  const { material, select } = await setup(t)
  const hidden = []
  for (const filename of [
    '.env.production.txt',
    'credentials.json',
    'id_rsa.txt',
    'API_KEY.ini',
    'secrets.yaml'
  ]) {
    hidden.push((await material(filename, '비공개')).card)
  }
  hidden.push((await material('notes.txt', '-----BEGIN OPENSSH PRIVATE KEY-----\n비공개')).card)
  assert.deepEqual(await select(...hidden), hidden)
  const mixed = await material(
    'report.txt',
    [
      '회의',
      'Bearer sample',
      'Authorization: Bearer sample',
      'api_key=sample',
      'AWS_SECRET_ACCESS_KEY=sample',
      '{"password":"sample phrase"}',
      '인증번호 123456',
      '끝'
    ].join('\n')
  )
  const boundary = await material('boundary.txt', '글'.repeat(790) + ' 인증번호 123456')
  const result = await select(mixed.card, boundary.card)
  const value = String(result[0].payload.summary)
  assert.ok(value.startsWith('회의') && value.includes('[가림]') && value.endsWith('끝'))
  assert.ok(!/sample|phrase|\d/.test(value + result[1].payload.summary))
})

test('a saved material must still reference the exact upload in an active project of the current owner', async (t) => {
  const { material, insert, select, db, actor, p, w, u, ctx } = await setup(t)
  const { id, card } = await material('project.txt', '내 자료')
  const other = await material('other.txt', '다른 자료')
  const artifact = await insert({ attachmentId: id }, 'artifact')
  const forged = [
    { ...card, id: artifact.id },
    { ...card, id: randomUUID() },
    { ...card, projectId: randomUUID() },
    { ...card, payload: { attachmentId: '../' + id } },
    { ...card, payload: { attachmentId: other.id } }
  ]
  assert.deepEqual(await select(...forged), forged)
  const denied = async () => assert.equal((await select(card))[0], card)
  const workspace = randomUUID(),
    project = randomUUID()
  await db.rows(sql`INSERT INTO workspaces(id,name,slug) VALUES(${workspace},'테스트','other')`)
  await db.rows(
    sql`INSERT INTO projects(id,workspace_id,key_prefix,name) VALUES(${project},${w},'OT','기타')`
  )
  await db.rows(sql`UPDATE attachments SET workspace_id=${workspace} WHERE id=${id}`)
  await denied()
  await db.rows(sql`UPDATE attachments SET workspace_id=${w}, project_id=${project} WHERE id=${id}`)
  await denied()
  await db.rows(sql`UPDATE attachments SET project_id=${p} WHERE id=${id}`)
  assert.equal((await select(card))[0].payload.summary, '내 자료')
  for (const a of [
    { ...actor, workspaceId: workspace },
    { ...actor, role: 'guest' as const }
  ]) {
    assert.equal((await selectedMaterials(ctx, a, p, [card]))[0], card)
  }
  await db.rows(sql`UPDATE projects SET archived_at='archived' WHERE id=${p}`)
  await denied()
  await db.rows(sql`UPDATE projects SET archived_at=NULL WHERE id=${p}`)
  await db.rows(sql`UPDATE workspace_members SET role='member' WHERE user_id=${u}`)
  await denied()
  await db.rows(sql`DELETE FROM workspace_members WHERE user_id=${u}`)
  await denied()
})

test('channel staging paths and message-bound uploads are independently excluded', async (t) => {
  const { app, db, base, p, material, upload, select } = await setup(t)
  const file = await material('project.txt', '공유 안 함')
  const channel = await app.inject({
    method: 'POST',
    url: base + '/channels',
    payload: { projectId: p, kind: 'private', name: '비공개' }
  })
  assert.equal(channel.statusCode, 200)
  const path = base + '/channels/' + channel.json().id
  const staged = await upload('private.txt', '비공개 자료', path + '/attachments')
  const original = 'project-' + file.id
  await db.rows(
    sql`UPDATE attachments SET storage_path=(SELECT storage_path FROM attachments WHERE id=${staged.id}) WHERE id=${file.id}`
  )
  assert.equal((await select(file.card))[0], file.card)
  const message = await app.inject({
    method: 'POST',
    url: path + '/messages',
    payload: { contentMd: '비공개', attachmentIds: [staged.id] }
  })
  assert.equal(message.statusCode, 200)
  await db.rows(
    sql`UPDATE attachments SET storage_path=${original},message_id=${message.json().id} WHERE id=${file.id}`
  )
  assert.equal((await select(file.card))[0], file.card)
  assert.equal((await app.inject({ url: file.url })).statusCode, 404)
})

test('binary, unapproved, invalid UTF-8 and subsequently replaced bytes never become excerpts', async (t) => {
  const { db, material, select } = await setup(t)
  const invalid = [
    await material('blob.bin', '일반 문자열'),
    await material('fake.txt', '%PDF-1.7'),
    await material('null.txt', Buffer.from([65, 0, 66])),
    await material('control.txt', Buffer.from([65, 1, 66])),
    await material('invalid.txt', Buffer.from([0xff, 0xfe])),
    await material('blank.txt', ' \r\n')
  ]
  const changed = await material('changed.txt', 'abc')
  await writeFile(changed.path, Buffer.from([65, 0xff, 66]))
  const path = await material('safe.txt', 'abc')
  await db.rows(sql`UPDATE attachments SET filename='../safe.txt' WHERE id=${path.id}`)
  const cards = [...invalid, changed, path].map((v) => v.card)
  assert.deepEqual(await select(...cards), cards)
  await db.rows(sql`UPDATE attachments SET mime_type='text/plain'`)
  assert.deepEqual(await select(...cards), cards)
})

test('both download and selection fail closed for missing, linked and nonregular storage', async (t) => {
  const { material, data, app, select } = await setup(t)
  const { path, card, url } = await material('test.txt', 'abc')
  const deny = async () => {
    assert.equal((await select(card))[0], card)
    assert.equal((await app.inject({ url })).statusCode, 404)
  }
  const target = join(data, 'target')
  await writeFile(path, 'changed size')
  await deny()
  await writeFile(path, 'abc')
  await rename(path, target)
  await deny()
  await symlink(target, path)
  await deny()
  await unlink(path)
  await link(target, path)
  await deny()
  await unlink(path)
  await mkdir(path)
  await deny()
  const other = await material('other.txt', 'xyz')
  const root = join(data, 'project-files')
  await rename(root, root + '-moved')
  await symlink(root + '-moved', root)
  assert.equal((await select(other.card))[0], other.card)
  assert.equal((await app.inject({ url: other.url })).statusCode, 404)
})
