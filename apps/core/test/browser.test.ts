import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomInt, createHash, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { sql } from '../db/connect.ts'
import { installDesk } from '../src/desk/index.ts'
import { browse, installBrowser } from '../src/browser/index.ts'
import { addressesIn } from '../src/browser/addresses.ts'
import { assistant } from '../src/assistant/index.ts'
import { parseCall, type Decision } from '../src/assistant/toolkit.ts'
import { live } from './live.ts'

function embedded(t: TestContext) {
  const before = process.env.AIBO_DESKTOP_TOKEN
  process.env.AIBO_DESKTOP_TOKEN = randomUUID().replaceAll('-', '').repeat(2)
  t.after(() => {
    if (before === undefined) delete process.env.AIBO_DESKTOP_TOKEN
    else process.env.AIBO_DESKTOP_TOKEN = before
  })
}

const web = (address: number) => ({ name: 'web', args: { address } }) as const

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

test('embedded owner opens free web tabs only via typed actions, scoped to the active area', async (t) => {
  embedded(t)
  const url = 'https://example.invalid'
  const prompt = url + ' 열어 줘'
  let decision: Decision = web(1)
  const seen: unknown[] = []
  const { owner, w, p, project, ctx, db, origin } = await live(t, [
    installDesk,
    installBrowser,
    assistant(
      {},
      async () => assert.fail('unexpected completion'),
      async (_actor, turn) => {
        seen.push(turn)
        return decision
      }
    )
  ])
  const { api } = owner
  const area = await api(project + '/areas', 'POST', { name: '자료' })
  const suffix = '?area=' + area.id
  const tabs = () => api(project + '/tabs' + suffix)
  const ask = (prompt: string, id: string = randomUUID(), status = 200) =>
    api(project + '/instructions' + suffix, 'POST', { projectId: p, prompt, id }, status)
  const transcripts: unknown[] = []
  ctx.hooks.transcript = async (_a, _id, entry) => {
    transcripts.push(entry)
  }
  const guards = t.mock.method(ctx.security, 'guard')
  const events = t.mock.method(ctx.security, 'publish')
  for (const bad of [
    'file:///notes',
    'javascript:alert(1)',
    'data:text/html,<script>private</script>',
    'blob:https://example.invalid/private',
    'intent:private',
    'file:/private',
    'https://@example.invalid',
    'https://private@example.invalid',
    'https://private:pass@example.invalid',
    'https://site.invalid:4310/',
    'http://localhost:4317/',
    origin,
    url + '/page?x=private',
    url + '/page#private',
    url + '/%74oken/private',
    url + '/%0Aprivate',
    url + '/%250Dprivate',
    url + '/a\\b',
    url + '/https://other.invalid',
    url + '/verify/123456',
    url + '/' + 'a'.repeat(40)
  ])
    assert.match((await ask(bad + ' 열어 줘')).text, /일반 HTTP/)
  decision = { name: 'reply', text: '설명만 할게요.' }
  for (const text of [
    prompt,
    '이 주소를 열어도 될까요? ' + url,
    '“' + prompt + '”',
    '문서에서 복사한 예시\n' + prompt,
    url + '\n열어 줘',
    url + ' ' + prompt,
    prompt + ' 말고 설명해 줘'
  ])
    assert.equal((await ask(text)).text, decision.text)
  assert.ok(seen.length > 0)
  const conversation = await api(project + '/conversation' + suffix)
  assert.equal(conversation.length, seen.length)
  assert.ok(conversation.every((row: { restricted: boolean }) => row.restricted))
  assert.doesNotMatch(
    JSON.stringify([seen, transcripts, conversation]),
    /private|example\.invalid|localhost|123456|127\.0\.0\.1/
  )
  assert.equal(guards.mock.callCount(), 0)
  assert.equal((await tabs()).tabs.length, 1)
  decision = web(1)
  const id = randomUUID()
  const [first, duplicate, again] = await Promise.all([
    ask(prompt, id),
    ask(prompt, id),
    ask('웹 열기: HTTPS://EXAMPLE.invalid/')
  ])
  assert.deepEqual(first, duplicate)
  assert.match(first.text, /웹 탭을 추가/)
  assert.match(again.text, /선택/)
  assert.equal(first.anchorId, undefined)
  const space = await tabs()
  assert.equal(space.tabs.length, 2)
  assert.deepEqual(space.tabs[1], {
    id: space.activeTabId,
    kind: 'web',
    title: 'example.invalid',
    url: url + '/'
  })
  assert.equal(guards.mock.callCount(), 2)
  for (const {
    arguments: [, input]
  } of guards.mock.calls) {
    assert.equal(input.tier, 1)
    assert.equal(input.projectId, p)
  }
  const spots = events.mock.calls.filter((c) => c.arguments[1].type === 'aibo:spotlight')
  assert.equal(spots.length, 2)
  for (const [
    index,
    {
      arguments: [audience, event]
    }
  ] of spots.entries()) {
    assert.equal(event.type, 'aibo:spotlight')
    assert.deepEqual(audience, { workspaceId: w, userId: owner.userId, deviceId: owner.deviceId })
    assert.equal(event.areaId, area.id)
    assert.equal(event.tabId, space.activeTabId)
    assert.equal(event.requestId, [id, again.id][index])
  }
  assert.deepEqual(await api(project + '/anchors' + suffix), [])
  assert.deepEqual(await api(project + '/board' + suffix), [])
  assert.equal((await api(project + '/tabs')).tabs.length, 1)
  const full = {
    ...space,
    tabs: [
      ...space.tabs,
      ...Array.from({ length: 126 }, () => ({ id: randomUUID(), kind: 'web', title: '웹' }))
    ]
  }
  await api(project + '/tabs' + suffix, 'PUT', full)
  decision = web(2)
  assert.match((await ask('https://other.invalid HTTPS://EXAMPLE.invalid/')).text, /선택/)
  decision = web(1)
  assert.match((await ask(url + '/more 열어줘')).text, /가득/)
  assert.deepEqual(await tabs(), full)
  await api(project + '/tabs' + suffix, 'PUT', space)
  assert.match((await ask(url + '/123456 열어줘')).text, /추가/)
  assert.equal((await tabs()).tabs.at(-1).url, url + '/123456')
  assert.doesNotMatch(JSON.stringify([seen, transcripts]), /123456/)
  const actor = {
    workspaceId: w,
    deviceId: owner.deviceId,
    user: { id: owner.userId, email: '', name: '' },
    role: 'owner' as const
  }
  await assert.rejects(browse(ctx, actor, randomUUID(), id, url), /project_not_found/)
  await assert.rejects(browse(ctx, { ...actor, areaId: 'missing' }, p, id, url), /area_not_found/)
  await assert.rejects(
    browse(ctx, { ...actor, user: { ...actor.user, id: randomUUID() } }, p, id, url),
    /operator_only/
  )
  await db.rows(sql`UPDATE workspace_members SET role='member' WHERE workspace_id=${w}`)
  await ask(prompt, randomUUID(), 403)
  await assert.rejects(browse(ctx, actor, p, id, url), /operator_only/)
  assert.equal((await api(project + '/tabs')).tabs.length, 1)
})

