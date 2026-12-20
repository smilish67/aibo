import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { desktop } from './fixture.mjs'

function conversation({ page, field, response, root }) {
  const composer = field('아이보에게 질문')
  const turns = page.locator('.d-message:not(.d-mine)')
  async function say(text, path = root + '/instructions') {
    await composer.fill(text)
    return (await response(path, () => composer.press('Enter'))).json()
  }
  return { composer, say, turns }
}
test('Ask naturally, land in the new room, send the first message, return and reopen the saved result', async (t) => {
  const env = await desktop(t)
  const { page, api, field, button, ws, tab } = env
  const { say, turns } = conversation(env)
  const reply = await say('채널하나 생성해봐')
  const room = page.locator('.bz-title')
  const [link] = reply.links
  await expect(room).toHaveAttribute('data-aibo-room', link.id)
  await expect(room).toHaveAttribute('data-aibo-guide', '')
  await expect(turns).toHaveCount(1)
  assert.doesNotMatch(await turns.innerText(), /승인|플랫폼|토큰|Slack|Teams|Discord/i)
  for (const text of ['당연히 아이보에 채널있잖아', '테스트라 아무렇게나', 'ㅇㅇ']) await say(text)
  await expect(turns).toHaveCount(4)
  assert.equal((await api(ws + '/channels')).length, 1)
  const input = field('메시지')
  await input.fill('지금 여기서 시작해요')
  await input.press('Enter')
  await expect(page.locator('.aw-message[data-delivery=sent]')).toContainText('지금 여기서 시작해요')
  await page.keyboard.press('Escape')
  await expect(tab('보드')).toHaveAttribute('aria-selected', 'true')
  await turns.first().locator('[data-result=channel]').click()
  await expect(room).toHaveAttribute('data-aibo-room', link.id)
  await expect(page.locator('.aw-message')).toContainText('지금 여기서 시작해요')
  await expect(button('승인')).toHaveCount(0)
})
test('Workspace with zero projects can converse, create a workspace room and start a managed project', async (t) => {
  const env = await desktop(t, undefined, { empty: true })
  const { page, api, ws, tab } = env
  const { say, composer } = conversation(env)
  await expect(composer).toBeEditable()
  assert.equal((await api(ws + '/projects')).length, 0)
  await say('아이보에 #출발 채널 만들어 줘', ws + '/instructions')
  await expect(page.locator('.bz-title strong')).toContainText('출발')
  assert.equal((await api(ws + '/channels'))[0].projectId, null)
  await page.keyboard.press('Escape')
  const out = await say('“작업 기록”이라는 프로젝트 만들어 줘', ws + '/instructions')
  await expect(tab('보드')).toBeVisible()
  const [p] = await api(ws + '/projects')
  assert.equal(p.name, '작업 기록')
  assert.equal(p.id, out.links[0].projectId)
  await expect(page.locator('.d-desk:visible')).toHaveAttribute('data-project', p.id)
  const messages = page.locator('.d-message:not(.d-mine)')
  await expect(messages).toHaveCount(2)
  await expect(messages.locator('[data-result=project]')).toHaveCount(1)
  await messages.locator('[data-result=channel]').click()
  await expect(page.locator('.bz-title strong')).toContainText('출발')
})
test('Delayed results offer a way back instead of replacing a new task. Links are scoped to one real object', async (t) => {
  const env = await desktop(t)
  const { page, field, button, root, api } = env
  const { say, composer, turns } = conversation(env)
  let proceed, started
  const gate = new Promise((r) => {
      proceed = r
    }),
    sending = new Promise((r) => {
      started = r
    })
  await page.route(
    '**/instructions',
    async (r) => {
      started()
      await gate
      await r.continue()
    },
    { times: 1 }
  )
  const out = say('“품질” 채널을 생성해 주세요')
  await sending
  try {
    await composer.fill('다음 부탁을 적는 중')
  } finally {
    proceed()
  }
  const result = await out
  await expect(button('결과 보기')).toBeVisible()
  await expect(page.locator('.bz-title')).toHaveCount(0)
  await expect(composer).toHaveValue('다음 부탁을 적는 중')
  await button('결과 보기').click()
  await expect(page.locator('.bz-title')).toHaveAttribute('data-aibo-room', result.links[0].id)
  await expect(composer).toHaveValue('다음 부탁을 적는 중')
  await page.keyboard.press('Escape')
  await say('“검토 메모”라는 문서를 하나 만들어 줘')
  await expect(field('문서 제목')).toHaveValue('검토 메모')
  assert.equal((await api(root + '/documents')).length, 1)
  await expect(turns).toHaveCount(2)
  await say('제목 확인 이슈를 등록해줘')
  await expect(page.locator('.aw-detail')).toBeVisible()
  assert.equal((await api(root + '/issues'))[0].title, '제목 확인')
})

