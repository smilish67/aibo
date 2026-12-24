// Run after building @aibo/desktop and @aibo/mobile. The first test goes the whole way with the
// real Core. In the others, what the Core says Aibo is at, has made and names is added to its real
// answers on the way to the page, so that every state can be shown.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from 'playwright/test'
import { desktop } from '../desktop/fixture.mjs'
import { pc } from '../mobile/fixture.mjs'

const pictures = process.env.AIBO_PICTURES
async function picture(page, name) {
  if (!pictures) return
  await mkdir(pictures, { recursive: true })
  await page.screenshot({ path: join(pictures, name + '.png'), animations: 'disabled' })
}

async function fetched(route) {
  const response = await route.fetch()
  return { response, json: await response.json() }
}

/**
 * Stands between the page and the Core. `change` says what a message has from now on and lets the
 * page hear of it the way it does: something happens to the message, and it is fetched anew.
 * `real` is what the Core answers the page, where the test can't fetch it in the page's place.
 */
async function answers(page, api, channel, real = fetched) {
  const extra = new Map()
  const asked = []
  /** What the next requests of the person are answered with. Nothing left means that it worked. */
  const replies = []
  const decorate = (row) => ({ ...row, ...extra.get(row.id) })
  await page.route(
    (url) => /\/messages(\/[^/]+(\/reactions)?)?$/.test(url.pathname),
    async (route) => {
      const request = route.request()
      if (request.method() === 'DELETE' && request.url().endsWith('/answer')) return route.fallback()
      const { response, json } = await real(route)
      await route.fulfill({
        response,
        json: Array.isArray(json) ? json.map(decorate) : decorate(json)
      })
    }
  )
  await page.route(
    (url) => /\/answer$|\/assistant\/(asks|read-access|undo)\//.test(url.pathname),
    async (route) => {
      const request = route.request()
      asked.push({
        method: request.method(),
        path: new URL(request.url()).pathname,
        body: request.postDataJSON()
      })
      const [status, code] = replies.shift() ?? [204]
      await route.fulfill(status === 204 ? { status } : { status, json: { code } })
    }
  )
  return {
    asked,
    replies,
    set: (id, fields) => extra.set(id, fields),
    async change(id, fields) {
      extra.set(id, fields)
      for (let i = 0; i < 2; i++) await api(channel + '/messages/' + id + '/reactions', { emoji: '👀' })
    }
  }
}

const command = 'gh issue create --title "앱이 자꾸 꺼져요" --body "하린 님이 알려 준 문제" --label bug'
const permission = {
  type: 'ask',
  id: '00000000-0000-4000-8000-000000000001',
  kind: 'permission',
  title: '명령을 실행할까요?',
  detail: command,
  code: true,
  options: [
    { id: 'yes', label: '실행' },
    { id: 'no', label: '하지 않기' }
  ]
}
const which = {
  type: 'ask',
  id: '00000000-0000-4000-8000-000000000002',
  kind: 'question',
  title: '어느 프로젝트에 만들까요?',
  detail: '비슷한 이름의 프로젝트가 두 개 있어요.',
  options: [
    { id: 'a', label: '기록실' },
    { id: 'b', label: '기록실 2' }
  ]
}
const reading = {
  type: 'read-access',
  id: '00000000-0000-4000-8000-000000000003',
  category: 'channel',
  provider: 'OpenAI',
  subject: '운영 이야기'
}

