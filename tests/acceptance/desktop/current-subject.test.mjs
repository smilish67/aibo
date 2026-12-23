import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { transcript, desktop } from './fixture.mjs'

transcript.open = true

/** @typedef {import('../../../apps/core/src/assistant/toolkit.ts').Call} Call */

/** @param {Call[]} steps @param {string[]} outputs */
async function scenario(t, steps, outputs = []) {
  const scopes = new Set()
  const references = []
  const histories = []
  const count = steps.length
  /** @type {import('../../../apps/core/src/assistant/brain-tools.ts').Planner} */
  const planner = async (_, turn) => {
    scopes.add(turn.scope)
    histories.push(structuredClone(turn.history))
    return steps.shift()
  }
  const synthesis = async (_, request) => {
    references.push(request.references)
    return outputs.shift() ?? null
  }
  const expected = outputs.length
  const env = await desktop(t, undefined, { companion: assistant({}, synthesis, planner) })
  t.after(() => {
    assert.equal(histories.length, count)
    assert.equal(scopes.size, 1)
    assert.ok(!scopes.has(undefined))
    assert.ok(!/비공개 원문|350부|외부 초안/.test(JSON.stringify(histories)))
    assert.equal(references.length, expected)
  })
  return { ...env, references }
}

/** @type {Call} */
const complete = { name: 'update', args: { target: 'visible', state: 'completed' } }
/** @type {Call} */
const digest = { name: 'review', args: { source: 'visible', format: 'speech' } }
/** @type {Call} */
const promote = { name: 'promote', args: {} }
/** @type {Call} */
const summarize = { name: 'review', args: { source: 'visible', format: 'report', layout: 'sections' } }

function askFrom({ field, root, response }) {
  const chat = field('아이보에게 질문')
  return async (s, action = () => chat.press('Enter')) => {
    await chat.fill(s)
    const r = await response(root + '/instructions', action)
    return { answer: await r.json(), sent: r.request().postDataJSON() }
  }
}

test('Ask from the open issue using its visible identity, then ask again after closing it', async (t) => {
  const env = await scenario(t, [
    { name: 'create', args: { resource: 'issue', name: '교정 확인' } },
    complete,
    { name: 'update', args: { target: 'recent', state: 'started' } }
  ])
  const { page, api, root, button } = env
  const say = askFrom(env)
  const first = await say('교정 확인 이슈를 등록해줘')
  const id = first.answer.links[0].id
  const detail = page.locator('.pl-detail:visible')
  await expect(detail).toHaveAttribute('data-aibo-issue', id)
  const before = await api(root + '/issues')
  assert.equal(before.length, 1)
  assert.equal(before[0].title, '교정 확인')
  const states = await api(root + '/states')
  const stateId = (group) => states.find((state) => state.stateGroup === group).id
  const original = await detail.elementHandle()
  const action = await say('이거 완료로 바꿔 줘')
  assert.deepEqual(action.sent.subject, { kind: 'issue', id })
  assert.equal(action.answer.links[0].id, id)
  const [done] = await api(root + '/issues')
  assert.notEqual(done.stateId, before[0].stateId)
  assert.equal(done.stateId, stateId('completed'))
  await expect(detail).toHaveAttribute('data-aibo-issue', id)
  await expect(detail).toHaveAttribute('data-aibo-guide', '')
  assert.ok(await original.evaluate((node) => node.isConnected))
  await button('상세 닫기').click()
  await expect(detail).toHaveCount(0)
  const later = await say('이거 진행 중으로 바꿔 줘')
  assert.equal(later.sent.subject, undefined)
  assert.equal(later.answer.links[0].id, id)
  const [started] = await api(root + '/issues')
  assert.equal(started.stateId, stateId('started'))
  assert.notEqual(started.stateId, before[0].stateId)
})

