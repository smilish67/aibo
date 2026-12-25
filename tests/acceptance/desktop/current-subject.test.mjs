import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { announceCard, insertCard } from '../../../apps/core/src/desk/board.ts'
import { membership } from '../../../apps/core/src/security/identity.ts'
import { transcript, desktop } from './fixture.mjs'

transcript.open = true

const said = { text: '확인했어요.' }
/** What the model was last told, and in it what the person was looking at. */
const told = (request) => request.messages.findLast((m) => m.role === 'user').content
const looking = (request) => JSON.parse(/^Now: (.*)$/m.exec(told(request))[1]).looking_at
const write = (issue) => ({ calls: [{ name: 'write_issues', args: { issues: [issue] } }] })
const completeShown = (request) =>
  write({ key: looking(request).issue.split(' ')[0], state: 'completed' })

async function ask(env, prompt, { owner = env.root, area } = {}) {
  const chat = env.field('아이보에게 질문')
  await chat.fill(prompt)
  const path = owner + '/instructions' + (area ? '?area=' + area : '')
  const response = await env.response(path, () => chat.press('Enter'))
  const answer = await response.json()
  return { sent: response.request().postDataJSON(), answer }
}
const answered = (env, count) => expect(env.page.locator('.d-message:not(.d-mine)')).toHaveCount(count)

/** A report as an earlier version left it, open in a tab. */
async function openReport(env, title, text) {
  const { ctx, api, ws, id, root, active, page, response } = env
  const actor = await membership(ctx.db, await api('/api/auth/me'), ws.split('/').at(-1), true, id)
  const card = await insertCard(ctx.db, actor, id, {
    cardType: 'artifact',
    personal: true,
    payload: { artifactType: 'document', title, text }
  })
  await announceCard(ctx, actor, card)
  const preview = active.getByRole('article', { name: title }).getByRole('button', { name: /미리보기/ })
  await response(root + '/tabs', () => preview.press('Enter'), 'PUT')
  await expect(page.locator('article[data-aibo-report]:visible')).toHaveAttribute(
    'data-aibo-report',
    card.id
  )
  return card
}

test('Ask from the open issue using its visible identity, then ask again after closing it', async (t) => {
  const env = await desktop(t, undefined, {
    aibo: [write({ title: '교정 확인' }), said, completeShown, said, said]
  })
  const { page, api, root, button } = env
  const first = await ask(env, '교정 확인 이슈를 등록해줘')
  await answered(env, 1)
  const [made] = await api(root + '/issues')
  const detail = page.locator('.pl-detail:visible')
  await expect(detail).toHaveAttribute('data-aibo-issue', made.id)
  assert.equal(first.sent.subject, undefined)
  const original = await detail.elementHandle()
  const action = await ask(env, '이거 완료로 바꿔 줘')
  assert.deepEqual(action.sent.subject, { kind: 'issue', id: made.id })
  await answered(env, 2)
  assert.notEqual((await api(root + '/issues'))[0].stateId, made.stateId)
  await expect(detail).toHaveAttribute('data-aibo-issue', made.id)
  assert.ok(await original.evaluate((node) => node.isConnected))
  await button('상세 닫기').click()
  await expect(detail).toHaveCount(0)
  const later = await ask(env, '이거 진행 중으로 바꿔 줘')
  assert.equal(later.sent.subject, undefined)
  await answered(env, 3)
})

