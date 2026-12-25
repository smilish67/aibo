import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { checkShell, desktop } from './fixture.mjs'

test('T1.3 · hosted inbox follows the agenda clock and discards obsolete Google results', async (t) => {
  const env = process.env
  process.env = {
    ...env,
    GOOGLE_CLIENT_ID: 'fixture',
    GOOGLE_CLIENT_SECRET: randomUUID(),
    GOOGLE_REDIRECT_URI: 'http://127.0.0.1:4310/api/google/callback',
    AIBO_TIMEZONE: 'Asia/Seoul'
  }
  t.after(() => {
    process.env = env
  })
  const { page, title, button, tab } = await desktop(t)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Los_Angeles' })
  const link = async (deny = false) => {
    const base = new URL('/api/google/', page.url())
    const start = await page.request.get(new URL('start', base).href, { maxRedirects: 0 })
    const state = new URL(start.headers().location).searchParams.get('state')
    const result = await page.request.get(new URL('callback', base).href, {
      params: deny ? { state, error: 'access_denied' } : { state, code: 'fixture' },
      headers: { Accept: 'text/html' },
      maxRedirects: 0
    })
    assert.equal(result.status(), deny ? 409 : 302)
    if (deny) {
      const html = await result.text()
      assert.match(html, /href="\/api\/google\/start"/)
      assert.match(html, /href="\/"/)
      assert.ok(!html.includes(state) && !html.includes('access_denied'))
    } else assert.equal(result.headers().location, '/#google-inbox')
  }
  let account = '첫 계정'
  let mode = 'normal'
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const day = (time) => new Date(time + 9 * 3600000).toISOString().slice(0, 10)
  const label = (date) =>
    new Intl.DateTimeFormat('ko-KR', { timeZone: 'UTC', dateStyle: 'long' }).format(new Date(date))
  let first
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input)
    if (url.href === 'https://oauth2.googleapis.com/token')
      return Response.json({ access_token: randomUUID(), refresh_token: randomUUID(), expires_in: 3600 })
    assert.equal(url.origin, 'https://www.googleapis.com')
    if (url.pathname === '/drive/v3/files')
      return Response.json({ files: [{ id: 'doc', name: account + ' 문서' }] })
    assert.equal(url.pathname, '/calendar/v3/calendars/primary/events')
    if (mode === 'revoked') return new Response(null, { status: 401 })
    if (mode === 'empty') return Response.json({ items: [] })
    const start = Date.parse(url.searchParams.get('timeMin'))
    first = day(start)
    if (url.searchParams.has('pageToken')) {
      if (mode === 'failed') return new Response(null, { status: 503 })
      return Response.json({
        items: [
          {
            id: 'timed',
            summary: account + ' 회의',
            start: { dateTime: new Date(start + 3600000).toISOString() },
            end: { dateTime: new Date(start + 7200000).toISOString() }
          }
        ]
      })
    }
    const event = {
      id: 'day',
      summary: account + ' 휴가',
      start: { date: first },
      end: { date: day(start + 86400000) }
    }
    if (mode === 'slow') {
      started.resolve()
      await release.promise
      return Response.json({ items: [{ ...event, summary: '늦게 도착한 일정' }] })
    }
    if (mode === 'single')
      return Response.json({
        items: [{ ...event, summary: '연결 복구 후 휴가', end: { date: day(start + 3 * 86400000) } }]
      })
    return Response.json({ items: [event], nextPageToken: 'more' })
  })
  const banner = page.getByRole('link', { name: 'Google 다시 연결' })
  const view = page.locator('.d-global')
  await page.goto(new URL('/#google-inbox', page.url()).href)
  const connect = view.getByRole('link', { name: 'Google 계정 연결' })
  await connect.waitFor()
  assert.equal(new URL(page.url()).hash, '')
  assert.equal(await banner.count(), 0)
  assert.equal(await connect.evaluate((el) => el === document.activeElement), true)
  await link()
  await page.keyboard.press('Escape')
  await tab('보드').waitFor()
  await title('오늘').click()
  const row = (name) => view.locator('.d-card').filter({ hasText: name })
  await row('첫 계정 회의').waitFor()
  assert.equal(await row('첫 계정 휴가').locator('small').innerText(), label(first) + ' 종일')
  const time = await row('첫 계정 회의').locator('small').innerText()
  assert.ok(time.includes(label(first)))
  assert.match(time, /오전 1:00.*오전 2:00/)
  await page.setViewportSize({ width: 600, height: 400 })
  await button('내일').press('Enter')
  await row('첫 계정 회의').waitFor()
  assert.equal(await button('내일').getAttribute('aria-pressed'), 'true')
  assert.equal(await view.locator('.d-scroll').evaluate((el) => el.scrollWidth <= el.clientWidth), true)
  mode = 'slow'
  await button('이번 주').click()
  await started.promise
  mode = 'empty'
  await button('다음 주').click()
  await view.getByText('예정된 일정이 없어요.').waitFor()
  release.resolve()
  await row('첫 계정 문서').waitFor()
  assert.doesNotMatch(await view.innerText(), /늦게 도착한 일정|첫 계정 회의/)
  mode = 'failed'
  await page.getByRole('group', { name: '일정 기간' }).getByRole('button', { name: '오늘' }).click()
  await button('다시 시도').waitFor()
  assert.doesNotMatch(await view.innerText(), /첫 계정 휴가/)
  mode = 'normal'
  await button('다시 시도').press('Enter')
  await row('첫 계정 회의').waitFor()
  await page.context().setOffline(true)
  await page.locator('.d-network.offline').waitFor()
  assert.doesNotMatch(await view.innerText(), /첫 계정/)
  mode = 'single'
  await page.context().setOffline(false)
  const restored = row('연결 복구 후 휴가')
  await restored.waitFor()
  const last = new Date(Date.parse(first) + 2 * 86400000).toISOString().slice(0, 10)
  assert.equal(await restored.locator('small').innerText(), label(first) + ' – ' + label(last) + ' 종일')
  assert.doesNotMatch(await view.innerText(), /첫 계정 회의|첫 계정 휴가/)
  mode = 'revoked'
  await button('내일').click()
  await view.getByRole('link', { name: 'Google 계정 연결' }).waitFor()
  await banner.waitFor()
  await link(true)
  assert.doesNotMatch(await view.innerText(), /첫 계정/)
  mode = 'normal'
  account = '새 계정'
  await link()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await row('새 계정 회의').waitFor()
  await row('새 계정 문서').waitFor()
  await banner.waitFor({ state: 'hidden' })
  assert.doesNotMatch(await view.innerText(), /첫 계정|늦게 도착한 일정/)
  assert.equal(await button('내일').getAttribute('aria-pressed'), 'true')

  // A revoked grant can leave a reconnect link in the shell. If a different
  // Aibo login is detected next, neither the link nor a sibling read can remain.
  mode = 'revoked'
  await page.getByRole('group', { name: '일정 기간' }).getByRole('button', { name: '오늘' }).click()
  await banner.waitFor()
  await page.route('**/api/google/agenda?*', (route) =>
    route.continue({ headers: { ...route.request().headers(), 'x-aibo-device': randomUUID() } })
  )
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await view.getByText(/로그인 상태가 변경/).waitFor()
  assert.equal(await banner.count(), 0)
  assert.equal(await connect.count(), 0)
  assert.doesNotMatch(await view.innerText(), /새 계정/)
  await page.keyboard.press('Escape')
  await tab('보드').waitFor()
  await title('오늘').click()
  await view.getByText(/로그인 상태가 변경/).waitFor()
  const reloaded = page.waitForEvent('load')
  await view.getByRole('button', { name: '페이지 새로고침', exact: true }).press('Enter')
  await reloaded
  await tab('보드').waitFor()
})

