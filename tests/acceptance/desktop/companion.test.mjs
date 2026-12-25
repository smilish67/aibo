import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { expect } from 'playwright/test'
import { announceCard, insertCard } from '../../../apps/core/src/desk/board.ts'
import { createAnchor } from '../../../apps/core/src/desk/tabs.ts'
import { membership } from '../../../apps/core/src/security/identity.ts'
import { transcript, desktop } from './fixture.mjs'

transcript.open = true

const said = { text: '확인했어요.' }
/** The two turns of a request that makes something. */
const setUp = (...things) => [{ calls: [{ name: 'set_up', args: { things } }] }, said]
const room = (name, more) => ({ kind: 'channel', name, public: true, ...more })
const allow = (page) => page.getByRole('button', { name: '이번 요청만 허용', exact: true }).click()

function conversation({ page, field }) {
  return {
    composer: field('아이보에게 질문'),
    turns: page.locator('.d-message:not(.d-mine)')
  }
}
async function say(env, text, path = env.root + '/instructions') {
  const { composer, turns } = conversation(env)
  const before = await turns.count()
  await composer.fill(text)
  const response = await env.response(path, () => composer.press('Enter'))
  await expect(turns).toHaveCount(before + 1)
  return { sent: response.request().postDataJSON(), answer: await response.json() }
}

test('Ask naturally, land in the new room, send the first message, return and reopen the saved result', async (t) => {
  const env = await desktop(t, undefined, { aibo: [...setUp(room('품질')), said] })
  const { page, api, field, ws, tab } = env
  const { turns } = conversation(env)
  const { answer } = await say(env, '채널하나 생성해봐')
  const title = page.locator('.bz-title')
  const [link] = answer.links
  await expect(title).toHaveAttribute('data-aibo-room', link.id)
  await say(env, '테스트라 아무렇게나')
  const [made, ...others] = await api(ws + '/channels')
  assert.equal(made.projectId, env.id)
  assert.deepEqual(others, [])
  const input = field('메시지')
  await input.fill('지금 여기서 시작해요')
  await input.press('Enter')
  await expect(page.locator('.aw-message[data-delivery=sent]')).toContainText('지금 여기서 시작해요')
  await page.keyboard.press('Escape')
  await expect(tab('보드')).toHaveAttribute('aria-selected', 'true')
  await turns.first().locator('[data-result=channel]').click()
  await expect(title).toHaveAttribute('data-aibo-room', link.id)
  await expect(page.locator('.aw-message')).toContainText('지금 여기서 시작해요')
})

test('A question that was open is there again after the window was loaded anew, and can be answered', async (t) => {
  const question = { question: '언제로 할까요?', choices: ['금요일', '월요일'] }
  const env = await desktop(t, undefined, {
    aibo: [{ calls: [{ name: 'ask', args: question }] }, { text: '금요일로 했어요.' }]
  })
  const { page, tab, button } = env
  const lines = new Set()
  const watching = (request) => new URL(request.url()).pathname.endsWith('/companion/watch')
  page.on('request', (request) => watching(request) && lines.add(request))
  for (const over of ['requestfinished', 'requestfailed'])
    page.on(over, (request) => lines.delete(request))
  const { composer, turns } = conversation(env)
  await composer.fill('회의를 옮겨 줘')
  await composer.press('Enter')
  const asked = page.locator('.st-ask')
  await expect(asked).toContainText('언제로 할까요?')
  await page.reload()
  await expect(tab('보드')).toBeVisible()
  await expect(asked).toContainText('언제로 할까요?')
  await expect(asked).toHaveCount(1)
  await button('금요일').click()
  await expect(asked).toHaveCount(0)
  await expect(turns.last()).toContainText('금요일로 했어요.')
  // Every browser has a conversation of its own here, so nothing is left to listen for.
  await expect.poll(() => lines.size).toBe(0)
})

