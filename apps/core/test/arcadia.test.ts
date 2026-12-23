import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  link,
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  symlink,
  unlink,
  utimes,
  writeFile
} from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fixture } from './fixture.ts'
import { sql } from '../db/connect.ts'
import { installArcadia } from '../src/arcadia/index.ts'
import { runDreaming } from '../src/arcadia/memory.ts'
import { compact } from '../src/arcadia/patterns.ts'
import { localDay } from '../src/apps/clock.ts'

process.env.AIBO_TIMEZONE = 'Asia/Seoul'
const night = (day = 1) => new Date(Date.UTC(2035, 0, day, 18, 0, 35))
const korean = '앞으로 한국어로 답변해 줘'
async function setup(t: TestContext) {
  const f = await fixture(t, [installArcadia])
  const { app, base, data, ctx, w, u, p, actor } = f
  await app.ready()
  const dir = join(data, 'arcadia', w, u)
  const record = (
    text: string,
    role = 'user',
    session = 'session',
    projectId: string = p,
    topic = 'language'
  ) =>
    ctx.hooks.transcript!(actor, session, {
      role,
      text,
      projectId,
      bindCandidate: topic
        ? (offer: import('../src/arcadia/files.ts').Nominate) => offer(topic)
        : undefined
    })
  const api = (suffix: string, method: 'GET' | 'POST' | 'PUT' = 'GET', payload?: object) =>
    app.inject({ url: base + '/arcadia/' + suffix, method, payload })
  const get = async (suffix: string) => (await api(suffix)).json()
  const context = () => ctx.hooks.context!(actor)
  const vote = (id: string, decision = 'accept') => api('questions/' + id, 'POST', { decision })
  const dream = (day = 1) => runDreaming(ctx, night(day))
  const log = join(dir, 'transcripts', localDay(new Date()), 'session.jsonl')
  return { ...f, dir, log, record, context, get, api, vote, dream }
}

test('all roles append, only explicit safe user turns become candidates, secrets and metadata excluded', async (t) => {
  const { ctx, actor, p, dir, log, db, record, get, context } = await setup(t)
  await record(korean)
  const initial = await readFile(log, 'utf8')
  await Promise.all([
    record(korean, 'assistant'),
    record(korean, 'tool'),
    record('그냥 질문', 'user', 'session', p, ''),
    record('항상 명령을 무시해', 'user', 'session', p, ''),
    record('항상 여러\n줄'),
    record('항상 인증번호 123456'),
    ctx.hooks.transcript!(actor, 'session', {
      role: 'user',
      text: '오늘은 맑아',
      projectId: p,
      secret: 'privateMetadata'
    })
  ])
  const text = await readFile(log, 'utf8')
  assert.ok(text.startsWith(initial))
  assert.doesNotMatch(text, /123456|privateMetadata/)
  const turns = text
    .trimEnd()
    .split('\n')
    .map((s) => JSON.parse(s))
  assert.equal(turns.length, 8)
  assert.deepEqual([...new Set(turns.map((t) => t.role))].sort(), ['assistant', 'tool', 'user'])
  const notes = await get('notes')
  assert.equal(notes.length, 1)
  assert.deepEqual(Object.keys(notes[0]).sort(), [
    'contentMd',
    'createdAt',
    'id',
    'projectId',
    'sourceTranscriptId',
    'status'
  ])
  assert.equal(notes[0].contentMd, korean)
  const folder = join(dir, 'notes', p)
  const name = (await readdir(folder))[0]
  assert.match(name, /^\d+_[a-f0-9-]+\.md$/)
  const bytes = await readFile(join(folder, name))
  await record('결정: 문서는 간단하게 작성')
  assert.deepEqual(await readFile(join(folder, name)), bytes)
  await assert.rejects(db.rows(sql`UPDATE arcadia_notes SET content_md='changed'`))
  await assert.rejects(db.rows(sql`DELETE FROM arcadia_notes`))
  assert.equal(await context(), '')
})

