import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomInt, createHash, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { sql } from '../db/connect.ts'
import { installDesk } from '../src/desk/index.ts'
import { installBrowser } from '../src/browser/index.ts'
import { assistant } from '../src/assistant/index.ts'
import { live } from './live.ts'

test('direct browser requests create an owned tab on approved origins and hand off login without credentials', async (t) => {
  const paths: string[] = []
  const server = createServer((req, res) => {
    paths.push(req.url!)
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end(
      '<title>릴리스 확인</title>' +
        (req.url === '/login'
          ? '<input type="password">'
          : req.url === '/verify'
            ? '<input autocomplete="one-time-code">'
            : '')
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const origin = 'http://127.0.0.1:' + addr.port
  const before = process.env.AIBO_BROWSER_ORIGINS
  process.env.AIBO_BROWSER_ORIGINS = origin
  t.after(() => {
    if (before === undefined) delete process.env.AIBO_BROWSER_ORIGINS
    else process.env.AIBO_BROWSER_ORIGINS = before
    server.close()
    server.closeAllConnections()
  })
  const {
    owner: { api },
    p,
    project,
    base,
    ctx
  } = await live(t, [installDesk, installBrowser, assistant({}, async () => null)])
  const transcripts: unknown[] = []
  ctx.hooks.transcript = async (_actor, _sid, entry) => {
    transcripts.push(entry)
  }
  const ask = (prompt: string, id = 'request-' + paths.length + '-' + Math.random()) =>
    api(project + '/instructions', 'POST', { projectId: p, id, prompt })
  assert.match((await ask('https://invalid.example 열어 줘')).text, /허용/)
  assert.match((await ask('브라우저 열기: ' + origin + '/doc?token=avoidthis')).text, /매개변수/)
  assert.deepEqual(paths, [])
  assert.equal((await api(project + '/anchors')).length, 0)
  const info = await ask(origin + '/docs 열어 줘', 'inspect')
  assert.match(info.text, /릴리스 확인/)
  assert.deepEqual(await ask(origin + '/docs 열어 줘', 'inspect'), info)
  assert.equal(paths.filter((s) => s === '/docs').length, 1)
  const tabs = await api(project + '/tabs')
  const row = (await api(project + '/anchors'))[0]
  assert.equal(row.id, info.anchorId)
  assert.equal(tabs.activeTabId, row.ownedTabIds[0])
  assert.equal(tabs.tabs[1].anchorId, row.id)
  const login = await ask(origin + '/login 브라우저에서 열어줘')
  assert.match(login.text, /제어권/)
  const status = async (id: string) =>
    (await api(project + '/anchors')).find((e: { id: string }) => e.id === id)?.status
  assert.equal(await status(login.anchorId), 'waiting_approval')
  await api(project + '/anchors/' + login.anchorId + '/return', 'POST', {})
  assert.equal(await status(login.anchorId), 'active')
  const step = await ask('웹 확인: ' + origin + '/verify')
  assert.match(step.text, /인증번호/)
  const queue = await api(base + '/challenges')
  assert.equal(queue.length, 1)
  assert.equal(queue[0].anchorId, step.anchorId)
  assert.doesNotMatch(JSON.stringify(transcripts), /avoidthis|127\.0\.0\.1|\/docs|\/login/)
})

test(
  'isolated browser receives one approved code from the chosen device and rejects stale pages',
  { timeout: 165000 },
  async (t) => {
    const code = randomInt(100000, 1000000).toString()
    const digest = createHash('sha256').update(code).digest('hex')
    let observed = 0
    const server = createServer((req, res) => {
      if (req.url === '/confirmed' && req.method === 'POST') {
        observed++
        res.writeHead(204)
        res.end()
        return
      }
      res.setHeader('Content-Type', 'text/html;charset=utf-8')
      res.end(`<title>테스트 인증</title><input autocomplete="one-time-code" inputmode="numeric" maxlength="6">
    <script>document.querySelector('input').addEventListener('input',async function(){
      const data=new TextEncoder().encode(this.value)
      const result=await crypto.subtle.digest('SHA-256',data)
      data.fill(0)
      if(!this.value && Array.from(new Uint8Array(result),n=>n.toString(16).padStart(2,'0')).join('')==='${digest}')fetch('/confirmed',{method:'POST'})
    })</script>`)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const addr = server.address()
    assert(addr && typeof addr !== 'string')
    const origin = 'http://127.0.0.1:' + addr.port
    const old = process.env.AIBO_BROWSER_ORIGINS
    process.env.AIBO_BROWSER_ORIGINS = origin
    t.after(() => {
      if (old === undefined) delete process.env.AIBO_BROWSER_ORIGINS
      else process.env.AIBO_BROWSER_ORIGINS = old
      server.close()
      server.closeAllConnections()
    })
    const { owner, create, base, project, p, db } = await live(t, [
      installDesk,
      installBrowser,
      assistant({}, async () => null)
    ])
    const primary = owner.api
    const secondary = await create()
    const devices = await primary(project + '/devices')
    assert.equal(devices.length, 2)
    assert(devices.some((d: { current: boolean; id: string }) => d.current && d.id === owner.deviceId))
    const { anchorId } = await primary(project + '/instructions', 'POST', {
      projectId: p,
      id: randomUUID(),
      prompt: '테스트 페이지 확인 작업을 시작해 줘'
    })
    const anchor = { id: anchorId }
    const browser = project + '/anchors/' + anchor.id + '/browser'
    const board = { id: 'board', kind: 'board', title: '보드' }
    const setTab = (url: string) =>
      primary(project + '/tabs', 'PUT', {
        projectId: p,
        activeTabId: 'web',
        tabs: [board, { id: 'web', anchorId: anchor.id, title: '인증', kind: 'web', url }]
      })
    const open = (status = 200) =>
      primary(browser, 'POST', { tabId: 'web', deviceId: secondary.deviceId }, status)
    await setTab('https://example.invalid/unknown')
    await open(403)
    // A user may enter a bare origin without the slash added by URL.href.
    await setTab(origin)
    const first = await open()
    assert.equal(first.title, '테스트 인증')
    await open(409)
    assert.deepEqual(await primary(base + '/challenges'), [])
    const challenge = (await secondary.api(base + '/challenges'))[0]
    assert.equal(challenge.id, first.challengeId)
    const ttl = Date.parse(challenge.expiresAt) - Date.now()
    assert.ok(ttl <= 120000 && ttl >= 115000)
    const inject = '/api/auth/2fa/' + first.challengeId
    const approve = base + '/approvals/' + challenge.approvalId
    await secondary.api(inject, 'POST', { code }, 409)
    await primary(inject, 'POST', { code }, 410)
    await primary(approve, 'POST', { decision: 'approve' }, 409)
    assert.equal(observed, 0)
    await secondary.api(approve, 'POST', { decision: 'approve' })
    await secondary.api(inject, 'POST', { code })
    await secondary.api(inject, 'POST', { code }, 410)
    for (let i = 0; observed === 0 && i < 50; i++) await delay(30)
    assert.equal(observed, 1)
    assert.equal((await primary(project + '/anchors'))[0].status, 'active')
    const next = await open()
    const second = (await secondary.api(base + '/challenges'))[0]
    await setTab(origin + '/unrelated')
    await secondary.api(base + '/approvals/' + second.approvalId, 'POST', { decision: 'approve' })
    await secondary.api('/api/auth/2fa/' + next.challengeId, 'POST', { code }, 409)
    assert.equal((await primary(project + '/anchors'))[0].status, 'waiting_2fa')
    assert.equal(observed, 1)
    // Only hash-bound action metadata may survive. The code never appears in a stored payload.
    assert.ok(
      (await db.rows<{ payload_json: string }>(sql`SELECT payload_json FROM approvals`)).every(
        (row) => !row.payload_json.includes('"code"')
      )
    )
    if (process.env.AIBO_REAL_TTL === '1') {
      await setTab(origin + '/check')
      const third = await open()
      const item = (await secondary.api(base + '/challenges'))[0]
      await secondary.api(base + '/approvals/' + item.approvalId, 'POST', { decision: 'approve' })
      await delay(Math.max(0, Date.parse(item.expiresAt) - Date.now()) + 300)
      await secondary.api('/api/auth/2fa/' + third.challengeId, 'POST', { code }, 410)
      assert.equal((await primary(project + '/anchors'))[0].status, 'waiting_2fa')
      assert.deepEqual(await secondary.api(base + '/challenges'), [])
      assert.equal(observed, 1)
      t.diagnostic('Real 120-second expiration paused the anchor. No second field injection.')
    }
  }
)