test('a call from the first word to the way back, with the real Core', async (t) => {
  let told
  const busy = Promise.withResolvers()
  t.after(() => busy.resolve())
  const { page, api, ws, id, root, field, title } = await desktop(t, undefined, {
    aibo: [
      () => ({
        calls: [
          {
            name: 'write_issues',
            args: { issues: [{ title: '사진을 고르면 앱이 닫혀요', message: told.id }] }
          }
        ]
      }),
      () => ({ text: 'DOC-1로 만들었어요.' }),
      () => busy.promise.then(() => ({ text: '너무 늦은 답' }))
    ]
  })
  const room = await api(ws + '/channels', { name: '개발', kind: 'private', projectId: id })
  const channel = ws + '/channels/' + room.id + '/messages'
  told = await api(channel, { contentMd: '사진을 고르면 앱이 바로 닫혀요.' })
  await title('채널').click()
  await page.locator('.bz-room').filter({ hasText: '개발' }).click()
  await page.locator('.aw-conversation article').filter({ hasText: '바로 닫혀요' }).press('t')
  const thread = page.locator('.aw-thread')
  const input = field('스레드 답장')

  await input.fill('@아이보 이거 이슈로 만들어 줘')
  await input.press('Enter')
  const call = thread.locator('article').filter({ hasText: '이슈로 만들어 줘' })
  const line = call.locator('.bz-answering')
  await expect(line.getByRole('status')).toHaveText('아이보 · 답 기다리는 중')
  await call
    .getByRole('group', { name: /개발.+에 보낼까요/ })
    .getByRole('button', { name: '이번 요청만 허용' })
    .click()
  const answer = thread.locator('article').filter({ hasText: '로 만들었어요.' })
  const name = answer.getByRole('button', { name: 'DOC-1', exact: true })
  await expect(name).toBeVisible()
  await expect(line).toHaveCount(0)
  await expect(call.locator('.bz-ask')).toHaveCount(0)
  await expect(answer.locator('.bz-undo')).toContainText('이슈 1개를 만들었어요')
  await picture(page, 'real-answer')
  await name.click()
  await expect(page.getByRole('complementary', { name: '이슈 상세' })).toBeVisible()
  assert.equal((await api(root + '/issues')).length, 1)

  await title('채널').click()
  await page.locator('.aw-conversation article').filter({ hasText: '바로 닫혀요' }).press('t')
  await answer.getByRole('button', { name: '실행 취소' }).click()
  await expect(answer.locator('.bz-undo')).toHaveCount(0)
  await expect.poll(async () => (await api(root + '/issues')).length).toBe(0)
  // What was made is gone, so its name leads nowhere any more.
  await expect(name).toHaveCount(0)

  await input.fill('@아이보 그럼 정리만 해 줘')
  await input.press('Enter')
  const second = thread.locator('article').filter({ hasText: '정리만 해 줘' })
  await second.getByRole('button', { name: '이번 요청만 허용' }).click()
  await expect(second.locator('.bz-answering').getByRole('status')).toHaveText('아이보 · 답하는 중')
  await second.getByRole('button', { name: '멈추기' }).click()
  await expect(second.locator('.bz-answering')).toHaveCount(0)
  busy.resolve()
  // Nothing was made, so there is nothing to say about it.
  const rows = await api(channel + '?parentMessageId=' + told.id)
  assert.equal(rows.filter((row) => row.authorType === 'aibo').length, 1)
})

