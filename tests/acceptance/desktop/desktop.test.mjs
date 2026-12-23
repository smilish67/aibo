// From the built repository root: node --import tsx --test tests/acceptance/desktop/desktop.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { desktop, checkShell, transcript } from './fixture.mjs'

transcript.open = true

// The planner is explicit and independent of every sentence in the test.
// Real HTTP/WS, authorization and persistence are used for each action.
function desk(t, decisions, synthesize = async () => null) {
  const companion = assistant({}, synthesize, async (_, turn) => {
    const steps = decisions.shift()
    assert.ok(steps, 'unexpected planner turn')
    for (const op of steps.slice(0, -1)) await turn.execute(op)
    return steps.at(-1)
  })
  t.after(() => assert.equal(decisions.length, 0))
  return desktop(t, undefined, { companion })
}

test('T3.1 · isolated project tabs, global navigation and persistent assistant', async (t) => {
  const {
    page,
    title,
    field,
    button,
    tab,
    tabs,
    active,
    project,
    note,
    freeTab,
    api,
    response,
    ws,
    root,
    id
  } = await desk(t, [[{ name: 'briefing', args: {} }]])
  const draft = '검토 중인 초안'
  await note('회의록', '공유 자료')
  await response(root + '/tabs', () => active.getByRole('button', { name: /열기/ }).click(), 'PUT')
  await field('노트 편집').fill(draft)
  await freeTab('웹 브라우저')
  await field('웹 주소').fill('미전송 주소')
  await response(root + '/tabs', () => page.keyboard.press('Control+w'), 'PUT')
  assert.equal(await tab('웹 브라우저').count(), 0)
  await response(root + '/tabs', () => button('실행 취소').click(), 'PUT')
  assert.equal(await field('웹 주소').inputValue(), '미전송 주소')
  assert.equal((await api(root + '/tabs')).tabs.at(-1).url, undefined)
  await response(root + '/tabs', () => tab('회의록').click(), 'PUT')
  const first = await api(root + '/tabs')
  assert.deepEqual(
    first.tabs.map((v) => v.kind),
    ['board', 'file', 'web']
  )
  assert.equal(first.activeTabId, first.tabs[1].id)
  await response(root + '/tabs', () => title('회의록 닫기').click(), 'PUT')
  assert.equal(await page.getByRole('dialog').count(), 0)
  assert.equal(await tab('회의록').count(), 0)
  await response(root + '/tabs', () => button('실행 취소').click(), 'PUT')
  assert.deepEqual(await api(root + '/tabs'), first)
  assert.equal(await field('노트 편집').inputValue(), draft)
  assert.equal((await api(root + '/board')).length, 1)
  const chat = field('아이보에게 질문')
  await chat.fill('남은 이슈 알려 줘')
  await chat.press('Enter')
  const history = page.getByRole('log').getByText('남은 이슈가 없어요', { exact: false })
  await history.waitFor()
  await chat.fill('기록실 초안')
  const second = await project('설계실', 'UX')
  assert.deepEqual(await tabs.allTextContents(), ['보드'])
  assert.equal(await chat.inputValue(), '')
  assert.equal(await history.count(), 0)
  await freeTab('웹 브라우저')
  await field('웹 주소').fill('연결 전')
  const other = await api(ws + '/projects/' + second + '/tabs')
  assert.deepEqual(
    other.tabs.map((v) => v.kind),
    ['board', 'web']
  )
  assert.equal(other.activeTabId, other.tabs[1].id)
  await title('기록실').click()
  assert.deepEqual(await tabs.allTextContents(), ['보드', '회의록', '웹 브라우저'])
  assert.equal(await tab('회의록').getAttribute('aria-selected'), 'true')
  assert.equal(await field('노트 편집').inputValue(), draft)
  assert.equal(await chat.inputValue(), '기록실 초안')
  await response(root + '/tabs', () => tab('웹 브라우저').click(), 'PUT')
  assert.equal(await field('웹 주소').inputValue(), '미전송 주소')
  await title('설계실').click()
  assert.deepEqual(await tabs.allTextContents(), ['보드', '웹 브라우저'])
  assert.equal(await field('웹 주소').inputValue(), '연결 전')
  await title('기록실').click()
  await response(root + '/tabs', () => tab('회의록').click(), 'PUT')
  await title('메뉴 접기').click()
  assert.equal((await page.locator('.d-rail').boundingBox()).width, 54)
  const panel = await page.locator('.d-assistant').elementHandle()
  // The search floats over the work and leaves it in place.
  await page.keyboard.press('Control+k')
  assert.equal(await page.locator('.d-finder').getAttribute('aria-label'), '통합 검색')
  assert.equal(await page.locator('.d-global').count(), 0)
  assert.equal(await active.getAttribute('data-project'), id)
  assert(await panel.evaluate((el) => el.isConnected))
  await page.keyboard.press('Escape')
  await page.locator('.d-finder').waitFor({ state: 'detached' })
  for (const name of ['받은 편지함', '이슈', '채널', '아르카디아', '캐릭터제작소']) {
    await title(name).click()
    assert.equal(await page.locator('.d-global').getAttribute('aria-label'), name)
    assert.equal(await page.locator('.d-global > .d-toolbar').count(), 0)
    assert.deepEqual(
      await page.locator('.d-global').boundingBox(),
      await page.locator('.d-stage').boundingBox()
    )
    if (name === '이슈' || name === '채널') {
      await button('모든 프로젝트').click()
      await button('현재 프로젝트').waitFor()
    }
    assert.equal(await active.count(), 0)
    assert.equal(await page.getByRole('dialog').count(), 0)
    assert(await panel.evaluate((el) => el.isConnected))
    assert(await history.isVisible())
    assert.equal(await chat.inputValue(), '기록실 초안')
    await page.keyboard.press('Escape')
    await field('노트 편집').waitFor()
    assert.equal(await active.getAttribute('data-project'), id)
    assert.equal(await field('노트 편집').inputValue(), draft)
  }
  await checkShell(page)
  await page.reload()
  await title('기록실').click()
  await field('노트 편집').waitFor()
  assert.deepEqual(await tabs.allTextContents(), ['보드', '회의록', '웹 브라우저'])
  await title('설계실').click()
  await field('웹 주소').waitFor()
  assert.deepEqual(await tabs.allTextContents(), ['보드', '웹 브라우저'])
})