test('Without any project Aibo can converse, make a room everywhere and start a project', async (t) => {
  const env = await desktop(t, undefined, {
    empty: true,
    aibo: [
      said,
      ...setUp(room('출발', { everywhere: true })),
      ...setUp({ kind: 'project', name: '작업 기록' })
    ]
  })
  const { page, api, ws, tab } = env
  const { composer, turns } = conversation(env)
  const path = ws + '/instructions'
  await expect(composer).toBeEditable()
  await say(env, '안녕', path)
  assert.equal((await api(ws + '/projects')).length, 0)
  await say(env, '아이보에 #출발 채널 만들어 줘', path)
  await expect(page.locator('.bz-title strong')).toContainText('출발')
  assert.equal((await api(ws + '/channels'))[0].projectId, null)
  await page.keyboard.press('Escape')
  const { answer } = await say(env, '“작업 기록”이라는 프로젝트 만들어 줘', path)
  await expect(tab('보드')).toBeVisible()
  const [made] = await api(ws + '/projects')
  assert.equal(made.name, '작업 기록')
  assert.equal(made.id, answer.links[0].projectId)
  await expect(page.locator('.d-desk:visible')).toHaveAttribute('data-project', made.id)
  await turns.locator('[data-result=channel]').click()
  await expect(page.locator('.bz-title strong')).toContainText('출발')
})

test('A lost first reply is asked for again with the same id, makes nothing twice and keeps a later draft', async (t) => {
  const env = await desktop(t, undefined, {
    empty: true,
    aibo: [...setUp({ kind: 'project', name: '인터뷰 기록' }), ...setUp(room('새 대화'))]
  })
  const { page, ws, api, button } = env
  const { composer, turns } = conversation(env)
  const ids = []
  const lost = Promise.withResolvers()
  const refused = Promise.withResolvers()
  const arrived = Promise.withResolvers()
  t.after(() => [lost, refused].forEach((gate) => gate.resolve()))
  await page.route('**/instructions', async (route) => {
    ids.push(route.request().postDataJSON().id)
    if (ids.length === 1) {
      // It is carried out and the answer is lost on the way back.
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      await lost.promise
      await route.abort('failed')
    } else if (ids.length === 3) {
      arrived.resolve()
      await refused.promise
      await route.fulfill({ status: 409, json: { error: 'conflict' } })
    } else await route.continue()
  })
  const prompt = '“인터뷰 기록” 프로젝트 만들어 줘'
  await composer.fill(prompt)
  await composer.press('Enter')
  await expect(page.locator('.d-desk:visible')).toHaveCount(1)
  await composer.fill('이어 쓸 글')
  lost.resolve()
  await button('다시 보내기').click()
  await expect(turns.locator('[data-result=project]')).toHaveCount(1)
  await expect(composer).toHaveValue('이어 쓸 글')
  assert.equal(ids[0], ids[1])
  assert.equal((await api(ws + '/projects')).length, 1)

  await composer.fill('“새 대화” 채널 만들어 줘')
  await composer.press('Enter')
  await arrived.promise
  await composer.fill('다음에 할 부탁')
  refused.resolve()
  await expect(button('다시 보내기')).toBeVisible()
  await expect(composer).toHaveValue('다음에 할 부탁')
  await button('다시 보내기').click()
  await expect(page.locator('.bz-title')).toContainText('새 대화')
  assert.equal(ids[2], ids[3])
  await expect(composer).toHaveValue('다음에 할 부탁')
  assert.equal((await api(ws + '/channels')).length, 1)
})

test('Whoever pressed send or stop writes on without looking for the input', async (t) => {
  const asked = Promise.withResolvers()
  const held = Promise.withResolvers()
  t.after(() => held.resolve())
  const answer = () => {
    asked.resolve()
    return held.promise.then(() => said)
  }
  const env = await desktop(t, undefined, { aibo: [answer] })
  const { button } = env
  const { composer } = conversation(env)
  await composer.fill('오늘 할 일을 정리해 줘')
  await button('질문 전송').click()
  await expect(composer).toBeFocused()
  await asked.promise
  await button('멈추기').press('Space')
  await expect(button('멈추기')).toHaveCount(0)
  await expect(composer).toBeFocused()
})