test('A single thread to an issue and back, without exposing private text', async (t) => {
  const env = await scenario(t, [
    { name: 'create', args: { resource: 'channel', access: 'private' } },
    digest,
    promote
  ])
  const { field, page, root, api } = env
  const say = askFrom(env)
  const room = (await say('채널하나 생성해봐')).answer.links[0]
  assert.equal((await api(env.ws + '/channels')).find((c) => c.id === room.id).kind, 'private')
  await expect(page.locator('.bz-title')).toHaveAttribute('data-aibo-room', room.id)
  const input = field('메시지')
  await input.fill('비공개 원문을 따로 옮기지 않고 연결할 수 있나요?')
  await input.press('Enter')
  const msg = page.locator('.aw-message[data-delivery=sent]').first()
  await expect(msg).toBeVisible()
  const check = await say('이 채널에서 질문이 몇 개야?')
  assert.equal(check.sent.subject.kind, 'channel')
  assert.equal(check.sent.subject.id, room.id)
  assert.match(check.answer.text, /질문 1개/)
  await msg.hover()
  await msg.getByRole('button', { name: '답글', exact: true }).first().click()
  const thread = page.locator('.aw-thread[data-aibo-thread]')
  await expect(thread).toBeVisible()
  const id = await thread.getAttribute('data-aibo-thread')
  const created = await say('이 스레드를 이슈로 만들어 줘')
  assert.equal(created.sent.subject.kind, 'thread')
  assert.equal(created.sent.subject.id, id)
  assert.equal(created.answer.links[0].kind, 'issue')
  await expect(page.locator('.pl-detail')).toHaveAttribute('data-aibo-issue', created.answer.links[0].id)
  const rows = await api(root + '/issues')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, created.answer.links[0].id)
  assert.equal(created.answer.links[1].id, id)
  assert.ok(!JSON.stringify([check, created, rows]).includes('비공개 원문'))
  await page.locator('.d-message [data-result=thread]').last().click()
  await expect(thread).toHaveAttribute('data-aibo-thread', id)
})

test('Read the saved document behind the current page, create a report and follow its heading', async (t) => {
  const markdown = '# 문서 검토\n\n## 검수 원칙\n\n연결된 문단부터 읽기'
  const env = await scenario(
    t,
    [
      { name: 'find', args: { resource: 'document', name: '검수 원칙', open: true } },
      summarize,
      { name: 'reopen', args: { target: 'visible', section: 1 } }
    ],
    [markdown]
  )
  const { api, root, page } = env
  const say = askFrom(env)
  const doc = await api(root + '/documents', { title: '검수 원칙', initialText: '연결된 문단부터 읽기' })
  await api(root + '/documents', { title: '다른 원고', initialText: '다른 원고에만 나오는 문장' })
  await say('“검수 원칙” 문서 열어 줘')
  await expect(page.locator('.dp-shell:visible')).toHaveAttribute('data-active-document', doc.id)
  const r = await say('이 문서를 보고서로 정리해 줘')
  assert.deepEqual(r.sent.subject, { kind: 'document', id: doc.id })
  assert.equal(r.answer.links[0].kind, 'report')
  assert.equal(env.references[0].length, 1)
  assert.ok(env.references[0][0].includes('연결된 문단부터 읽기'))
  assert.ok(!env.references[0][0].includes('다른 원고에만 나오는 문장'))
  const saved = (await api(root + '/board')).find((c) => c.id === r.answer.links[0].id)
  assert.equal(saved.personal, true)
  assert.equal(saved.payload.text, markdown)
  assert.deepEqual(
    saved.payload.sources.map((s) => s.id),
    [doc.id]
  )
  await page.locator('.d-message [data-result=report]').last().click()
  const report = page.locator('article[data-aibo-report]:visible')
  await expect(report).toContainText('연결된 문단부터 읽기')
  await expect(report).not.toContainText('다른 원고에만 나오는 문장')
  const jump = await say('첫 번째 항목 보여 줘')
  assert.deepEqual(jump.sent.subject, { kind: 'report', id: r.answer.links[0].id })
  assert.equal(jump.answer.links[0].heading, '검수 원칙')
  assert.equal(jump.answer.links[0].id, r.answer.links[0].id)
  await expect(report.getByRole('heading', { name: '검수 원칙' })).toBeFocused()
})

