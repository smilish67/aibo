import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { expect } from 'playwright/test'
import { transcript, desktop } from './fixture.mjs'

transcript.open = true

test('A real PC handoff waits for the owner, shares one selected excerpt and only one, then respects a refusal', async (t) => {
  let planners = 0,
    readers = 0
  const body = '운영 회의는 청록 회의실에서 열려요.'
  const elsewhere = '언급하지 않은 다른 파일'
  const requests = []
  const endpoint = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const data = JSON.parse(Buffer.concat(chunks).toString())
    const text = JSON.stringify(data.messages)
    const last = data.messages.at(-1)
    const evidence = last.role === 'tool' && !!JSON.parse(last.content).observation?.evidence
    if (evidence) readers++
    requests.push({
      evidence,
      planner: !!data.tools,
      chosen: text.includes(body),
      elsewhere: text.includes(elsewhere),
      credential: text.includes('dont_forward') || text.includes('４５６')
    })
    let message
    if (data.tools) {
      planners++
      message =
        data.messages.at(-1).role === 'tool'
          ? { content: evidence ? '청록 회의실로 오시면 돼요.' : '알겠어요.' }
          : {
              content: null,
              tool_calls: [
                {
                  id: randomUUID(),
                  type: 'function',
                  function: {
                    name: 'review',
                    arguments: JSON.stringify({ source: 'selection', format: 'speech' })
                  }
                }
              ]
            }
    } else {
      message = { content: '예상하지 않은 별도 요약 호출' }
    }
    res.end(
      JSON.stringify({
        choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }]
      })
    )
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')
  process.env.AIBO_MODEL_URL = 'http://127.0.0.1:' + endpoint.address().port + '/v1/chat/completions'
  process.env.AIBO_MODEL = 'workspace-reader'
  t.after(async () => {
    delete process.env.AIBO_MODEL_URL
    delete process.env.AIBO_MODEL
    const closed = once(endpoint, 'close')
    endpoint.close()
    endpoint.closeAllConnections()
    await closed
  })
  const { page, field, api, root, ws, button } = await desktop(t)
  const panel = page.getByTestId('right-amadeus-panel')
  const input = field('아이보에게 질문')
  const path = ws + '/assistant/read-access'
  await api(root + '/board', { cardType: 'material', payload: { title: '다른 자료', text: elsewhere } })
  async function attach(name) {
    await panel.drop({
      files: {
        name,
        mimeType: 'text/plain',
        buffer: Buffer.from(body + '\npassword=dont_forward\n인증번호 １２３ ４５６')
      }
    })
    await expect(button(name + ' 참조 해제')).toBeVisible()
    await input.fill('여기에는 어느 방으로 오라고 되어 있지?')
    await input.press('Enter')
    await expect(button('이번 요청만 허용')).toBeVisible()
    await expect(panel).toContainText('workspace-reader')
  }
  await attach('우편물.txt')
  assert.equal(readers, 0)
  assert.equal(planners, 1)
  await button('이번 요청만 허용').press('Enter')
  await expect(panel).toContainText('청록 회의실로 오시면 돼요.')
  assert.equal(readers, 1)
  assert.equal((await api(path)).controls.file, 'ask')
  // Change the source in another window while the first-use sheet is open.
  await attach('폐기본.txt')
  const removed = (await api(root + '/board')).find(
    (c) => c.personal && c.payload.title === '폐기본.txt'
  )
  assert.ok(removed)
  await api(root + '/board/trash', { items: [{ id: removed.id, revision: removed.revision }] })
  await button('이번 요청만 허용').click()
  await expect(panel).toContainText('검토 중에 자료나 세션이 바뀌어')
  assert.equal(planners, 3)
  assert.equal(readers, 1)
  await attach('초대장.txt')
  await button('계속 차단').click()
  await expect.poll(() => planners).toBe(5)
  assert.equal((await api(path)).controls.file, 'deny')
  assert.equal(readers, 1)
  for (const r of requests) {
    assert.equal(r.credential, false)
    assert.equal(r.elsewhere, false)
    assert.equal(r.planner, true)
    assert.equal(r.chosen, r.evidence)
  }
  const history = await api(root + '/conversation')
  assert.ok(history.every((entry) => entry.restricted && !entry.text))
  assert.equal((await api(root + '/board')).filter((c) => c.personal).length, 2)
})