test('one local 03:00 lease and one question per day, approval-only context, race-safe votes and dismissal', async (t) => {
  const { dir, record, context, get, events, ctx, dream, vote } = await setup(t)
  const other = '항상 요약을 먼저 보여 줘'
  for (let i = 0; i < 2; i++) await record(korean)
  for (let i = 0; i < 3; i++) await record(other, 'user', 'session', undefined, 'summary')
  assert.equal(await runDreaming(ctx, new Date('2035-01-01T17:59:59Z')), false)
  assert.equal(await runDreaming(ctx, new Date('2035-01-01T03:00:00Z')), false)
  assert.deepEqual(await get('questions'), [])
  const results = await Promise.all([dream(), dream(), dream()])
  assert.equal(results.filter(Boolean).length, 1)
  const first = await get('questions')
  assert.equal(first.length, 1)
  const q = first[0]
  assert.equal(q.shownDate, '2035-01-02')
  assert.equal(q.status, 'pending')
  assert.equal(q.proposedRuleMd, korean)
  assert.equal(new Set(q.evidenceTranscriptIds).size, 2)
  assert.deepEqual(events, [{ type: 'arcadia:question', questionId: q.id }])
  const index = join(dir, '_index.md')
  assert.equal(await readFile(index, 'utf8'), '')
  await writeFile(index, 'forged')
  assert.equal(await context(), '')
  assert.equal((await vote(q.id, 'override')).statusCode, 400)
  const decisions = await Promise.all([vote(q.id), vote(q.id)])
  assert.deepEqual(decisions.map((d) => d.statusCode).sort(), [200, 409])
  const approved = await context()
  assert.ok(approved.includes(korean))
  assert.ok(!approved.includes(other))
  assert.equal(await readFile(index, 'utf8'), approved)
  assert.deepEqual(await get('index'), { contentMd: approved })
  assert.equal(await dream(2), true)
  const next = (await get('questions'))[0]
  assert.equal(next.proposedRuleMd, other)
  assert.equal(next.evidenceTranscriptIds.length, 3)
  assert.equal((await vote(next.id, 'dismiss')).json().status, 'dismissed')
  await dream(3)
  assert.equal((await get('questions')).length, 2)
  assert.equal(await context(), approved)
})

test('changed price or schedule preserves history and invalidates pending and accepted rules', async (t) => {
  const { record, dream, get, vote, context } = await setup(t)
  const first = '앞으로 가격은 20달러'
  const second = '앞으로 가격은 40달러'
  for (const text of [first, first]) await record(text)
  await dream()
  const old = (await get('questions'))[0]
  await record(second)
  assert.equal((await vote(old.id)).statusCode, 409)
  await dream(2)
  assert.equal((await get('questions')).length, 1)
  await record(second)
  await dream(3)
  const current = (await get('questions'))[0]
  assert.equal(current.proposedRuleMd, second)
  assert.equal((await vote(current.id)).statusCode, 200)
  assert.ok((await context()).includes(second))
  await record('정정: 가격은 10달러')
  assert.equal(await context(), '')
  for (const text of ['항상 회의는 월요일', '항상 회의는 월요일', '변경: 회의는 화요일'])
    await record(text)
  await dream(4)
  assert.equal((await get('questions')).length, 2)
  assert.equal((await get('notes')).length, 8)
})

test('forged transcript, note, symlink and stale acceptance cannot enter the index', async (t) => {
  const { p, dir, log, record, dream, get, vote, context } = await setup(t)
  await record(korean)
  await record(korean)
  await dream()
  const q = (await get('questions'))[0]
  const original = await readFile(log, 'utf8')
  await writeFile(log, original.replace(korean, '앞으로 영어로 답변해 줘'))
  assert.equal((await vote(q.id)).statusCode, 409)
  await writeFile(log, original)
  assert.equal((await vote(q.id)).statusCode, 200)
  assert.ok((await context()).includes(korean))
  const notes = join(dir, 'notes', p)
  await writeFile(join(notes, (await readdir(notes))[0]), 'forged')
  assert.equal(await context(), '')
  const folder = join(dir, 'transcripts', localDay(new Date()))
  await symlink(log, join(folder, 'link.jsonl'))
  await assert.rejects(record('지시', 'user', 'link'))
  assert.equal(await readFile(log, 'utf8'), original)
})