test('Brief conversation, a personal comparison on the canvas, real source navigation and a spoken return to the report', async (t) => {
  const env = await desktop(t)
  const { active, note, api, root, tab } = env
  const { say, turns } = conversation(env)
  const left = await note('첫 번째 견적', '납기는 4일, 단가 100원')
  const right = await note('두 번째 견적', '납기는 2일, 단가 120원')
  const tile = (id) => active.locator('article[data-card-id="' + id + '"]')
  await tile(left.id).press('Space')
  await tile(right.id).press('Shift+Space')
  const answer = await say('선택한 자료 두 개를 표로 비교해 줘')
  assert.ok(answer.text.length < 150 && !answer.text.includes('|'))
  const [link] = answer.links
  assert.equal(link.kind, 'report')
  await expect(tile(link.id)).toBeVisible()
  await expect(turns).toHaveCount(1)
  await turns.last().locator('[data-result=report]').click()
  const report = active.locator('article[data-report="' + link.id + '"]')
  await expect(report.locator('table tbody tr')).toHaveCount(2)
  await expect(report.locator('table')).toContainText('100원')
  await expect(report.locator('table')).toContainText('120원')
  const origin = report.getByRole('contentinfo', { name: '작성 근거' }).or(report.locator('.d-evidence'))
  await expect(origin).toContainText('나만 보기')
  await origin.locator('button').filter({ hasText: '첫 번째 견적' }).click()
  await expect(tab('보드')).toHaveAttribute('aria-selected', 'true')
  await expect(tile(left.id)).toHaveAttribute('data-spotlight', /.*/)
  await say('보고서 다시 보여 줘')
  await expect(report).toBeVisible()
  await expect(active.locator('[data-report]:visible')).toHaveCount(1)
  assert.equal((await api(root + '/board')).filter((c) => c.cardType === 'artifact').length, 1)
})
test('A spoken section request jumps into the open Markdown document, not another new tab', async (t) => {
  const env = await desktop(t)
  const { say, turns } = conversation(env)
  const { active } = env
  const out = await say(
    '“비용 검토” 보고서를 만들어 줘\n# 비용 검토\n\n## 제품 원가\n\n비용입니다.\n\n## 배송 조건\n\n주말은 제외합니다.'
  )
  assert.equal(out.links[0].kind, 'report')
  await turns.last().locator('[data-result=report]').click()
  const article = active.locator('article[data-report="' + out.links[0].id + '"]')
  await expect(article.locator('h2')).toHaveCount(2)
  const result = await say('두 번째 항목 보여줘')
  assert.equal(result.links[0].heading, '배송 조건')
  await expect(article.locator('h2').last()).toBeFocused()
  await expect(article).toHaveCount(1)
})

test('First conversation restores a lost response, retries the same request ID and never displaces a newer draft', async (t) => {
  const env = await desktop(t, undefined, { empty: true })
  const { page, ws, api, button } = env
  const { composer, turns } = conversation(env)
  const target = '**/instructions'
  const ids = []
  let release, arrive
  const held = new Promise((r) => {
    release = r
  })
  const started = new Promise((r) => {
    arrive = r
  })
  await page.route(target, async (r) => {
    ids.push(r.request().postDataJSON().id)
    if (ids.length === 1) {
      // Commit the operation and drop its response on the way back.
      const response = await r.fetch()
      assert.equal(response.status(), 200)
      await r.abort()
    } else if (ids.length === 3) {
      arrive()
      await held
      await r.fulfill({ status: 409, json: { error: 'conflict' } })
    } else await r.continue()
  })
  const prompt = '채널 하나 만들어 줘'
  await composer.fill(prompt)
  await composer.press('Enter')
  await expect(button('다시 보내기')).toBeVisible()
  await expect(composer).toHaveValue(prompt)
  await button('다시 보내기').click()
  await expect(page.locator('.bz-title[data-aibo-room]')).toBeVisible()
  assert.equal(ids[0], ids[1])
  await expect(turns).toHaveCount(1)
  assert.equal((await api(ws + '/channels')).length, 1)
  await page.keyboard.press('Escape')
  await composer.fill('“새 대화” 채널 만들어줘')
  await composer.press('Enter')
  await started
  await composer.fill('다음에 할 부탁')
  release()
  await expect(button('다시 보내기')).toBeVisible()
  await expect(composer).toHaveValue('다음에 할 부탁')
  await button('다시 보내기').click()
  await expect(page.locator('.bz-title')).toContainText('새 대화')
  assert.equal(ids[2], ids[3])
  await expect(composer).toHaveValue('다음에 할 부탁')
  assert.equal((await api(ws + '/channels')).length, 2)
})

test('A lost first project reply still belongs to the workspace. Retry never creates a second project or replaces a later draft', async (t) => {
  const env = await desktop(t, undefined, { empty: true })
  const { page, ws, api, button, project } = env
  const { composer, turns } = conversation(env)
  const ids = []
  const gate = Promise.withResolvers()
  await page.route('**/workspaces/*/instructions', async (route) => {
    ids.push(route.request().postDataJSON().id)
    if (ids.length > 1) return route.continue()
    const res = await route.fetch()
    assert.equal(res.status(), 200)
    await gate.promise
    await route.abort('failed')
  })
  const prompt = '“인터뷰 기록” 프로젝트 만들어 줘'
  await composer.fill(prompt)
  await composer.press('Enter')
  try {
    await expect(page.locator('.d-desk:visible')).toHaveCount(1)
    await composer.fill('이어 쓸 글')
  } finally {
    gate.resolve()
  }
  await button('다시 보내기').click()
  await expect(turns.locator('[data-result=project]')).toHaveCount(1)
  await expect(composer).toHaveValue('이어 쓸 글')
  assert.equal(ids.length, 2)
  assert.equal(ids[0], ids[1])
  assert.equal((await api(ws + '/projects')).length, 1)
  await project('별도 원고', 'NEXT')
  await expect(composer).toHaveValue('')
  await expect(turns).toHaveCount(0)
})