test('A global issue is asked about in its own project while the starting desk, draft and files stay', async (t) => {
  const env = await desktop(t, undefined, { aibo: [completeShown, said] })
  const { api, page, field, root, project, ws, button, active, dialog, response } = env
  await button('작업공간 추가').click()
  await field('작업공간 이름').fill('교열')
  const area = await (
    await response(root + '/areas', () =>
      dialog.getByRole('button', { name: '추가', exact: true }).click()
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
    .setInputFiles({ name: '편집실 원문.txt', mimeType: 'text/plain', buffer: Buffer.from('외부 초안') })
  const chip = button('편집실 원문.txt 참조 해제')
  await expect(chip).toBeVisible()
  await page.getByTestId('nav-issues').click()
  const detail = page.locator('.pl-detail:visible')
  await page.locator('.aw-open').filter({ hasText: issue.issueKey }).click()
  await expect(detail).toHaveAttribute('data-aibo-issue', issue.id)
  const original = await detail.elementHandle()
  await expect(chip).toHaveCount(0)
  await expect(chat).toHaveValue('')
  const action = await ask(env, '이거 완료로 바꿔 줘', { area: area.id })
  assert.deepEqual(action.sent.blockIds, [])
  assert.deepEqual(action.sent.subject, { kind: 'issue', id: issue.id })
  await answered(env, 1)
  assert.notEqual((await api(root + '/issues'))[0].stateId, issue.stateId)
  assert.equal((await api(otherRoot + '/issues'))[0].stateId, untouched.stateId)
  assert.ok(await original.evaluate((node) => node.isConnected))
  await chat.fill('기록실에 남은 초안')
  await button('상세 닫기').click()
  await expect(chat).toHaveValue('편집실 초안')
  await expect(chip).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(active).toHaveAttribute('data-project', other)
  await expect(chat).toHaveValue('편집실 초안')
})

test('A private channel and its thread are named to the model without their text, in the room project', async (t) => {
  let linked
  const env = await desktop(t, undefined, {
    aibo: [said, (request) => write({ title: '교정 협의', message: looking(request).message }), said]
  })
  const { api, page, field, root, project, ws, id, active, asked } = env
  const room = await api(ws + '/channels', { name: '교정 협의', kind: 'private', projectId: id })
  linked = await api(ws + '/channels/' + room.id + '/messages', {
    contentMd: '비공개 원문을 고쳐 볼까요?'
  })
  const other = await project('편집실', 'EDIT')
  const chat = field('아이보에게 질문')
  await chat.fill('원래 초안')
  await page.getByTestId('nav-channels').click()
  await page.locator('.bz-room').filter({ hasText: room.name }).click()
  await expect(page.locator('.bz-title')).toHaveAttribute('data-aibo-room', room.id)
  const first = await ask(env, '지금 보는 채널이 어디야?')
  assert.equal(first.sent.subject.kind, 'channel')
  assert.equal(first.sent.subject.id, room.id)
  await answered(env, 1)
  assert.equal(looking(asked[0]).channel, room.name)
  assert.doesNotMatch(JSON.stringify(asked), /비공개 원문/)
  const row = page.locator('.aw-message[data-delivery=sent]').first()
  await row.hover()
  await row.getByRole('button', { name: '답글', exact: true }).first().click()
  await expect(page.locator('.aw-thread')).toHaveAttribute('data-aibo-thread', linked.id)
  const second = await ask(env, '이 스레드를 이슈로 만들어 줘')
  assert.equal(second.sent.subject.kind, 'thread')
  assert.equal(second.sent.subject.id, linked.id)
  await answered(env, 2)
  const [created] = await api(root + '/issues')
  await expect(page.locator('.pl-detail')).toHaveAttribute('data-aibo-issue', created.id)
  assert.equal((await api(ws + '/projects/' + other + '/issues')).length, 0)
  await page.getByTestId('project-switch-edit').click()
  await expect(active).toHaveAttribute('data-project', other)
  await expect(chat).toHaveValue('원래 초안')
})

test('V5 · back in the room of another project, what I say goes there again', async (t) => {
  const env = await desktop(t, undefined, {
    aibo: [{ calls: [{ name: 'open', args: { thing: 'DOC-1' } }] }, said, said]
  })
  const { api, page, root, project, ws, id, button } = env
  const issue = await api(root + '/issues', { title: '교정 확인' })
  const room = await api(ws + '/channels', { name: '교정 협의', kind: 'public', projectId: id })
  await project('편집실', 'EDIT')
  await page.getByTestId('nav-channels').click()
  await page.locator('.bz-room').filter({ hasText: room.name }).click()
  const title = page.locator('.bz-title')
  await expect(title).toHaveAttribute('data-aibo-room', room.id)
  await ask(env, '교정 확인 이슈 보여 줘')
  await expect(page.locator('.pl-detail:visible')).toHaveAttribute('data-aibo-issue', issue.id)
  await answered(env, 1)
  // The talk has not been anywhere else while the issue was being read.
  await expect(button('결과 보기')).toHaveCount(0)
  await button('돌아가기').click()
  await expect(title).toBeVisible()
  // It waits for the request to the project of the room.
  const { sent } = await ask(env, '여기 뭐라고 써 있어?')
  assert.equal(sent.subject.id, room.id)
})

for (const kind of ['document', 'report'])
  test(
    'The displayed ' + kind + ' goes along with a new attachment, and neither with the next request',
    async (t) => {
      const opening = [{ calls: [{ name: 'open', args: { thing: '인쇄 규칙' } }] }, said]
      const env = await desktop(t, undefined, {
        aibo: [...(kind === 'document' ? opening : []), said, said]
      })
      const { api, root, page, button, asked } = env
      let displayed, count
      if (kind === 'document') {
        const doc = await api(root + '/documents', { title: '인쇄 규칙', initialText: '초판 200부' })
        await ask(env, '“인쇄 규칙” 문서 열어 줘')
        await expect(page.locator('.dp-shell:visible')).toHaveAttribute('data-active-document', doc.id)
        displayed = doc.id
        count = 2
      } else {
        displayed = (await openReport(env, '인쇄 검토', '# 인쇄 검토\n\n초판 200부')).id
        count = 1
      }
      await page
        .getByTestId('right-amadeus-panel')
        .locator('.d-discussion')
        .drop({
          files: [{ name: '새 견적.md', mimeType: 'text/plain', buffer: Buffer.from('350부') }]
        })
      const chip = button('새 견적.md 참조 해제')
      await expect(chip).toBeVisible()
      const comparing = ask(env, '지금 보는 것과 첨부한 파일을 비교해 줘')
      await page.getByRole('button', { name: '이번 요청만 허용', exact: true }).click()
      const { sent } = await comparing
      const file = (await api(root + '/board')).find((c) => c.payload.title === '새 견적.md')
      assert.equal(file.personal, true)
      assert.deepEqual(sent.blockIds, [displayed, file.id])
      assert.equal(sent.subject, undefined)
      await answered(env, count)
      await expect(chip).toHaveCount(0)
      const next = await ask(env, '내일 일정 알려 줘')
      assert.deepEqual(next.sent.blockIds, [])
      await answered(env, count + 1)
      assert.equal(asked.length, count === 2 ? 4 : 2)
    }
  )

test('The model is told which report the person has open', async (t) => {
  const env = await desktop(t, undefined, { aibo: [said] })
  const report = await openReport(env, '인쇄 검토', '# 인쇄 검토\n\n초판 200부')
  const { sent } = await ask(env, '이 보고서를 요약해 줘')
  assert.deepEqual(sent.subject, { kind: 'report', id: report.id })
  await answered(env, 1)
  assert.match(told(env.asked[0]), /인쇄 검토/)
})
