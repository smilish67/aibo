import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type RequestListener } from 'node:http'
import { once } from 'node:events'
import { randomBytes, randomInt, createHash, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { sql } from '../db/connect.ts'
import { installDesk } from '../src/desk/index.ts'
import { createAnchor } from '../src/desk/tabs.ts'
import { browse, installBrowser } from '../src/browser/index.ts'
import { addressesIn } from '../src/browser/addresses.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installWork } from '../src/work/index.ts'
import { asking } from './asking.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'
import { standIn } from './stand-in-endpoint.ts'

const modules = [installWork, installCharacters, installDesk, installBrowser, installAssistant]

/** A site of this computer that the server's browser may open, and the paths it was asked for. */
async function allowedSite(t: TestContext, page: RequestListener) {
  const paths: string[] = []
  const server = createServer((req, res) => {
    paths.push(req.url!)
    res.setHeader('content-type', 'text/html; charset=utf-8')
    page(req, res)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as { port: number }
  const origin = 'http://127.0.0.1:' + port
  const before = process.env.AIBO_BROWSER_ORIGINS
  process.env.AIBO_BROWSER_ORIGINS = origin
  t.after(() => {
    if (before === undefined) delete process.env.AIBO_BROWSER_ORIGINS
    else process.env.AIBO_BROWSER_ORIGINS = before
    server.close()
    server.closeAllConnections()
  })
  return { origin, paths }
}

test('address references are positional, bounded and mask unsafe and duplicate data', () => {
  const first = 'https://private.invalid/docs'
  assert.deepEqual(addressesIn('“' + first + '” <' + first + '>'), {
    masked: '“[URL 1]” <[URL 2]>',
    addresses: [first, first]
  })
  const data = [
    first,
    first,
    'javascript:alert("private")',
    'data:text/html,<p>private</p>',
    'custom+app:private',
    'mailto:private@example.invalid',
    'file:/private',
    'blob:' + first,
    'https://user:private@example.invalid/',
    '//private.invalid',
    'www.private.invalid'
  ]
  const { masked, addresses } = addressesIn(data.join(' '))
  assert.deepEqual(addresses, data.slice(0, 8))
  assert.equal(
    masked,
    '[URL 1] [URL 2] [URL 3] [URL 4] [URL 5] [URL 6] [URL 7] [URL 8] [URL] [URL] [URL]'
  )
})

test(
  'on a PC open makes a tab for the owner only, in the work area that is in front',
  { skip: process.platform === 'win32', timeout: 90000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'aibo-web-'))
    const restore = await fakeAgent(root)
    t.after(async () => {
      restore()
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
    })
    const place = await live(t, [...modules.slice(0, -1), installDesktop, installAssistant])
    const { owner, w, p, project, ctx, db, origin } = place
    const { api } = owner
    const area = await api(project + '/areas', 'POST', { name: '자료' })
    const tabs = () => api(project + '/tabs?area=' + area.id)
    const ask = asking({ ...place, project: project })
    const url = 'https://example.invalid/'
    const open = async (thing: string) => (await ask([['open', { thing }]])).said[0]
    const actor = {
      workspaceId: w,
      deviceId: owner.deviceId,
      user: { id: owner.userId, email: '', name: '' },
      role: 'owner' as const
    }
    const here = { ...actor, areaId: area.id }

    for (const bad of [
      'https://private@example.invalid',
      'https://private:pass@example.invalid',
      'https://site.invalid:4310/',
      'http://localhost:4317/',
      origin
    ])
      assert.equal((await open(bad)).status, 'refused', bad)
    assert.equal((await api(project + '/tabs')).tabs.length, 1)

    const added = await browse(ctx, here, p, 'first', url)
    const again = await browse(ctx, here, p, 'second', 'HTTPS://EXAMPLE.invalid')
    assert.deepEqual(again.target, added.target)
    const space = await tabs()
    assert.deepEqual(space.tabs.slice(1), [
      { id: added.target!.tabId, kind: 'web', title: 'example.invalid', url }
    ])
    assert.equal(space.activeTabId, added.target!.tabId)
    assert.equal((await api(project + '/tabs')).tabs.length, 1)
    assert.deepEqual(await api(project + '/anchors?area=' + area.id), [])
    assert.deepEqual(await api(project + '/board?area=' + area.id), [])

    const full = {
      ...space,
      tabs: [
        ...space.tabs,
        ...Array.from({ length: 126 }, () => ({ id: randomUUID(), kind: 'web', title: '웹' }))
      ]
    }
    await api(project + '/tabs?area=' + area.id, 'PUT', full)
    assert.deepEqual((await browse(ctx, here, p, 'third', url)).target, added.target)
    assert.equal((await browse(ctx, here, p, 'fourth', url + 'more')).target, undefined)
    assert.deepEqual(await tabs(), full)

    await assert.rejects(browse(ctx, actor, randomUUID(), 'x', url), /project_not_found/)
    await assert.rejects(browse(ctx, { ...actor, areaId: 'missing' }, p, 'x', url), /area_not_found/)
    const stranger = { ...actor, user: { ...actor.user, id: randomUUID() } }
    await assert.rejects(browse(ctx, stranger, p, 'x', url), /operator_only/)
    await db.rows(sql`UPDATE workspace_members SET role='member' WHERE workspace_id=${w}`)
    await assert.rejects(browse(ctx, actor, p, 'x', url), /operator_only/)
    assert.equal((await api(project + '/tabs')).tabs.length, 1)
  }
)

test('a server opens an allowed site in its own browser and hands a login to its owner', async (t) => {
  const site = await allowedSite(t, (req, res) =>
    res.end(
      '<title>릴리스 확인</title>' + (req.url === '/login' ? '<input type="password">' : '본문 1234')
    )
  )
  const { asked } = await standIn(t)
  const { owner, w, p, project, origin, ctx, db } = await live(t, modules)
  const { api } = owner
  const events = t.mock.method(ctx.security, 'publish')
  const takeovers = () =>
    events.mock.calls.flatMap(({ arguments: [, event] }) =>
      event.type === 'anchor:takeover' ? [event] : []
    )
  /** What Aibo was told by each call to open. */
  async function open(things: string[], id: string = randomUUID()) {
    const { text } = await api(project + '/instructions', 'POST', {
      id,
      projectId: p,
      prompt: JSON.stringify(things.map((thing) => ['open', { thing }]))
    })
    return text
      .split('\n')
      .filter((row: string) => row.startsWith('{'))
      .map((row: string) => JSON.parse(row)) as { status: string; message: string }[]
  }

  const [elsewhere, query, secret] = await open([
    'https://invalid.example/',
    site.origin + '/docs?q=avoidthis',
    site.origin.replace('//', '//user:private@') + '/docs'
  ])
  assert.deepEqual([elsewhere.status, query.status, secret.status], ['refused', 'refused', 'refused'])
  assert.doesNotMatch(query.message + secret.message, /avoidthis|private/)
  assert.equal(site.paths.length, 0)
  assert.deepEqual(await api(project + '/anchors'), [])

  const [first, repeated] = await open([site.origin + '/docs', site.origin + '/docs'], 'inspect')
  assert.deepEqual(first, { status: 'displayed', message: 'It is in front of the user.' })
  assert.deepEqual(repeated, first)
  assert.deepEqual(await open([site.origin + '/docs', site.origin + '/docs'], 'inspect'), [
    first,
    repeated
  ])
  assert.deepEqual(site.paths, ['/docs'])
  const [row] = await api(project + '/anchors')
  const space = await api(project + '/tabs')
  assert.equal(space.tabs.length, 2)
  assert.equal(space.activeTabId, row.ownedTabIds[0])
  assert.equal(space.tabs[1].anchorId, row.id)
  assert.deepEqual(takeovers(), [])

  const [login, still] = await open([site.origin + '/login', site.origin + '/login'])
  assert.match(login.message, /log in\..*give control back/)
  assert.deepEqual(still, login)
  assert.equal(site.paths.filter((path) => path === '/login').length, 1)
  assert.equal(takeovers().length, 1)
  const [{ anchorId }] = takeovers()
  const status = async () =>
    (await api(project + '/anchors')).find((one: { id: string }) => one.id === anchorId).status
  assert.equal(await status(), 'waiting_approval')
  await api(project + '/anchors/' + anchorId + '/return', 'POST', {})
  assert.equal(await status(), 'active')
  // Neither the page nor where it was found reaches the model through the tool.
  const told = asked.flatMap((body) => body.messages.filter((message) => message.role === 'tool'))
  assert.doesNotMatch(JSON.stringify(told), /127\.0\.0\.1|릴리스 확인|1234|avoidthis/)

  const response = await fetch(origin + '/api/auth/register', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({
      email: randomUUID() + '@example.invalid',
      password: randomBytes(18).toString('hex'),
      name: '지은'
    })
  })
  const cookie = response.headers.get('set-cookie')!.split(';')[0]
  const { user } = await response.json()
  await db.rows(
    sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${user.id},'member')`
  )
  const theirs = await fetch(origin + project + '/instructions', {
    method: 'POST',
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      id: randomUUID(),
      projectId: p,
      prompt: JSON.stringify([['open', { thing: site.origin + '/member' }]])
    })
  })
  assert.match((await theirs.json()).text, /"status":"refused"/)
  assert.ok(!site.paths.includes('/member'))
})

test('a sign-in code that a page asks for waits in the inbox', async (t) => {
  const site = await allowedSite(t, (_, res) => res.end('<input autocomplete="one-time-code">'))
  await standIn(t)
  const { owner, p, project, base } = await live(t, modules)
  const { text } = await owner.api(project + '/instructions', 'POST', {
    id: randomUUID(),
    projectId: p,
    prompt: JSON.stringify([['open', { thing: site.origin + '/verify' }]])
  })
  assert.match(text, /sign-in code.*inbox/)
  const [challenge] = await owner.api(base + '/challenges')
  const [row] = await owner.api(project + '/anchors')
  assert.equal(challenge.anchorId, row.id)
  assert.equal(row.status, 'waiting_approval')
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
    const { owner, create, base, project, w, p, ctx, db } = await live(t, [installDesk, installBrowser])
    const primary = owner.api
    const secondary = await create()
    const devices = await primary(project + '/devices')
    assert.equal(devices.length, 2)
    assert(devices.some((d: { current: boolean; id: string }) => d.current && d.id === owner.deviceId))
    const actor = {
      workspaceId: w,
      deviceId: owner.deviceId,
      user: { id: owner.userId, email: '', name: '' },
      role: 'owner' as const
    }
    const anchor = await createAnchor(ctx, actor, p, {
      title: '테스트 페이지 확인',
      goalPrompt: '테스트 페이지 확인'
    })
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
