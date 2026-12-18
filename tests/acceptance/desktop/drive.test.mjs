import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { checkShell, desktop } from './fixture.mjs'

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
  await title('받은 편지함').click()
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
  await page
    .getByText('받은 편지함에서 Google 계정을 다시 연결하거나 문서 접근 권한을 확인하세요.')
    .waitFor()
  assert.equal(await page.getByRole('tab').count(), 1)
  status = 401
  await refresh()
  await page.getByRole('link', { name: 'Google 다시 연결' }).waitFor()
  await note('로컬 자료', '계속 작업')
  await checkShell(page)
  assert.equal(unexpected, false)
})