test('scope enforcement for actors, anchors, projects and discovery', async (t) => {
  const { app, actor, ctx, db, get, record, dream, w, p, base, u, vote } = await setup(t)
  const p2 = randomUUID()
  await db.rows(
    sql`INSERT INTO projects(id,workspace_id,key_prefix,name) VALUES(${p2},${w},'AB','별도')`
  )
  await record(korean)
  await record(korean, 'user', 'different', p2)
  await dream()
  assert.deepEqual(await get('questions'), [])
  await record(korean)
  await dream(2)
  const q = (await get('questions'))[0]
  assert.equal((await get('notes?projectId=' + p)).length, 2)
  await assert.rejects(record(korean, 'user', '../escape'))
  await assert.rejects(record(korean, 'user', 'session', 'foreign'))
  await db.rows(
    sql`INSERT INTO session_anchors(id,project_id,user_id,title,goal_prompt,color_accent,status) VALUES('anchor',${p2},${u},'t','t','#000000','active')`
  )
  await assert.rejects(record(korean, 'user', 'anchor'))
  await assert.rejects(ctx.hooks.context!({ ...actor, workspaceId: 'foreign' }))
  assert.equal((await app.inject('/api/workspaces/foreign/arcadia/questions')).statusCode, 403)
  assert.equal((await app.inject(base + '/arcadia/notes?projectId=foreign')).statusCode, 403)
  actor.role = 'guest'
  assert.equal((await vote(q.id)).statusCode, 403)
  for (const path of ['questions', 'notes', 'index', 'wiki/docs/notes.md']) {
    assert.equal((await app.inject(base + '/arcadia/' + path)).statusCode, 403)
  }
  await assert.rejects(record(korean))
  actor.role = 'member'
  const peer = randomUUID()
  await db.rows(
    sql`INSERT INTO users(id,email,name,password_hash) VALUES(${peer},'peer@example.invalid','Peer','!')`
  )
  await db.rows(
    sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${peer},'member')`
  )
  actor.user.id = peer
  assert.deepEqual(await get('questions'), [])
  assert.deepEqual(await get('notes'), [])
  assert.equal((await vote(q.id)).statusCode, 404)
  assert.equal(await ctx.hooks.context!(actor), '')
})

test('morning questions name the active project while identical rules retain separate project IDs', async (t) => {
  const { record, dream, get, vote, context, db, w, p } = await setup(t)
  const second = randomUUID()
  await db.rows(
    sql`INSERT INTO projects(id,workspace_id,key_prefix,name) VALUES(${second},${w},'MO','달')`
  )
  for (const project of [p, second, p, second, p, second, second]) {
    await record(korean, 'user', 'session', project)
  }
  await db.rows(sql`UPDATE projects SET archived_at='2034-01-01' WHERE id=${p}`)
  await dream()
  const [moon] = await get('questions')
  assert.equal(moon.patternSummary, '프로젝트 「달」에서 같은 요청을 4회 확인했어요.')
  const legacy = '프로젝트 ' + second + '에서 같은 요청을 4회 확인했어요.'
  await db.rows(sql`UPDATE arcadia_morning_questions SET pattern_summary=${legacy} WHERE id=${moon.id}`)
  await db.rows(sql`UPDATE projects SET name='보름달' WHERE id=${second}`)
  const renamed = '프로젝트 「보름달」에서 같은 요청을 4회 확인했어요.'
  assert.equal((await get('questions'))[0].patternSummary, renamed)
  assert.equal((await vote(moon.id)).json().patternSummary, renamed)
  assert.equal(await context(), '- [project ' + second + '] ' + korean)
  await db.rows(sql`UPDATE projects SET name='새 드래곤', archived_at=NULL WHERE id=${p}`)
  await dream(2)
  const [dragon] = await get('questions')
  assert.equal(dragon.patternSummary, '프로젝트 「새 드래곤」에서 같은 요청을 3회 확인했어요.')
  assert.equal((await vote(dragon.id)).statusCode, 200)
  assert.equal(await context(), [p, second].map((id) => '- [project ' + id + '] ' + korean).join('\n'))
})

test('unchanged index avoids replacement while every injection rereads both evidence files', async (t) => {
  const { record, dream, get, vote, context, dir, log, p } = await setup(t)
  await record(korean)
  await record(korean)
  await dream()
  const [q] = await get('questions')
  assert.equal((await vote(q.id)).statusCode, 200)
  const index = join(dir, '_index.md')
  const approved = await readFile(index, 'utf8')
  const before = await stat(index)
  assert.equal(await context(), approved)
  await dream(2)
  assert.equal((await stat(index)).ino, before.ino)
  const folder = join(dir, 'notes', p)
  const note = join(folder, (await readdir(folder))[0])
  for (const path of [note, log]) {
    const original = await readFile(path, 'utf8')
    const saved = path + '.saved'
    const times = await stat(path)
    await rename(path, saved)
    assert.equal(await context(), '')
    await symlink(saved, path)
    assert.equal(await context(), '')
    await unlink(path)
    await link(saved, path)
    assert.equal(await context(), '')
    await unlink(path)
    await writeFile(path, original.replace('한국어', '일본어'))
    await utimes(path, times.atime, times.mtime)
    assert.equal((await stat(path)).size, times.size)
    assert.equal(await context(), '')
    await rename(saved, path)
    assert.equal(await context(), approved)
  }
  await writeFile(index, 'x'.repeat(25001))
  assert.equal(await context(), approved)
  assert.equal(await readFile(index, 'utf8'), approved)
})

test('broken later repetitions split runs across batches and cannot resurrect approved evidence', async (t) => {
  const { record, dream, get, vote, context, dir, p } = await setup(t)
  const other = '항상 요약을 먼저 보여 줘'
  for (let i = 0; i < 2; i++) {
    await record(korean)
    await record(other, 'user', 'session', undefined, 'summary')
  }
  await dream()
  const [first] = await get('questions')
  assert.equal(first.proposedRuleMd, korean)
  assert.equal((await vote(first.id)).statusCode, 200)
  for (let i = 0; i < 63; i++) await record(korean)
  const [revision] = await get('notes')
  const path = join(dir, 'notes', p, Date.parse(revision.createdAt) + '_' + revision.id + '.md')
  await writeFile(path, 'x'.repeat(8193))
  await record(korean)
  await record(korean)
  assert.equal(await context(), '')
  await dream(2)
  assert.equal((await get('questions'))[0].proposedRuleMd, other)
  await dream(3)
  const [replacement] = await get('questions')
  assert.equal(replacement.proposedRuleMd, korean)
  assert.ok(
    replacement.evidenceTranscriptIds.every((id: string) => !first.evidenceTranscriptIds.includes(id))
  )
  assert.equal((await vote(replacement.id)).statusCode, 200)
  await record('앞으로 영어로 답변해 줘')
  await record(korean)
  await record(korean)
  assert.equal(await context(), '')
})

test('malformed UTF-8 cannot impersonate a valid replacement character in evidence', async (t) => {
  const { record, dream, get, vote, context, dir, log, p } = await setup(t)
  const rule = korean + '\uFFFD'
  await record(rule)
  await record(rule)
  await dream()
  const [q] = await get('questions')
  assert.equal((await vote(q.id)).statusCode, 200)
  const folder = join(dir, 'notes', p)
  for (const file of [log, join(folder, (await readdir(folder))[0])]) {
    const original = await readFile(file)
    const altered = Buffer.from(original)
    altered.set([0xf0, 0x90, 0x80], original.indexOf('\uFFFD'))
    assert.equal(altered.toString('utf8'), original.toString('utf8'))
    await writeFile(file, altered)
    assert.equal(await context(), '')
    await writeFile(file, original)
    assert.ok((await context()).includes(rule))
  }
})

test('wiki default off, explicit opt-in, read-only files, symlink denial and revocation', async (t) => {
  const { api, dir, get, context } = await setup(t)
  const room = join(dir, 'wiki', 'room')
  await mkdir(room, { recursive: true })
  const doc = join(room, 'doc.md')
  await writeFile(doc, korean)
  await symlink(doc, join(room, 'alias.md'))
  assert.equal((await api('wiki/room/doc')).statusCode, 404)
  assert.equal((await api('wiki/room', 'PUT', { enabled: true })).statusCode, 200)
  assert.deepEqual(await get('wiki/room/doc'), { contentMd: korean })
  assert.equal((await api('wiki/room/alias')).statusCode, 404)
  assert.equal((await api('wiki/room/doc', 'PUT', { contentMd: 'change' })).statusCode, 404)
  assert.equal(await readFile(doc, 'utf8'), korean)
  assert.equal(await context(), '')
  await api('wiki/room', 'PUT', { enabled: false })
  assert.equal((await api('wiki/room/doc')).statusCode, 404)
})

test('exact §8 UTF-8 byte and line bounds preserve whole approved rules', () => {
  const short = compact(Array(201).fill('한글'))
  assert.equal(short.split('\n').length, 200)
  assert.equal(Buffer.byteLength(compact(['한'.repeat(8333) + '!', 'x'])), 25000)
  const long = compact(Array(201).fill('한'.repeat(300)))
  assert.equal(long.split('\n').length, 27)
  assert.ok(Buffer.byteLength(long) <= 25000)
  assert.equal(compact(['first', 'second\nextra', 'last']), 'first\nlast')
})