async function askVisible(env, prompt, expectedRoot, area) {
  const { field } = env
  const chat = field('아이보에게 질문')
  await chat.fill(prompt)
  const path = expectedRoot + '/instructions' + (area ? '?area=' + area : '')
  const response = await env.response(path, () => chat.press('Enter'))
  assert.equal(response.status(), 200, new URL(response.url()).pathname)
  assert.equal(new URL(response.url()).pathname, expectedRoot + '/instructions')
  return {
    answer: await response.json(),
    sent: response.request().postDataJSON(),
    area: new URL(response.url()).searchParams.get('area')
  }
}

test('Global issue follows its owning project while the starting desk, draft and editor stay in place', async (t) => {
  const env = await scenario(t, [complete])
  const { api, page, field, root, project, ws, button, active } = env
  await button('작업공간 추가').click()
  await field('작업공간 이름').fill('교열')
  const area = await (
    await env.response(root + '/areas', () =>
      env.dialog.getByRole('button', { name: '추가', exact: true }).click()
    )
  ).json()
  await expect(active).toHaveAttribute('data-area', area.id)
  const issue = await api(root + '/issues', { title: '첫 교정지 확인' })
  const other = await project('편집실', 'EDIT')
  const otherRoot = ws + '/projects/' + other
  const untouched = await api(otherRoot + '/issues', { title: issue.title })
  const chat = field('아이보에게 질문')
  await chat.fill('편집실 초안')
  await page
    .getByTestId('right-amadeus-panel')
    .locator('input[type=file]')
    .setInputFiles({
      name: '편집실 원문.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('외부 초안')
    })
  const chip = button('편집실 원문.txt 참조 해제')
  await expect(chip).toBeVisible()
  await page.getByTestId('nav-issues').click()
  const detail = page.locator('.pl-detail:visible')
  await page.locator('.aw-open').filter({ hasText: issue.issueKey }).click()
  await expect(detail).toHaveAttribute('data-aibo-issue', issue.id)
  const original = await detail.elementHandle()
  await expect(chip).toHaveCount(0)
  await expect(chat).toHaveValue('')
  const action = await askVisible(env, '이거 완료로 바꿔 줘', root, area.id)
  assert.equal(action.area, area.id)
  assert.deepEqual(action.sent.blockIds, [])
  assert.deepEqual(action.sent.subject, { kind: 'issue', id: issue.id })
  assert.equal(action.answer.links[0].id, issue.id)
  assert.notEqual((await api(root + '/issues'))[0].stateId, issue.stateId)
  assert.equal((await api(otherRoot + '/issues'))[0].stateId, untouched.stateId)
  await expect(detail).toHaveAttribute('data-aibo-guide', '')
  assert.ok(await original.evaluate((node) => node.isConnected))
  await chat.fill('기록실에 남은 초안')
  await button('상세 닫기').click()
  await expect(chat).toHaveValue('편집실 초안')
  await expect(chip).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(active).toHaveAttribute('data-project', other)
  await expect(chat).toHaveValue('편집실 초안')
})

test('Global channel and thread follow the room project, then return to the original draft', async (t) => {
  const env = await scenario(t, [digest, promote])
  const { api, page, field, root, project, ws, id, active } = env
  const room = await api(ws + '/channels', { name: '교정 협의', projectId: id })
  const msg = await api(ws + '/channels/' + room.id + '/messages', {
    contentMd: '이 부분을 고쳐 볼까요?'
  })
  const other = await project('편집실', 'EDIT')
  const chat = field('아이보에게 질문')
  await chat.fill('원래 초안')
  await page.getByTestId('nav-channels').click()
  await page.locator('.bz-room').filter({ hasText: room.name }).click()
  await expect(page.locator('.bz-title')).toHaveAttribute('data-aibo-room', room.id)
  const result = await askVisible(env, '이 채널에서 질문이 몇 개야?', root)
  assert.equal(result.sent.subject.id, room.id)
  assert.match(result.answer.text, /질문 1개/)
  const row = page.locator('.aw-message[data-delivery=sent]').first()
  await row.hover()
  await row.getByRole('button', { name: '답글', exact: true }).first().click()
  await expect(page.locator('.aw-thread')).toHaveAttribute('data-aibo-thread', msg.id)
  const linked = await askVisible(env, '이 스레드를 이슈로 만들어 줘', root)
  assert.equal(linked.sent.subject.id, msg.id)
  const [created] = await api(root + '/issues')
  assert.equal(linked.answer.links[0].id, created.id)
  assert.equal(linked.answer.links[1].id, msg.id)
  assert.equal((await api(ws + '/projects/' + other + '/issues')).length, 0)
  await expect(page.locator('.pl-detail')).toHaveAttribute('data-aibo-issue', created.id)
  await page.getByTestId('project-switch-edit').click()
  await expect(active).toHaveAttribute('data-project', other)
  await expect(chat).toHaveValue('원래 초안')
})

