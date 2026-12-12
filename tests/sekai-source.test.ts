import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { readTickets } from '../src/main/sekai/tickets'
import { fixture, mockTicket, serve } from './sekai-fixture'

const read = (rows: unknown[]) => readTickets(Buffer.from(JSON.stringify(rows)))
test('only unambiguous local UUID rows, no Plane metadata, links, notes or duplicate keys', () => {
  const one = mockTicket('딸기 ] [ " \u2665')
  const duplicate = mockTicket('중복')
  const bad: Record<string, unknown>[] = [
    { project: 'p' },
    { remote: 'remote-id' },
    { project: null },
    { project: undefined },
    { remote: undefined },
    { remote_version: 'v' },
    { remote_day: '2027-03-03' },
    { remote_state: 'id' },
    { priority: 'low' },
    { plane_summary: 'summary' },
    { source: 'plane' },
    { revision: '1' },
    { revision: 0 },
    { id: '123' },
    { title: 'https://not-a-url.example/' },
    { title: 'file:///secret' },
    { title: 'aibo://invoke' },
    { title: '보고서 www.invalid.com' },
    { title: '[링크](local)' },
    { title: '글\u202e변조' },
    { title: '\ud800' },
    { state: 'running' },
    { due: '2027-02-29' },
    { day: '' },
    { start: '8:30' },
    { start: '09:30', end: '09:20' },
    { end: '' }
  ]
  const rows = [
    one,
    ...bad.map((x) => mockTicket('skip', x)),
    duplicate,
    { ...duplicate, id: duplicate.id.toUpperCase(), project: 'p' }
  ]
  const result = read(rows)
  assert.deepEqual(
    result.tickets.map((t) => t.title),
    [one.title]
  )
  assert.equal(result.excluded, rows.length - 1)
  assert.doesNotMatch(JSON.stringify(result), /private|notes|plane|remote|project|skip|중복/)
  assert.ok(!JSON.stringify(result).includes(one.id))
  for (const raw of [
    '[]{}',
    '[[]]',
    '{"jobs":[]}',
    '[{"project":"p","project":""}]',
    '[{"id":0,}]',
    '[{},]',
    '[{"title":"\\q"}]'
  ])
    assert.throws(() => readTickets(Buffer.from(raw)), /형식/)
})
test('opt-in loopback GET twice without proxy, profile, cookies, redirects or decoding the response tail', async (t) => {
  const picked = mockTicket('한글 ] "문자" 이어 읽기', { notes: '무시할 " ] [ 문자열' })
  const body = Buffer.from(
    '{"today": "2027-03-05", "chat_turns": [], "tasks": ' +
      JSON.stringify([picked, mockTicket('Plane제외', { project: 'w' })])
  )
  const calls: string[] = []
  const port = await serve(t, (req, res) => {
    calls.push(req.method + ' ' + req.url)
    assert.equal(req.headers.authorization, undefined)
    assert.equal(req.headers.cookie, undefined)
    assert.equal(req.headers.host, '127.0.0.1:' + port)
    res.setHeader('Content-Type', 'application/json')
    const cut = body.indexOf('한글') + 1
    res.write(body.subarray(0, 9))
    setImmediate(() => {
      res.write(body.subarray(9, cut))
      setImmediate(() => {
        // Invalid UTF-8 and malformed JSON in the suffix must never be decoded.
        res.end(
          Buffer.concat([
            body.subarray(cut),
            Buffer.from(',"jobs":["private-job"'),
            Buffer.from([255])
          ])
        )
      })
    })
  })
  const f = fixture(t, [], { port })
  await assert.rejects(
    f.sekai.invoke('sekai:preview', { source: 'local', requestId: randomUUID() })
  )
  await assert.rejects(
    f.sekai.invoke('sekai:preview', {
      source: 'local',
      approved: true,
      requestId: randomUUID(),
      port
    })
  )
  assert.deepEqual(calls, [])
  const p = await f.preview()
  assert.equal(p.rows.length, 1)
  assert.equal(p.rows[0].title, picked.title)
  assert.equal(p.excluded, 1)
  assert.doesNotMatch(JSON.stringify(p), /private|무시|Plane제외|\/api/)
  assert.equal((await f.list()).tasks.length, 0)
  assert.equal((await f.apply(p)).tasks, 1)
  assert.deepEqual(calls, ['GET /api/snapshot', 'GET /api/snapshot'])
})
test('redirects, nonempty chat prefix, missing terminator and unexpected encoding fail closed', async (t) => {
  let round = 0
  const seen: string[] = []
  const port = await serve(t, (req, res) => {
    seen.push(req.url!)
    res.setHeader('Content-Type', 'application/json')
    if (round === 0) {
      res.statusCode = 302
      res.setHeader('Location', '/api/mobile')
    }
    if (round === 3) res.setHeader('Content-Encoding', 'gzip')
    res.end(
      [
        '',
        '{"today":"2027-01-01","chat_turns":["private"],"tasks":[]}',
        '{"today":"2027-01-01","chat_turns":[],"tasks":[',
        ''
      ][round]
    )
  })
  const f = fixture(t, [], { port })
  for (round = 0; round < 4; round++) {
    await assert.rejects(
      f.preview(),
      (e) => e instanceof Error && !/private|mobile|127\.0|GET/.test(e.message)
    )
  }
  assert.deepEqual(seen, Array(4).fill('/api/snapshot'))
})
test('discard and window release cancel pending reads, late requests cannot erase the newer preview', async (t) => {
  let resolve!: () => void
  const start = new Promise<void>((r) => {
    resolve = r
  })
  const port = await serve(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.write('{"today"')
    resolve()
  })
  const f = fixture(t, [], { port })
  const id = randomUUID(),
    waiting = f.preview(id)
  await start
  await f.sekai.invoke('sekai:discard', { requestId: id })
  await assert.rejects(waiting, /바뀌었거나/)
  const next = fixture(t, [mockTicket('새로 열기')])
  const p = await next.preview()
  await next.sekai.invoke('sekai:discard', { requestId: id })
  assert.equal((await next.apply(p)).tasks, 1)
  const p2 = await next.preview()
  next.sekai.release()
  await assert.rejects(next.apply(p2), /바뀌었거나/)
})
test('file picker cancellation, invalid JSON, size and symlink barriers, no paths in IPC errors', async (t) => {
  const f = fixture(t, [], { chooseFile: async () => undefined })
  assert.equal(await f.preview(), null)
  const g = fixture(t, [])
  writeFileSync(g.file, '{"tasks": [],"jobs":"private"}')
  await assert.rejects(g.preview(), /배열/)
  writeFileSync(g.file, Buffer.alloc(4 * 1024 * 1024 + 1))
  await assert.rejects(g.preview(), /4MB/)
  if (process.platform !== 'win32') {
    unlinkSync(g.file)
    symlinkSync(f.file, g.file)
    await assert.rejects(g.preview(), /링크/)
  }
  unlinkSync(g.file)
  await assert.rejects(g.preview(), (e) => e instanceof Error && !e.message.includes(g.file))
})