for (const inputMode of ['keyboard', 'pointer']) {
  test(
    'Issue and selected attachment · ' +
      inputMode +
      ' consent preserves the draft handoff and revocation hides the summary',
    async (t) => {
      const source = '인쇄 수량은 98장, 진달래관으로 배송.'
      const correction = '수량 70장으로 정정. 벚꽃관으로 배송.'
      const difference = '인쇄물이 스물여덟 장 줄었어.'
      const content = '# 제작 보고\n\n진달래관 98장 → 벚꽃관 70장'
      const closing = '발표 초안을 열어 뒀어.'
      const observations = []
      const steps = [
        ['inspect', { target: 'visible', fields: ['summary'] }],
        ['files', { action: 'read' }],
        ['speak', { text: difference }],
        ['create', { resource: 'document', name: '제작 보고', content }]
      ]
      const server = createServer(async (req, res) => {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const { messages, tools } = JSON.parse(Buffer.concat(chunks).toString())
        const last = messages.at(-1)
        const current = last.role === 'tool' ? JSON.parse(last.content).observation : undefined
        observations.push({
          planner: !!tools,
          source: current?.evidence?.source,
          hasFile: JSON.stringify(messages).includes(correction)
        })
        const step = steps.shift()
        const message = step
          ? {
              content: null,
              tool_calls: [
                {
                  id: randomUUID(),
                  type: 'function',
                  function: { name: step[0], arguments: JSON.stringify(step[1]) }
                }
              ]
            }
          : { content: closing }
        res.end(JSON.stringify({ choices: [{ message, finish_reason: step ? 'tool_calls' : 'stop' }] }))
      })
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      process.env.AIBO_MODEL_URL = 'http://127.0.0.1:' + server.address().port + '/v1/chat/completions'
      process.env.AIBO_MODEL = 'comparison-fixture'
      t.after(async () => {
        delete process.env.AIBO_MODEL_URL
        delete process.env.AIBO_MODEL
        const done = once(server, 'close')
        server.close()
        server.closeAllConnections()
        await done
      })
      const { page, root, ws, api, field, response, button } = await desktop(t)
      const issue = await api(root + '/issues', { title: '인쇄 발주', descriptionMd: source })
      await page.goto(
        new URL('/?workspace=' + ws.split('/').at(-1) + '&issue=' + issue.id, page.url()).href
      )
      const detail = page.locator('.pl-detail:visible')
      await expect(detail).toHaveAttribute('data-aibo-issue', issue.id)
      const panel = page.getByTestId('right-amadeus-panel')
      await panel.drop({
        files: { name: '수정 요청.txt', mimeType: 'text/plain', buffer: Buffer.from(correction) }
      })
      await expect(button('수정 요청.txt 참조 해제')).toBeVisible()
      const input = field('아이보에게 질문')
      await input.fill('인쇄소 회신이랑 원래 주문에 뭐가 다른지 짚고 회의 때 보여 줄 초안으로 써 두자.')
      const r = await response(root + '/instructions', () => input.press('Enter'))
      const sent = r.request().postDataJSON()
      assert.equal(sent.subject.id, issue.id)
      assert.equal(sent.blockIds.length, 1)
      const consent = button('이번 요청만 허용')
      await expect(consent).toBeVisible()
      await expect(page.locator('[data-aibo-working]').first()).toBeVisible()
      assert.deepEqual(
        observations.map((r) => [r.source, r.hasFile]),
        [
          [undefined, false],
          ['issue', false]
        ]
      )
      if (inputMode === 'keyboard') {
        // Walk from the actual composer. Locator.press on the consent button
        // focuses it directly, skipping the user's approach to the prompt.
        await expect(input).toBeFocused()
        for (let i = 0; i < 16 && !(await consent.evaluate((el) => el === document.activeElement)); i++)
          await page.keyboard.press('Shift+Tab')
        await expect(consent).toBeFocused()
        await expect(page.locator('[data-aibo-working]').first()).toBeVisible()
        await page.keyboard.press('Enter')
      } else await consent.click()
      const frames = (await r.text())
        .trim()
        .split('\n')
        .map((v) => JSON.parse(v))
      const result = frames.at(-1).result
      const drafts = (await api(root + '/board')).filter((c) => c.personal && c.payload.draft)
      assert.equal(drafts.length, 1)
      const [draft] = drafts
      assert.equal(draft.payload.text, content)
      assert.equal(result.links[0].id, draft.id)
      assert.equal(result.text, closing)
      assert.ok(observations.every((r) => r.planner))
      assert.equal(observations[2].source, 'file')
      assert.ok(observations[2].hasFile)
      const speech = frames.findIndex((f) => f.type === 'speak' && f.text === difference)
      assert.ok(
        speech >= 0 && speech < frames.findIndex((f) => f.type === 'show' && f.link.id === draft.id)
      )
      assert.deepEqual(await api(root + '/documents'), [])
      assert.ok(
        [issue.id, sent.blockIds[0]].every((id) => draft.payload.sources.some((s) => s.id === id))
      )
      await expect(button('초안 편집')).toBeVisible()
      await button('초안 편집').press('Enter')
      const body = field('초안 본문')
      await body.fill(content + '\n\n발주자 검토')
      await response(root + '/drafts/' + draft.id, () => body.press('Control+s'), 'PUT')
      assert.ok(
        (await api(root + '/board')).find((c) => c.id === draft.id)?.payload.text.endsWith('발주자 검토')
      )
      await page.reload()
      const log = await api(root + '/conversation')
      assert.equal(log.at(-1).text, closing)
      assert.ok(!JSON.stringify(log).includes('벚꽃관'))
      await expect(panel).toContainText(closing)
      const path = ws + '/assistant/read-access'
      await api(path, { binding: (await api(path)).binding, category: 'file', policy: 'deny' }, 'PUT')
      await page.reload()
      await field('아이보에게 질문').waitFor()
      // The owner can still reopen their saved work. Its title and summary must stay hidden.
      assert.deepEqual(await api(root + '/conversation'), [
        {
          id: sent.id,
          restricted: true,
          links: [{ kind: 'report', id: draft.id, projectId: sent.projectId, label: '보고서 열기' }]
        }
      ])
      await expect(panel).not.toContainText(closing)
    }
  )
}