test('T3.2 · BlockSuite marquee → real assistant → WebSocket focus and duration', async (t) => {
  const { page, active, note, root, frame, api, response, id, field, freeTab } = await desk(
    t,
    [
      [
        { name: 'review', args: { source: 'selection' } },
        { name: 'show', args: { index: 1 } }
      ],
      [{ name: 'find', args: { resource: 'memo', name: '저녁 회의', open: true } }]
    ],
    async (_, q) => q.references.join(' · ')
  )
  const a = await note('아침 회의', '검수 대상은 왼쪽 문서')
  const b = await note('저녁 회의', '수정 대상은 오른쪽 문서')
  const excluded = await note('보류함', '선택하지 않은 자료')
  const editor = active.locator('editor-host')
  assert.deepEqual(await editor.evaluate((el) => el.store.root.children.map((m) => m.flavour)), [
    'aibo:material',
    'aibo:material',
    'aibo:material'
  ])
  const cards = active.locator('article[data-kind=material]')
  const [left, right] = await Promise.all(
    [a, b].map((card) => active.locator('[data-card-id="' + card.id + '"]').boundingBox())
  )
  const drag = async () => {
    await page.mouse.move(left.x - 10, left.y - 10)
    await page.mouse.down()
    await page.mouse.move(right.x + right.width, right.y + right.height, { steps: 12 })
    await page.mouse.up()
  }
  const [selection] = await Promise.all([frame('canvas:selection_changed', 'framesent'), drag()])
  assert.equal(selection.projectId, id)
  assert.deepEqual(selection.blockIds.toSorted(), [a.id, b.id].sort())
  assert.deepEqual(await editor.evaluate((el) => el.selection.value.map((s) => s.type)), [
    'surface',
    'surface'
  ])
  assert.equal(await active.locator('[data-selected]').count(), 2)
  for (const card of [a, b]) await page.locator('.st-refs').getByText(card.payload.title).waitFor()
  await checkShell(page)

  // Observe the actual DOM interval on the page clock, independent of transport and Playwright latency.
  await cards.evaluateAll((nodes) =>
    nodes.forEach((el) => {
      const observer = new MutationObserver(() => {
        if (el.hasAttribute('data-spotlight')) performance.mark('spot-start')
        else {
          performance.measure('spot-duration', 'spot-start')
          observer.disconnect()
        }
      })
      observer.observe(el, { attributeFilter: ['data-spotlight'] })
    })
  )
  const ask = active.getByRole('button', { name: /아이보에게 묻기/ })
  const [spot, reply, ack] = await Promise.all([
    frame('aibo:spotlight'),
    frame('aibo:reply'),
    response(root + '/instructions', () => ask.click())
  ])
  assert.equal(spot.tabId, 'board')
  assert.equal(spot.projectId, id)
  assert.equal(spot.durationMs, 2500)
  assert.equal(spot.blockId, selection.blockIds[0])
  const lit = active.locator('[data-spotlight]')
  await lit.waitFor()
  assert.equal(await lit.getAttribute('data-card-id'), spot.blockId)
  assert(await lit.evaluate((el) => el.matches(':focus')))
  assert.equal(reply.projectId, id)
  assert.equal(reply.text, (await ack.json()).text)
  for (const card of [a, b]) {
    assert(reply.text.includes(card.payload.title))
    assert(reply.text.includes(card.payload.text))
  }
  assert(!reply.text.includes(excluded.payload.title))
  await lit.waitFor({ state: 'detached' })
  const ms = await page.evaluate(() => performance.getEntriesByName('spot-duration')[0].duration)
  t.diagnostic('Focused card highlight measured ' + Math.round(ms) + ' ms')
  assert(ms >= 2480 && ms < 2900)
  const answer = page.locator('.d-message:not(.d-mine)')
  assert.equal(await answer.count(), 1)
  assert((await answer.innerText()).includes(b.payload.text))

  // The same selected references must also bring the board back from an unrelated tab.
  await freeTab('웹 브라우저')
  const chat = field('아이보에게 질문')
  await chat.fill(b.payload.title + ' 자료를 찾아 줘')
  const [next] = await Promise.all([frame('aibo:spotlight'), chat.press('Enter')])
  assert.equal(next.blockId, b.id)
  await lit.waitFor()
  assert.equal(await lit.getAttribute('data-card-id'), b.id)
  assert(await lit.evaluate((el) => el.matches(':focus')))
  assert.equal((await api(root + '/board')).length, 3)
})