test('A URL in a navigation request is never sent to a model, even with selections or no project', async (t) => {
  embedded(t)
  const seen: string[] = []
  const { owner, w, p, project, ctx } = await live(t, [
    installDesk,
    installBrowser,
    assistant(
      {},
      async () => assert.fail('unexpected completion'),
      async (_actor, turn) => {
        seen.push(turn.prompt)
        return web(1)
      }
    )
  ])
  const url = 'https://example.invalid'
  const { api } = owner
  const suffix = ''
  const transcripts: unknown[] = []
  ctx.hooks.transcript = async (_a, _id, entry) => {
    transcripts.push(entry)
  }
  const note = await api(project + '/board' + suffix, 'POST', {
    cardType: 'material',
    payload: { title: '원고', text: '확인 중' }
  })
  const unsafe = url + '/page?x=private 열어 줘'
  const mixed = await api(project + '/instructions' + suffix, 'POST', {
    projectId: p,
    id: randomUUID(),
    prompt: unsafe,
    blockIds: [note.id]
  })
  assert.match(mixed.text, /일반 HTTP/)
  const outside = await api('/api/workspaces/' + w + '/instructions', 'POST', {
    id: randomUUID(),
    prompt: unsafe
  })
  assert.match(outside.text, /프로젝트/)
  assert.deepEqual(seen, ['[URL 1] 열어 줘', '[URL 1] 열어 줘'])
  const projectHistory = await api(project + '/conversation')
  const globalHistory = await api('/api/workspaces/' + w + '/conversation')
  assert.deepEqual(projectHistory, [{ id: mixed.id, restricted: true }])
  assert.deepEqual(globalHistory, [{ id: outside.id, restricted: true }])
  assert.doesNotMatch(JSON.stringify(transcripts), /private|example\.invalid/)
  assert.equal((await api(project + '/tabs')).tabs.length, 1)
  assert.deepEqual(await api(project + '/board'), [note])
})