for (const kind of ['document', 'report']) {
  test(
    'Combine the displayed ' +
      kind +
      ' and new attachment in one comparison without carrying either to the next turn',
    async (t) => {
      const env = await scenario(
        t,
        [
          { name: 'find', args: { resource: 'document', name: '인쇄 규칙', open: true } },
          ...(kind === 'report' ? [summarize] : []),
          { name: 'review', args: { source: 'selection', format: 'report', layout: 'table' } },
          { name: 'calendar', args: { range: 'tomorrow' } }
        ],
        kind === 'report' ? ['# 인쇄 검토\n\n## 인쇄 규칙\n\n납품 기준은 초판 200부입니다.'] : []
      )
      const { api, root, page, button } = env
      const say = askFrom(env)
      const doc = await api(root + '/documents', {
        title: '인쇄 규칙',
        initialText: '납품 기준은 초판 200부입니다.'
      })
      await say('“인쇄 규칙” 문서 열어 줘')
      await expect(page.locator('.dp-shell:visible')).toHaveAttribute('data-active-document', doc.id)
      let displayed = doc.id
      if (kind === 'report') {
        const r = await say('이 문서를 보고서로 정리해 줘')
        assert.ok(env.references[0][0].includes('초판 200부'))
        displayed = r.answer.links[0].id
        await page.locator('.d-message [data-result=report]').last().click()
        await expect(page.locator('article[data-aibo-report]:visible')).toHaveAttribute(
          'data-aibo-report',
          displayed
        )
      }
      await page
        .getByTestId('right-amadeus-panel')
        .locator('.d-discussion')
        .drop({
          files: [
            {
              name: '새 견적.md',
              mimeType: 'text/plain',
              buffer: Buffer.from('증쇄 요청은 350부입니다.')
            }
          ]
        })
      const chip = button('새 견적.md 참조 해제')
      await expect(chip).toBeVisible()
      const prompt =
        kind === 'report'
          ? '이 보고서와 첨부한 파일을 표로 비교해 줘'
          : '이 문서와 새 견적을 표로 비교해 줘'
      const { sent, answer } = await say(prompt)
      const rows = await api(root + '/board')
      const file = rows.find((c) => c.payload.title === '새 견적.md')
      assert.equal(file.personal, true)
      assert.deepEqual(sent.blockIds, [displayed, file.id])
      assert.equal(sent.subject, undefined)
      assert.equal(answer.links[0].kind, 'report')
      const result = rows.find((c) => c.id === answer.links[0].id)
      assert.equal(result.personal, true)
      assert.deepEqual(
        result.payload.sources.map((s) => s.id),
        sent.blockIds
      )
      assert.match(result.payload.text, /200부/)
      assert.match(result.payload.text, /350부/)
      await expect(chip).toHaveCount(0)
      const next = await say('내일 일정 알려 줘')
      assert.deepEqual(next.sent.blockIds, [])
      assert.match(next.answer.text, /Google/)
      await page.locator('.d-message [data-result=report]').last().click()
      const table = page.locator('article[data-report="' + result.id + '"] table')
      await expect(table).toContainText('200부')
      await expect(table).toContainText('350부')
    }
  )
}