test('T3.2 · issue spotlight, live state badge and deep link', async (t) => {
  const ops = []
  const { page, active, root, ws, api, field, frame, button, id } = await desk(t, ops)
  const issue = await api(root + '/issues', { title: '교정 일정 확정' })
  ops.push([{ name: 'inspect', args: { target: issue.issueKey, fields: ['state'], open: true } }])
  const states = await api(root + '/states')
  const before = states.find((s) => s.id === issue.stateId)
  const after = states.find((s) => s.stateGroup === 'completed')
  const chat = field('아이보에게 질문')
  await chat.fill(issue.issueKey + ' 진행 상황')
  const [spot] = await Promise.all([frame('aibo:spotlight'), chat.press('Enter')])
  assert.equal(spot.projectId, id)
  assert.equal(spot.tabId, 'issues')
  assert.equal(spot.blockId, issue.id)
  assert.equal(spot.durationMs, 2500)
  const detail = page.locator('h3.aw-focus').filter({ hasText: issue.title })
  await detail.waitFor()
  await button('보드에 참조 추가').click()
  const card = active.locator('[data-kind=live_ref]').filter({ hasText: issue.issueKey })
  await card.getByText(before.name, { exact: true }).waitFor()
  await api(ws + '/issues/' + issue.id, { stateId: after.id }, 'PATCH')
  await card.getByText(after.name, { exact: true }).waitFor()
  const [ref] = await api(root + '/board')
  assert.equal(ref.payload.refType, 'issue')
  assert.equal(ref.payload.refId, issue.id)
  assert.equal(ref.payload.status, after.name)
  await card.click()
  await detail.waitFor()
  // The state catalog is fetched independently of the issue detail.
  const status = page.locator('.aw-detail').getByLabel(issue.issueKey + ' 상태', { exact: true })
  await status.getByRole('option', { name: after.name, exact: true }).waitFor({ state: 'attached' })
  assert.equal(await status.inputValue(), after.id)
})