test('without a model an address never triggers navigation or persists in a conversation', async (t) => {
  embedded(t)
  const {
    owner: { api },
    project,
    p,
    ctx
  } = await live(t, [
    installDesk,
    installBrowser,
    assistant(
      {},
      async () => assert.fail('unexpected completion'),
      async () => undefined
    )
  ])
  const guards = t.mock.method(ctx.security, 'guard')
  const id = 'offline'
  const response = await api(project + '/instructions', 'POST', {
    id,
    projectId: p,
    prompt: '웹 열기: https://example.invalid/docs'
  })
  assert.match(response.text, /연결된 모델이 없어요/)
  assert.deepEqual(
    response.links.map((link: { page: string }) => link.page),
    ['brain']
  )
  assert.deepEqual(await api(project + '/conversation'), [{ id, restricted: true }])
  assert.equal(guards.mock.callCount(), 0)
  assert.equal((await api(project + '/tabs')).tabs.length, 1)
  assert.deepEqual(await api(project + '/anchors'), [])
})

test('web actions cannot supply an address or dereference a missing or stale ordinal', async (t) => {
  embedded(t)
  for (const args of [
    { url: 'https://other.invalid' },
    { address: 1, url: 'https://other.invalid' },
    { address: 'https://other.invalid' },
    { address: '1' },
    { address: 0 },
    { address: -1 },
    { address: 1.5 },
    { address: 9 }
  ])
    assert.equal(parseCall('web', args), undefined)
  assert.deepEqual(parseCall('web', { address: 1 }), web(1))
  const decisions: Decision[] = [web(2), web(1)]
  const {
    owner: { api },
    project,
    p,
    ctx
  } = await live(t, [
    installDesk,
    installBrowser,
    assistant(
      {},
      async () => assert.fail('unexpected completion'),
      async () => {
        const decision = decisions.shift()
        assert.ok(decision)
        return decision
      }
    )
  ])
  const guards = t.mock.method(ctx.security, 'guard')
  for (const prompt of ['https://example.invalid', '[URL 1]']) {
    const result = await api(project + '/instructions', 'POST', {
      id: randomUUID(),
      projectId: p,
      prompt
    })
    assert.match(result.text, /주소를 알려/)
  }
  assert.equal(decisions.length, 0)
  assert.equal(guards.mock.callCount(), 0)
  assert.equal((await api(project + '/tabs')).tabs.length, 1)
})

test('typed browser actions create an owned tab on approved origins and hand off login without credentials', async (t) => {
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
  const seen: unknown[] = []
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
  } = await live(t, [
    installDesk,
    installBrowser,
    assistant(
      {},
      async () => assert.fail('unexpected completion'),
      async (_actor, turn) => {
        assert.ok(turn.execute)
        seen.push(turn)
        await turn.execute({ name: 'speak', args: { text: '주소를 확인할게요.' } })
        seen.push(await turn.execute(web(1)))
        // A repeated tool call within this turn must reuse the first result.
        return web(1)
      }
    )
  ])
  const transcripts: unknown[] = []
  ctx.hooks.transcript = async (_actor, _sid, entry) => {
    transcripts.push(entry)
  }
  const ask = (prompt: string, id: string = randomUUID()) =>
    api(project + '/instructions', 'POST', { projectId: p, id, prompt })
  assert.match((await ask('https://invalid.example 열어 줘')).text, /허용/)
  assert.match((await ask('브라우저 열기: ' + origin + '/doc?token=avoidthis')).text, /매개변수/)
  for (const bad of [
    'blob:' + origin + '/private',
    'javascript:alert("private")',
    origin.replace('//', '//user:private@'),
    origin.replace('//', '//@'),
    origin + '/doc#private',
    origin + '/doc?'
  ])
    assert.match((await ask(bad)).text, /매개변수/)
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
  const history = await api(project + '/conversation')
  assert.equal(history.length, seen.length / 2)
  assert.ok(history.every((row: { restricted: boolean }) => row.restricted))
  assert.doesNotMatch(
    JSON.stringify([seen, transcripts, history]),
    /avoidthis|user:private|alert\(|127\.0\.0\.1|\/docs|\/login|릴리스 확인/
  )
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
      assistant(
        {},
        async () => null,
        async () => ({ name: 'work', args: { action: 'start' } })
      )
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