test('A work session an earlier version left still opens its latest result, in one tab, also after a reload', async (t) => {
  const env = await desktop(t)
  const { page, ctx, api, ws, id, root, active, response, tab } = env
  const actor = await membership(ctx.db, await api('/api/auth/me'), ws.split('/').at(-1), true, id)
  const session = await createAnchor(ctx, actor, id, { title: '출간 준비', goalPrompt: '원고 검토' })
  const report = await insertCard(ctx.db, actor, id, {
    cardType: 'artifact',
    personal: true,
    payload: {
      artifactType: 'document',
      title: '출간 검토',
      text: '# 출간 준비\n\n표지를 언제 확정하나요?',
      workSessionId: session.id
    }
  })
  await announceCard(ctx, actor, report)
  const tile = active.locator('article[data-card-id="' + session.id + '"]')
  const article = active.locator('article[data-report="' + report.id + '"]:visible')
  await tile.locator('[data-action=open]').click()
  const recent = page.getByRole('button', { name: /최근 결과 열기/ })
  await response(root + '/tabs', () => recent.press('Enter'), 'PUT')
  await expect(article).toContainText('표지를 언제 확정하나요?')
  await page.reload()
  await expect(article).toBeVisible()
  await response(root + '/tabs', () => tab('보드').click(), 'PUT')
  await tile.locator('[data-action=open]').click()
  await recent.click()
  await expect(article).toBeVisible()
  const space = await api(root + '/tabs')
  const [only, ...others] = space.tabs.filter((item) => item.resourceId === report.id)
  assert.deepEqual(others, [])
  assert.equal(only.anchorId, session.id)
  assert.equal(space.activeTabId, only.id)
})

test('Sent materials leave the composer by themselves, and a refused request keeps its own', async (t) => {
  const env = await desktop(t, undefined, { aibo: [said, said, said, said] })
  const { active, page, root, note, button, field } = env
  const { composer, turns } = conversation(env)
  const url = root + '/instructions'
  const source = await note('처음', '올해 계획')
  const chip = (name) => button(name + ' 참조 해제')
  const card = active.locator('article[data-card-id="' + source.id + '"]')
  await card.press('Space')
  const held = Promise.withResolvers()
  const sent = Promise.withResolvers()
  t.after(() => held.resolve())
  await page.route(
    '**' + url,
    async (route) => {
      sent.resolve()
      await held.promise
      await route.continue()
    },
    { times: 1 }
  )
  const first = say(env, '이 자료를 봐 줘')
  await sent.promise
  await page
    .getByTestId('right-amadeus-panel')
    .locator('.d-discussion')
    .drop({
      files: [{ name: '새 원고.txt', mimeType: 'text/plain', buffer: Buffer.from('확인할 질문은?') }]
    })
  await expect(chip('새 원고.txt')).toBeVisible()
  held.resolve()
  assert.deepEqual((await first).sent.blockIds, [source.id])
  await expect(chip('처음')).toHaveCount(0)
  await expect(chip('새 원고.txt')).toBeVisible()

  await page.route('**' + url, (route) => route.fulfill({ status: 403, json: { code: 'forbidden' } }), {
    times: 1
  })
  await composer.fill('이것도 봐 줘')
  await composer.press('Enter')
  const retry = button('다시 보내기')
  await expect(retry).toBeVisible()
  await expect(chip('새 원고.txt')).toBeVisible()
  const next = env.response(url, () => retry.click())
  await allow(page)
  const { blockIds } = (await next).request().postDataJSON()
  assert.equal(blockIds.length, 1)
  assert.notEqual(blockIds[0], source.id)
  await expect(chip('새 원고.txt')).toHaveCount(0)

  // Asking from the canvas takes its own selection along, and only once.
  await card.press('Space')
  await expect(chip('처음')).toBeVisible()
  await active.getByRole('button', { name: /아이보에게 묻기/ }).click()
  await expect(composer).toBeFocused()
  await expect(chip('처음')).toBeVisible()
  await page.keyboard.insertText('이건 어때?')
  const asked = await env.response(url, () => page.keyboard.press('Enter'))
  const { prompt, blockIds: taken } = asked.request().postDataJSON()
  assert.deepEqual([prompt, taken], ['이건 어때?', [source.id]])
  await expect(chip('처음')).toHaveCount(0)
  await expect(field('아이보에게 질문')).toHaveValue('')
  await expect(turns.filter({ hasText: said.text })).toHaveCount(3)
  assert.deepEqual((await say(env, '그다음은?')).sent.blockIds, [])
})