test('T3.2 · @아이보 issue lookup replies inside the originating thread and updates a live reference', async (t) => {
  const scripted = []
  const { page, active, root, ws, api, field, frame, title, button, response, id } = await desk(
    t,
    [],
    async (_, request) => {
      const respond = scripted.shift()
      return respond(request)
    }
  )
  const issue = await api(root + '/issues', { title: '월요일 대조표' })
  scripted.push(
    () => JSON.stringify({ scope: 'issues', key: issue.issueKey }),
    (q) => {
      const [record] = JSON.parse(q.references[0]).issues
      return record.key + ' · ' + record.title
    }
  )
  const room = await api(ws + '/channels', { kind: 'public', name: '검수', projectId: id })
  const path = ws + '/channels/' + room.id + '/messages'
  await title('채널').click()
  await field('메시지').fill('@아')
  await page.getByRole('option', { name: '@아이보' }).click()
  await field('메시지').pressSequentially(issue.issueKey)
  const [spot, res] = await Promise.all([
    frame('aibo:spotlight'),
    response(path, () => button('보내기').click())
  ])
  const parent = await res.json()
  assert(parent.contentMd.includes('@아이보 ' + issue.issueKey))
  assert.equal(parent.authorType, 'user')
  const replies = await api(path + '?parentMessageId=' + parent.id)
  assert.equal(replies.length, 1)
  const [reply] = replies
  assert.equal(reply.authorType, 'aibo')
  assert.equal(reply.parentMessageId, parent.id)
  assert.equal(reply.channelId, room.id)
  assert(reply.contentMd.includes(issue.issueKey) && reply.contentMd.includes(issue.title))
  assert.equal(spot.projectId, id)
  assert.equal(spot.tabId, 'channels')
  assert.equal(spot.blockId, reply.id)
  assert.equal(spot.durationMs, 2500)
  const thread = page.locator('.aw-thread')
  await thread.locator('article.aw-focus').filter({ hasText: issue.title }).waitFor()
  await page
    .locator('.aw-conversation article')
    .filter({ hasText: parent.contentMd })
    .click({ button: 'right' })
  await button('보드에 참조 추가').click()
  const ref = active.locator('[data-kind=live_ref]').filter({ hasText: parent.contentMd })
  await ref.getByText('답글 1').waitFor()
  const [saved] = await api(root + '/board')
  assert.equal(saved.payload.refType, 'thread')
  assert.equal(saved.payload.refId, parent.id)
  await api(path, { parentMessageId: parent.id, contentMd: '대조 완료' })
  await ref.getByText('답글 2').waitFor()
  await ref.click()
  await thread.getByText('대조 완료').waitFor()
  await thread.getByText(reply.contentMd).waitFor()
})

test('T3.2 · Core rejects cross-project issue and thread references', async (t) => {
  const { api, root, ws, id } = await desktop(t)
  const issue = await api(root + '/issues', { title: '독립된 이슈' })
  const room = await api(ws + '/channels', { kind: 'public', name: '진행', projectId: id })
  const message = await api(ws + '/channels/' + room.id + '/messages', { contentMd: '확인 사항' })
  const other = await api(ws + '/projects', { name: '별도 기록실', keyPrefix: 'SEC' })
  const board = ws + '/projects/' + other.id + '/board'
  await api(board, { cardType: 'live_ref', payload: { refType: 'issue', refId: issue.id } }, 'POST', 404)
  await api(
    board,
    { cardType: 'live_ref', payload: { refType: 'thread', refId: message.id } },
    'POST',
    403
  )
  assert.deepEqual(await api(board), [])
})