test('calling Aibo in a channel: the line, the question, the way back and the names', async (t) => {
  const { page, api, ws, id, root, field, button, title } = await desktop(t)
  const room = await api(ws + '/channels', { name: '개발', projectId: id })
  const channel = ws + '/channels/' + room.id
  const issue = await api(root + '/issues', { title: '앱이 자꾸 꺼지는 문제' })
  const key = issue.issueKey ?? issue.key
  const document = await api(root + '/documents', { title: '앱 종료 원인' })
  const post = (contentMd, parentMessageId) => api(channel + '/messages', { contentMd, parentMessageId })
  const first = await post('앱이 자꾸 꺼져요. 사진을 고르면 바로 닫혀요.')
  const call = await post('이거 이슈로 만들어 줘', first.id)
  const core = await answers(page, api, channel)
  const mention = { contentMd: '@아이보 이거 이슈로 만들어 줘' }

  await title('채널').click()
  await page.locator('.bz-room').filter({ hasText: '개발' }).click()
  await page.locator('.aw-conversation article').filter({ hasText: '자꾸 꺼져요' }).press('t')
  const thread = page.locator('.aw-thread')
  const row = thread.locator('article[data-message-id="' + call.id + '"]')
  const line = row.locator('.bz-answering')
  const input = field('스레드 답장')
  await input.waitFor()

  await t.test('everybody sees that Aibo is answering, and nothing to press', async () => {
    await core.change(call.id, { ...mention, answering: {} })
    await expect(line).toHaveText('아이보 · 답하는 중')
    await expect(line.getByRole('status')).toHaveText('아이보 · 답하는 중')
    await expect(line.getByRole('button')).toHaveCount(0)
    await expect(line.locator('i')).toHaveCount(3)
    await picture(page, 'line-others')
    const moving = () =>
      line
        .locator('i')
        .first()
        .evaluate((el) => getComputedStyle(el).animationName)
    assert.equal(await moving(), 'bz-breathe')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    assert.equal(await moving(), 'none')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
  })

  await t.test('who called sees the step and can stop it, and only the state is read out', async () => {
    const height = (await line.boundingBox()).height
    await core.change(call.id, { ...mention, answering: { mine: true, step: '채널을 읽는 중' } })
    await expect(line.locator('.bz-step')).toHaveText('· 채널을 읽는 중')
    await expect(line.getByRole('status')).toHaveText('아이보 · 답하는 중')
    await expect(line.getByText('답하는 중')).toHaveClass('bz-unseen')
    const stop = line.getByRole('button', { name: '멈추기' })
    await expect(stop).toHaveAttribute('title', '멈추기')
    const box = await stop.boundingBox()
    assert(box.width >= 24 && box.height >= 24, `${box.width} × ${box.height}`)
    assert.equal((await line.boundingBox()).height, height, 'the line keeps its height')
    await picture(page, 'line-mine')
    await stop.focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await expect(stop).toHaveAttribute('aria-disabled', 'true')
    assert.deepEqual(core.asked.splice(0), [
      { method: 'DELETE', path: channel + '/messages/' + call.id + '/answer', body: null }
    ])
    await core.change(call.id, mention)
    await expect(line).toHaveCount(0)
    // The keyboard stays with the message it was at.
    await expect(row).toBeFocused()
  })

  await t.test('a long step stays one line', async () => {
    const step = '프로젝트의 문서와 지난 대화에서 앱이 꺼졌던 기록을 하나씩 찾아 읽는 중 '.repeat(3)
    await page.setViewportSize({ width: 600, height: 800 })
    await core.change(call.id, { ...mention, answering: { mine: true, step } })
    const stop = line.getByRole('button', { name: '멈추기' })
    await expect(stop).toBeVisible()
    assert((await line.boundingBox()).height <= 30)
    const inside = await stop.boundingBox()
    const around = await row.boundingBox()
    assert(inside.x + inside.width <= around.x + around.width)
    await picture(page, 'line-long-600')
    await page.setViewportSize({ width: 1620, height: 920 })
  })

  await t.test('a yes is asked below the message, without taking the keyboard', async () => {
    await input.fill('그리고')
    await core.change(call.id, { ...mention, answering: { mine: true, question: permission } })
    const panel = row.getByRole('group', { name: '명령을 실행할까요?' })
    await expect(panel.locator('pre')).toHaveText(command)
    await expect(line.getByRole('status')).toHaveText('아이보 · 답 기다리는 중')
    await expect(panel.getByRole('textbox')).toHaveCount(0)
    await expect(input).toBeFocused()
    await picture(page, 'permission')
    await page.setViewportSize({ width: 600, height: 800 })
    await panel.scrollIntoViewIfNeeded()
    assert(
      await panel.locator('pre').evaluate((el) => el.scrollWidth <= el.clientWidth),
      'the whole command shows'
    )
    await picture(page, 'permission-600')
    await page.setViewportSize({ width: 1620, height: 920 })
    const yes = panel.getByRole('button', { name: '실행', exact: true })
    await yes.focus()
    await page.keyboard.press('Escape')
    assert.equal(core.asked.length, 0, 'Escape answers nothing')
    // It closed the thread, as it does everywhere in one.
    await expect(thread).toHaveCount(0)
    await page.locator('.aw-conversation article').filter({ hasText: '자꾸 꺼져요' }).press('t')

    core.replies.push([500, 'internal'])
    await yes.click()
    await expect(panel.getByRole('alert')).toHaveText('선택을 확인하지 못했어요. 다시 선택해 주세요.')
    await expect(yes).toHaveAttribute('aria-disabled', 'false')
    await yes.click()
    await expect(yes).toHaveAttribute('aria-disabled', 'true')
    await expect(panel.getByRole('alert')).toHaveCount(0)
    await yes.click({ force: true })
    const passed = {
      method: 'POST',
      path: ws + '/assistant/asks/' + permission.id,
      body: { answer: 'yes' }
    }
    assert.deepEqual(core.asked.splice(0), [passed, passed])
    await core.change(call.id, { ...mention, answering: { mine: true } })
    await expect(panel).toHaveCount(0)
  })

  await t.test('a question can be answered in own words, and one that has ended just goes', async () => {
    await core.change(call.id, { ...mention, answering: { mine: true, question: which } })
    const panel = row.getByRole('group', { name: which.title })
    await expect(panel.locator('p')).toHaveText(which.detail)
    const own = panel.getByRole('textbox', { name: '직접 답 쓰기' })
    await expect(own).toHaveAttribute('maxlength', '500')
    await picture(page, 'question')
    await own.press('Enter')
    assert.equal(core.asked.length, 0, 'nothing was written')
    await own.fill('새 프로젝트를 만들어 줘')
    await own.press('Enter')
    assert.deepEqual(core.asked.splice(0), [
      {
        method: 'POST',
        path: ws + '/assistant/asks/' + which.id,
        body: { answer: '새 프로젝트를 만들어 줘' }
      }
    ])
    await core.change(call.id, {
      ...mention,
      answering: { mine: true, question: { ...which, id: permission.id } }
    })
    core.replies.push([404, 'unknown_request'])
    await panel.getByRole('button', { name: '기록실', exact: true }).click()
    await expect(panel).toHaveCount(0)
    await expect(row.getByRole('alert')).toHaveCount(0)
    core.asked.length = 0
  })

  await t.test('letting it read is asked with the same words as beside Aibo', async () => {
    await core.change(call.id, { ...mention, answering: { mine: true, question: reading } })
    const panel = row.getByRole('group', { name: /운영 이야기.+OpenAI에 보낼까요/ })
    await expect(panel.getByRole('button')).toHaveText(['이번 요청만 허용', '계속 허용', '이번만 거절'])
    await picture(page, 'read-access')
    for (const [name, decision] of [
      ['이번 요청만 허용', 'once'],
      ['계속 허용', 'allow'],
      ['이번만 거절', 'skip']
    ]) {
      // Each time the message comes anew, the buttons can be pressed again.
      await core.change(call.id, { ...mention, answering: { mine: true, question: reading } })
      const choice = panel.getByRole('button', { name })
      await expect(choice).toHaveAttribute('aria-disabled', 'false')
      await choice.press('Enter')
      await expect.poll(() => core.asked.length).toBe(1)
      assert.deepEqual(core.asked.splice(0), [
        { method: 'POST', path: ws + '/assistant/read-access/' + reading.id, body: { decision } }
      ])
    }
    await core.change(call.id, mention)
  })

  await t.test('the first message of a thread and the pinned list show it too', async () => {
    await core.change(first.id, { answering: {} })
    await expect(thread.locator('.bz-root .bz-answering')).toHaveText('아이보 · 답하는 중')
    await api(channel + '/messages/' + first.id, { isPinned: true }, 'PATCH')
    await button('스레드 닫기').click()
    await button('고정 메시지').click()
    await expect(page.locator('.aw-conversation .bz-answering')).toHaveText('아이보 · 답하는 중')
    await button('목록 닫기').click()
    await core.change(first.id, {})
    await expect(page.locator('.bz-answering')).toHaveCount(0)
    await page.locator('.aw-conversation article').filter({ hasText: '자꾸 꺼져요' }).press('t')
  })

  const reply = await post('만들었어요', first.id)
  const names = [
    { text: key, kind: 'issue', id: issue.id, projectId: id },
    { text: '앱 종료 원인', kind: 'document', id: document.id, projectId: id }
  ]
  const answer = {
    authorId: 'aibo',
    authorType: 'aibo',
    contentMd: [
      `**${key}**로 만들었어요. 원인은 앱 종료 원인 문서에 적었어요.`,
      `- ${key}: 사진을 고르면 앱이 닫혀요`,
      `> ${key}0, X${key} 는 다른 것이고 \`${key}\` 는 코드예요`
    ].join('\n'),
    names
  }
  const answered = thread.locator('article[data-message-id="' + reply.id + '"]')
  const back = answered.locator('.bz-undo')
  const undo = back.getByRole('button', { name: '실행 취소' })

  await t.test('what it names leads there, only as a whole word and not in code', async () => {
    await core.change(reply.id, { ...answer, undo: { id: 'one', text: '이슈 1개를 만들었어요' } })
    await expect(answered.locator('.bz-markdown button')).toHaveText([key, '앱 종료 원인', key])
    await expect(answered.locator('strong button')).toHaveText(key)
    await expect(back).toContainText('이슈 1개를 만들었어요')
    await picture(page, 'answer')
    await page.setViewportSize({ width: 600, height: 800 })
    await answered.scrollIntoViewIfNeeded()
    await picture(page, 'answer-600')
    await page.setViewportSize({ width: 1620, height: 920 })
  })

  await t.test('what it changed is taken back once, by keyboard too', async () => {
    await undo.focus()
    await page.keyboard.press('Enter')
    await expect(back).toHaveCount(0)
    await expect(answered).toBeFocused()
    assert.deepEqual(core.asked.splice(0), [
      { method: 'POST', path: ws + '/assistant/undo/one', body: null }
    ])
    for (const [undoId, status, code, said] of [
      ['two', 410, 'undo_unavailable', '이제는 되돌릴 수 없어요.'],
      ['three', 409, 'undo_incomplete', '그 뒤에 또 바뀐 것은 그대로 뒀어요.']
    ]) {
      await core.change(reply.id, { ...answer, undo: { id: undoId, text: '이슈 1개를 만들었어요' } })
      core.replies.push([status, code])
      await undo.click()
      await expect(back).toHaveCount(0)
      await expect(page.locator('.bz-toast')).toContainText(said)
    }
    // Anything else leaves the button, so that it can be tried again.
    await core.change(reply.id, { ...answer, undo: { id: 'four', text: '이슈 1개를 만들었어요' } })
    core.replies.push([500, 'internal'])
    await undo.click()
    await expect(page.locator('.aw-alert')).toBeVisible()
    await expect(undo).toHaveAttribute('aria-disabled', 'false')
    core.replies.push([409, 'merge_held'])
    await undo.click()
    await expect(page.locator('.bz-toast')).toContainText('지금은 되돌릴 수 없어요.')
    await expect(undo).toHaveAttribute('aria-disabled', 'false')
  })

  await t.test('a name opens the thing itself', async () => {
    await answered.getByRole('button', { name: key }).first().click()
    await expect(page.getByText('앱이 자꾸 꺼지는 문제').first()).toBeVisible()
    await picture(page, 'opened-issue')
    await title('채널').click()
    await page.locator('.aw-conversation article').filter({ hasText: '자꾸 꺼져요' }).press('t')
    await answered.getByRole('button', { name: '앱 종료 원인' }).click()
    await expect(thread).toBeHidden()
    await expect(page.getByText('앱 종료 원인').filter({ visible: true }).first()).toBeVisible()
    await picture(page, 'opened-document')
  })
})