for (const pendingUpload of [false, true])
  test(
    'Failed send A leaves the next drop B independent · ' + (pendingUpload ? 'uploading' : 'ready'),
    async (t) => {
      const env = await desktop(t, undefined, { aibo: [said, said] })
      const { active, page, root, note, button, response, api } = env
      const { composer, turns } = conversation(env)
      const source = await note('첫 자료', '이전 문장')
      const chip = (name) => button(name + ' 참조 해제')
      const url = root + '/instructions'
      const arrived = Promise.withResolvers()
      const reject = Promise.withResolvers()
      const upload = Promise.withResolvers()
      const acceptUpload = Promise.withResolvers()
      let firstAttempt = true
      await page.route(
        (u) => u.pathname === url || u.pathname === root + '/companion-files',
        async (route) => {
          if (new URL(route.request().url()).pathname === url) {
            if (!firstAttempt) return route.continue()
            firstAttempt = false
            arrived.resolve(route.request().postDataJSON())
            await reject.promise
            return route.fulfill({ status: 403, json: { code: 'forbidden' } })
          }
          upload.resolve()
          if (pendingUpload) await acceptUpload.promise
          return route.continue()
        }
      )
      const prompt = '이 자료를 봐 줘'
      await active.locator('article[data-card-id="' + source.id + '"]').press('Space')
      await expect(chip('첫 자료')).toBeVisible()
      await composer.fill(prompt)
      await composer.press('Enter')
      const first = await arrived.promise
      assert.deepEqual(first.blockIds, [source.id])
      const retry = button('다시 보내기')
      try {
        await page
          .getByTestId('right-amadeus-panel')
          .locator('.d-discussion')
          .drop({
            files: [{ name: '두번째.txt', mimeType: 'text/plain', buffer: Buffer.from('다음 질문') }]
          })
        await upload.promise
        if (!pendingUpload) await expect(chip('두번째.txt')).toBeVisible()
        reject.resolve()
        await expect(retry).toBeVisible()
        await expect(composer).toHaveValue('')
      } finally {
        reject.resolve()
        acceptUpload.resolve()
      }
      await expect(chip('두번째.txt')).toBeVisible()
      await expect(composer).toHaveValue('')
      await expect(chip('첫 자료')).toHaveCount(0)
      await composer.press('Enter')
      await expect(retry).toBeVisible()
      // Identical wording in the new draft must stay with B when A is retried.
      await composer.fill(prompt)
      const again = await response(url, () => retry.click())
      assert.ok(
        isDeepStrictEqual(again.request().postDataJSON(), first),
        'Retry must preserve the request'
      )
      await expect(turns.filter({ hasText: said.text })).toHaveCount(1)
      await expect(composer).toHaveValue(prompt)
      await expect(chip('두번째.txt')).toBeVisible()
      const next = response(url, () => composer.press('Enter'))
      await allow(page)
      const second = (await next).request().postDataJSON()
      assert.notEqual(second.id, first.id)
      assert.equal(second.blockIds.length, 1)
      assert.notEqual(second.blockIds[0], source.id)
      const rows = await api(root + '/board')
      assert.equal(rows.find((c) => c.id === second.blockIds[0]).payload.title, '두번째.txt')
      await expect(chip('두번째.txt')).toHaveCount(0)
      await expect(turns.filter({ hasText: said.text })).toHaveCount(2)
    }
  )
