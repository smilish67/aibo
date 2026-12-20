import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { desktop } from './fixture.mjs'

function askFrom({ field, root, response }) {
  const chat = field('아이보에게 질문')
  return async (s, action = () => chat.press('Enter')) => {
    await chat.fill(s)
    const r = await response(root + '/instructions', action)
    return { answer: await r.json(), sent: r.request().postDataJSON() }
  }
}

test('Ask from the open issue using its visible identity, then ask again after closing it', async (t) => {
  const env = await desktop(t)
  const { page, api, root, button } = env
  const say = askFrom(env)
  const first = await say('교정 확인 이슈를 등록해줘')
  const id = first.answer.links[0].id
  const detail = page.locator('.pl-detail:visible')
  await expect(detail).toHaveAttribute('data-aibo-issue', id)
  const before = await api(root + '/issues')
  const original = await detail.elementHandle()
  const action = await say('이거 완료로 바꿔 줘')
  assert.deepEqual(action.sent.subject, { kind: 'issue', id })
  assert.equal(action.answer.links[0].id, id)
  assert.notEqual((await api(root + '/issues'))[0].stateId, before[0].stateId)
  await expect(detail).toHaveAttribute('data-aibo-issue', id)
  await expect(detail).toHaveAttribute('data-aibo-guide', '')
  assert.ok(await original.evaluate((node) => node.isConnected))
  await button('상세 닫기').click()
  await expect(detail).toHaveCount(0)
  const later = await say('이거 진행 중으로 바꿔 줘')
  assert.equal(later.sent.subject, undefined)
  assert.notEqual((await api(root + '/issues'))[0].stateId, before[0].stateId)
})

test('A single thread to an issue and back, without exposing private text', async (t) => {
  const env = await desktop(t)
  const { field, page, root, api } = env
  const say = askFrom(env)
  const room = (await say('채널하나 생성해봐')).answer.links[0]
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
  assert.doesNotMatch(JSON.stringify([check, created, rows]), /비공개 원문/)
  await page.locator('.d-message [data-result=thread]').last().click()
  await expect(thread).toHaveAttribute('data-aibo-thread', id)
})

test('Read the saved document behind the current page, create a report and follow its heading', async (t) => {
  const env = await desktop(t)
  const { api, root, page } = env
  const say = askFrom(env)
  const doc = await api(root + '/documents', { title: '검수 원칙', initialText: '연결된 문단부터 읽기' })
  await api(root + '/documents', { title: '다른 원고', initialText: '다른 원고에만 나오는 문장' })
  await say('“검수 원칙” 문서 열어 줘')
  await expect(page.locator('.dp-shell:visible')).toHaveAttribute('data-active-document', doc.id)
  const r = await say('이 문서를 보고서로 정리해 줘')
  assert.deepEqual(r.sent.subject, { kind: 'document', id: doc.id })
  assert.equal(r.answer.links[0].kind, 'report')
  await page.locator('.d-message [data-result=report]').last().click()
  const report = page.locator('article[data-aibo-report]:visible')
  await expect(report).toContainText('연결된 문단부터 읽기')
  await expect(report).not.toContainText('다른 원고에만 나오는 문장')
  const jump = await say('첫 번째 항목 보여 줘')
  assert.deepEqual(jump.sent.subject, { kind: 'report', id: r.answer.links[0].id })
  assert.equal(jump.answer.links[0].heading, '검수 원칙')
})