test('calling Aibo in a channel on the phone', { timeout: 170000 }, async (t) => {
  const it = await pc(t)
  const { owner, base, project } = it
  const here = project.split('/').at(-1)
  const room = await owner.api(base + '/channels', 'POST', { name: '개발', projectId: here })
  const channel = base + '/channels/' + room.id
  const call = await owner.api(channel + '/messages', 'POST', { contentMd: '이거 이슈로 만들어 줘' })
  const answer = await owner.api(channel + '/messages', 'POST', { contentMd: '만들었어요' })
  const { page, button } = await it.phone()
  await page.goto(await it.key())
  // The name the phone calls the PC by means nothing outside its browser.
  const real = async (route) => {
    const { pathname, search } = new URL(route.request().url())
    return { json: await owner.api(pathname + search) }
  }
  const core = await answers(page, (path, data) => owner.api(path, 'POST', data), channel, real)
  const names = [{ text: 'DOC-11', kind: 'issue', id: here, projectId: here }]
  core.set(call.id, {
    contentMd: '@아이보 이거 이슈로 만들어 줘',
    answering: { mine: true, step: '앱이 꺼졌던 기록을 하나씩 찾아 읽는 중이에요' }
  })
  core.set(answer.id, {
    authorId: 'aibo',
    authorType: 'aibo',
    contentMd: 'DOC-11로 만들었어요.',
    names,
    undo: { id: 'one', text: '이슈 1개를 만들었어요' }
  })
  await button(/메뉴 열기/).tap()
  await button('채널').tap()
  await page.getByRole('button', { name: '대화 목록 열기' }).tap()
  await page.locator('.bz-room').filter({ hasText: '개발' }).tap()
  const line = page.locator('.bz-answering')
  const touchable = async (locator) => {
    const box = await locator.boundingBox()
    assert(Math.round(box.width) >= 44 && Math.round(box.height) >= 44, `${box.width} × ${box.height}`)
  }
  await touchable(line.getByRole('button', { name: '멈추기' }))
  await touchable(page.locator('.bz-undo button'))
  const name = await page.locator('.bz-markdown button').boundingBox()
  assert(name.height >= 40, String(name.height))
  await picture(page, 'phone-line-and-answer')
  for (const [question, label] of [
    [permission, 'phone-permission'],
    [which, 'phone-question'],
    [reading, 'phone-read-access']
  ]) {
    await core.change(call.id, {
      contentMd: '@아이보 이거 이슈로 만들어 줘',
      answering: { mine: true, question }
    })
    const panel = page.locator('.bz-ask')
    await expect(panel).toContainText(question.subject ?? question.title)
    for (const choice of await panel.locator('button, input').all()) await touchable(choice)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await picture(page, label)
  }
})