test('T1.3/T3.2 · pin, move and refresh an older Drive reference, then lose access', async (t) => {
  const env = process.env
  process.env = {
    ...env,
    GOOGLE_CLIENT_ID: 'fixture',
    GOOGLE_CLIENT_SECRET: randomUUID(),
    GOOGLE_REDIRECT_URI: 'http://127.0.0.1:4310/api/google/callback'
  }
  t.after(() => {
    process.env = env
  })
  const access = randomUUID()
  const file = {
    id: 'archive_1',
    name: '검토용 문서',
    modifiedTime: '2026-10-02T00:00:00Z',
    webViewLink: 'https://docs.google.com/document/d/archive_1/edit'
  }
  let recent = true,
    status = 200,
    unexpected = false
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input)
    if (url.href === 'https://oauth2.googleapis.com/token') {
      return Response.json({ access_token: access, refresh_token: randomUUID(), expires_in: 3600 })
    }
    if (
      url.origin !== 'https://www.googleapis.com' ||
      new Headers(init.headers).get('Authorization') !== 'Bearer ' + access
    ) {
      unexpected = true
      throw Error('unexpected request')
    }
    if (url.pathname === '/calendar/v3/calendars/primary/events') return Response.json({ items: [] })
    if (url.pathname === '/drive/v3/files') return Response.json({ files: recent ? [file] : [] })
    if (url.pathname === '/drive/v3/files/' + file.id)
      return status === 200 ? Response.json(file) : new Response(null, { status })
    unexpected = true
    throw Error('unexpected path')
  })
  const { page, active, title, button, root, frame, response, note } = await desktop(t)
  const start = await page.request.get(new URL('/api/google/start', page.url()).href, {
    maxRedirects: 0
  })
  assert.equal(start.status(), 302)
  const state = new URL(start.headers().location).searchParams.get('state')
  const linked = await page.request.get(
    new URL('/api/google/callback?code=fixture&state=' + state, page.url()).href,
    { maxRedirects: 0 }
  )
  assert.equal(linked.status(), 302)
  assert.equal(linked.headers().location, '/')
  await title('오늘').click()
  await button('보드에 참조').waitFor()
  recent = false
  const [pin, changed] = await Promise.all([
    response(root + '/board', () => button('보드에 참조').click()),
    frame('board:changed')
  ])
  const card = await pin.json()
  assert.equal(changed.blockId, card.id)
  assert.deepEqual(pin.request().postDataJSON().payload, { refType: 'drive', refId: file.id })
  const node = active.locator('article[data-card-id="' + card.id + '"]')
  await node.getByText(file.name, { exact: true }).waitFor()
  await node.getByText(/26.*10.*2/).waitFor()
  const box = await node.boundingBox()
  const [move, selection] = await Promise.all([
    response(
      root + '/board/' + card.id,
      async () => {
        await page.mouse.move(box.x + 35, box.y + 45)
        await page.mouse.down()
        await page.mouse.move(box.x + 130, box.y + 78, { steps: 8 })
        await page.mouse.up()
      },
      'PUT'
    ),
    frame('canvas:selection_changed', 'framesent')
  ])
  assert.deepEqual(move.request().postDataJSON().payload, { refType: 'drive' })
  assert.deepEqual(selection.summaries, ['Google Drive 문서'])
  assert((await move.json()).x > card.x)
  const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  file.name = '다시 검토할 문서'
  file.modifiedTime = '2026-12-17T00:00:00Z'
  await refresh()
  await node.getByText(file.name, { exact: true }).waitFor()
  await node.getByText(/26.*12.*17/).waitFor()
  status = 403
  await refresh()
  await node.getByText('Google Drive 문서', { exact: true }).waitFor()
  assert.doesNotMatch(await node.innerText(), /검토|archive_1|docs\.google|26.*12.*17/)
  await node.click()
  await page.getByText("'오늘'에서 Google 계정을 다시 연결하거나 문서 권한을 확인해 주세요.").waitFor()
  assert.equal(await page.getByRole('tab').count(), 1)
  status = 401
  await refresh()
  await page.getByRole('link', { name: 'Google 다시 연결' }).waitFor()
  await note('로컬 자료', '계속 작업')
  await checkShell(page)
  assert.equal(unexpected, false)
})
