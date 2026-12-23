import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { link, mkdir, rename, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { live } from './live.ts'
import { scripts, standIn } from './stand-in-endpoint.ts'

async function setup(t: TestContext) {
  await standIn(t)
  const app = await live(t, [installWork, installCharacters, installDesk, installAssistant])
  const { origin, project, p, w, owner, db, data } = app

  async function upload(name: string, body: string, personal = true) {
    const form = new FormData()
    form.set('file', new File([body], name))
    const url = project + (personal ? '/companion-files?requestId=' + randomUUID() : '/files')
    const response = await fetch(origin + url, {
      method: 'POST',
      headers: { origin, cookie: owner.cookie },
      body: form
    })
    assert.equal(response.status, 200)
    const item = await response.json()
    const id: string = personal ? item.payload.attachmentId : item.id
    // A shared file is found where it lies, here on the canvas.
    if (!personal)
      await owner.api(project + '/board', 'POST', {
        cardType: 'material',
        payload: { title: name, attachmentId: id }
      })
    return { card: personal ? (item.id as string) : '', id, path: join(data, 'project-files') }
  }
  /** One request of somebody who lets Aibo read whatever it asks for, and says no to all else. */
  async function ask(steps: [string, unknown][], cookie = owner.cookie) {
    const prompt = '부탁해요'
    scripts.set(prompt, steps)
    const response = await fetch(origin + project + '/instructions', {
      method: 'POST',
      headers: {
        origin,
        cookie,
        accept: 'application/x-ndjson',
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        id: randomUUID(),
        projectId: p,
        blockIds: [],
        prompt
      })
    })
    assert.equal(response.status, 200)
    let rest = ''
    let text = ''
    const asked: string[] = []
    const stream = response.body!.pipeThrough(new TextDecoderStream())
    for await (const chunk of stream as unknown as AsyncIterable<string>) {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop()!
      for (const line of lines.filter(Boolean)) {
        const frame = JSON.parse(line)
        text = frame.result?.text ?? text
        const reading = frame.type === 'read-access'
        if (!reading && frame.type !== 'ask') continue
        if (!reading) asked.push(frame.title)
        const url = app.base + (reading ? '/assistant/read-access/' : '/assistant/asks/') + frame.id
        const answered = await fetch(origin + url, {
          method: 'POST',
          headers: { origin, cookie, 'content-type': 'application/json' },
          body: JSON.stringify(reading ? { decision: 'once' } : { answer: 'no' })
        })
        assert.ok(answered.ok)
      }
    }
    return { text, asked }
  }
  const read = async (thing: string, cookie?: string) =>
    (await ask([['read', { things: [thing] }]], cookie)).text
  async function colleague() {
    const response = await fetch(origin + '/api/auth/register', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: randomUUID() + '@example.invalid',
        password: randomBytes(18).toString('hex'),
        name: '동료'
      })
    })
    const cookie = response.headers.get('set-cookie')!.split(';')[0]
    const { user } = await response.json()
    await db.rows(
      sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${user.id},'owner')`
    )
    return cookie
  }
  return { ...app, upload, ask, read, colleague }
}

test('somebody else’s private upload is not found by search, name, card or file id', async (t) => {
  const { upload, ask, read, colleague } = await setup(t)
  const mine = await upload('혼자.txt', '비공개 본문')
  await upload('팀.txt', '공유 본문', false)
  assert.match(await read('혼자.txt'), /비공개 본문/)
  const other = await colleague()
  const found = await ask([['find', { what: 'files' }]], other)
  assert.match(found.text, /팀\.txt/)
  assert.doesNotMatch(found.text, /혼자/)
  assert.match(await read('팀.txt', other), /공유 본문/)
  for (const thing of ['혼자.txt', mine.card, mine.id])
    assert.doesNotMatch(await read(thing, other), /비공개 본문/)
})

test('bytes that were replaced, linked or redirected on disk are not read', async (t) => {
  const { upload, read, db, data } = await setup(t)
  const file = await upload('점검.txt', '원래 내용', false)
  const path = join(file.path, 'project-' + file.id)
  const size = Buffer.byteLength('원래 내용')
  assert.match(await read(file.id), /원래 내용/)
  const gone = async () => assert.doesNotMatch(await read(file.id), /원래 내용|바뀐 내용/)
  const target = join(data, 'target')
  await writeFile(path, '바뀐 내용 그리고 더')
  await gone()
  await writeFile(path, '원래 내용')
  await rename(path, target)
  await gone()
  for (const make of [symlink, link]) {
    await make(target, path)
    await gone()
    await unlink(path)
  }
  await mkdir(path)
  await gone()

  const second = await upload('둘째.txt', 'x'.repeat(size), false)
  await db.rows(sql`UPDATE attachments SET storage_path=${'project-' + second.id} WHERE id=${file.id}`)
  assert.doesNotMatch(await read(file.id), /x{5}/)

  await rename(file.path, file.path + '-moved')
  await symlink(file.path + '-moved', file.path)
  assert.doesNotMatch(await read(second.id), /x{5}/)
})

test('S1: keys and secret values in handed files never reach the model', async (t) => {
  const { upload, read } = await setup(t)
  for (const name of [
    '.env.production.txt',
    'credentials.json',
    'id_rsa.txt',
    'API_KEY.ini',
    'secrets.yaml'
  ])
    assert.doesNotMatch(await read((await upload(name, '숨길 내용')).card), /숨길 내용/, name)
  const notes = await upload('notes.txt', '-----BEGIN OPENSSH PRIVATE KEY-----\n숨길 내용')
  assert.doesNotMatch(await read(notes.card), /숨길 내용/)
  const report = await upload(
    'report.txt',
    [
      '회의',
      'Authorization: Bearer sample',
      'api_key=sample',
      'AWS_SECRET_ACCESS_KEY=sample',
      '{"password":"sample phrase"}',
      '인증번호 123456',
      '끝'
    ].join('\n')
  )
  const text = await read(report.card)
  assert.match(text, /회의[^]*끝/)
  assert.doesNotMatch(text, /sample|phrase|123456/)
})

test('R7: what comes out of a private file is not put before others when the person says no', async (t) => {
  const { upload, ask, colleague, origin, project } = await setup(t)
  const cookie = await colleague()
  const note = await upload('개인 메모.txt', '나만 아는 문장')
  const { asked } = await ask([
    ['read', { things: [note.card] }],
    ['write_document', { title: '현황', text: '나만 아는 문장' }]
  ])
  assert.equal(asked.length, 1)
  assert.match(asked[0], /개인 메모\.txt/)
  const documents = await fetch(origin + project + '/documents', { headers: { cookie } })
  assert.deepEqual(await documents.json(), [])
})