test('T3.3 · file drop, authenticated upload and comparison in the same viewer', async (t) => {
  const { page, active, api, root, button, tabs, response } = await desktop(t)
  const file = { name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from('제목\n최신 본문\n끝') }
  const uploaded = await response(root + '/files', () =>
    active.locator('.d-board').drop({ files: file })
  )
  assert.match(uploaded.request().headers()['content-type'], /^multipart\/form-data;/)
  const attachment = await uploaded.json()
  assert.equal(attachment.sizeBytes, file.buffer.length)
  assert.equal(attachment.mimeType, file.mimeType)
  const card = active.getByRole('article', { name: file.name })
  await card.waitFor()
  const [saved] = await api(root + '/board')
  assert.equal(saved.payload.attachmentId, attachment.id)
  assert(!('url' in saved.payload))
  const download = await response(
    root + '/files/' + attachment.id,
    () => card.getByRole('button', { name: /열기/ }).click(),
    'GET'
  )
  assert((await download.body()).equals(file.buffer))
  const viewer = active.locator('.d-view')
  await viewer.getByText('최신 본문', { exact: false }).waitFor()
  const toggle = button('변경점 보기')
  await response(root + '/tabs', () => toggle.click(), 'PUT')
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    button('비교 원본 선택').click()
  ])
  await chooser.setFiles({ ...file, name: 'before.txt', buffer: Buffer.from('제목\n이전 본문\n끝') })
  await viewer.getByText('- 이전 본문', { exact: true }).waitFor()
  await viewer.getByText('+ 최신 본문', { exact: true }).waitFor()
  const space = await api(root + '/tabs')
  assert.deepEqual(
    space.tabs.map((tab) => tab.kind),
    ['board', 'file']
  )
  assert.equal(space.tabs[1].resourceId, saved.id)
  assert.equal(space.tabs[1].viewChanges, true)
  assert.equal(space.activeTabId, space.tabs[1].id)
  assert.deepEqual(await tabs.allTextContents(), ['보드', file.name])
  await checkShell(page)
  await response(root + '/tabs', () => toggle.click(), 'PUT')
  assert.equal((await api(root + '/tabs')).tabs[1].viewChanges, false)
  assert.equal(await viewer.locator('pre').textContent(), file.buffer.toString())
})

test('T3.3 · anchor colors, server-driven 50/50 takeover, return and owned-only bulk close', async (t) => {
  const {
    page,
    active,
    api,
    root,
    button,
    field,
    dialog,
    note,
    tab,
    tabs,
    freeTab,
    response,
    frame,
    id
  } = await desk(t, [[{ name: 'work', args: { action: 'start', title: '문서 비교' } }]])
  await note('첫 문서', '하나')
  await note('둘째 문서', '둘')
  await freeTab('웹 브라우저')
  await field('웹 주소').fill('남길 자유 탭')
  const free = (await api(root + '/tabs')).tabs[1]
  await response(root + '/tabs', () => tab('보드').click(), 'PUT')
  const chat = field('아이보에게 질문')
  await chat.fill('문서 비교 작업을 시작해 줘')
  const created = await response(root + '/instructions', () => chat.press('Enter'))
  const [anchor] = await api(root + '/anchors')
  assert.equal((await created.json()).anchorId, anchor.id)
  assert.equal(anchor.title, '문서 비교')
  await active.locator('article[data-anchor="' + anchor.id + '"] [data-action=open]').click()
  const path = root + '/anchors/' + anchor.id
  assert.match(anchor.colorAccent, /^#[a-f0-9]{6}$/i)
  const openOwned = async (name) => {
    const pick = dialog.getByRole('button', { name, exact: true })
    await response(root + '/tabs', () => pick.click(), 'PUT')
    await button('제어권 인수').waitFor()
  }
  await openOwned('첫 문서')
  await button('문서 비교').click()
  await openOwned('둘째 문서')
  await response(root + '/tabs', () => tab('보드').click(), 'PUT')
  const card = active.locator('article[data-anchor="' + anchor.id + '"]')
  // The card and its tabs share one colour, so each can be told from the other.
  assert.equal(
    await card.evaluate((el) => getComputedStyle(el).getPropertyValue('--accent')),
    anchor.colorAccent
  )
  const color =
    'rgb(' +
    anchor.colorAccent
      .slice(1)
      .match(/../g)
      .map((v) => parseInt(v, 16))
      .join(', ') +
    ')'
  const owned = (await api(root + '/tabs')).tabs.filter((v) => v.anchorId === anchor.id)
  assert.equal(owned.length, 2)
  const current = async () => (await api(root + '/anchors'))[0]
  assert.deepEqual(
    (await current()).ownedTabIds,
    owned.map((v) => v.id)
  )
  for (const file of owned) {
    assert.equal(
      await tab(file.title)
        .locator('svg')
        .first()
        .evaluate((el) => getComputedStyle(el).color),
      color
    )
    await tab(file.title).hover()
    await active.locator('article[data-highlight][data-kind=anchor]').waitFor()
  }
  await card.hover()
  await active.locator('.d-tab[data-lit]').nth(1).waitFor()
  assert.deepEqual(
    await active.locator('.d-tab[data-lit] [role=tab]').allTextContents(),
    owned.map((v) => v.title)
  )
  await response(root + '/tabs', () => tab('웹 브라우저').click(), 'PUT')

  // No local takeover click here. The UI can enter split mode only via the Core broadcast.
  const target = owned[0]
  const [takeover, waiting] = await Promise.all([
    frame('anchor:takeover'),
    api(path + '/takeover', { tabId: target.id })
  ])
  assert.equal(takeover.tabId, target.id)
  assert.equal(takeover.anchorId, anchor.id)
  assert.equal(takeover.projectId, id)
  assert.equal(waiting.status, 'waiting_approval')
  await button('제어권 반환').waitFor()
  await card.getByText('승인 대기').waitFor()
  const panels = page.getByRole('tabpanel')
  assert.equal(await panels.count(), 2)
  const [left, right] = await Promise.all(
    ['보드', target.title].map((name) => page.getByRole('tabpanel', { name }).boundingBox())
  )
  assert(left.width > 0 && Math.abs(left.width - right.width) <= 1)
  assert(Math.abs(left.x + left.width - right.x) <= 1 && left.y === right.y)
  assert.equal(await field('노트 편집').inputValue(), '하나')
  t.diagnostic('Takeover pane widths ' + left.width + ' / ' + right.width + ' px')
  await checkShell(page)
  const [returned] = await Promise.all([
    frame('anchor:updated'),
    response(path + '/return', () => button('제어권 반환').click())
  ])
  assert.equal(returned.status, 'active')
  assert.equal((await current()).status, 'active')
  await button('제어권 반환').waitFor({ state: 'hidden' })
  await card.getByText('진행 중').waitFor()
  assert.equal(await panels.count(), 1)
  assert.equal(await tab('보드').getAttribute('aria-selected'), 'true')
  await response(root + '/tabs', () => tab(target.title).click(), 'PUT')
  await response(path + '/takeover', () => button('제어권 인수').click())
  await button('제어권 반환').waitFor()
  await card.getByText('승인 대기').waitFor()
  assert.equal(await panels.count(), 2)
  await response(path + '/return', () => button('제어권 반환').click())
  await card.getByText('진행 중').waitFor()
  await response(root + '/tabs', () => tab(target.title).click(), 'PUT')
  await response(path, () => button('세션 완료').click(), 'PATCH')
  await field('노트 편집').fill('검토 중인 변경')
  await response(path + '/close-tabs', () => button('관련 탭 닫기').click())
  await tab(target.title).waitFor({ state: 'detached' })
  assert.deepEqual(await tabs.allTextContents(), ['보드', '웹 브라우저'])
  const completed = await current()
  assert.equal(completed.status, 'completed')
  assert.deepEqual(completed.ownedTabIds, [])
  const final = await api(root + '/tabs')
  assert.equal(final.tabs.length, 2)
  assert.deepEqual(final.tabs[1], free)
  await tab('웹 브라우저').click()
  assert.equal(await field('웹 주소').inputValue(), '남길 자유 탭')
  await response(root + '/tabs', () => button('실행 취소').click(), 'PUT')
  assert.equal(await field('노트 편집').inputValue(), '검토 중인 변경')
  assert.deepEqual(
    (await current()).ownedTabIds,
    owned.map((v) => v.id)
  )
  assert.deepEqual((await api(root + '/tabs')).tabs, [final.tabs[0], free, ...owned])
})
