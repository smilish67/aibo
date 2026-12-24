import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { desktop } from './fixture.mjs'

const issue = { name: 'write_issues', args: { issues: [{ title: '책등 교정 확인' }] } }
const paper = { name: 'write_document', args: { title: '인쇄 일정', text: '첫 줄' } }
const inbox = { name: 'open', args: { place: 'inbox' } }

/** A turn of the model that waits until it is let go. */
function held(answer = { text: '확인을 마쳤어요.' }) {
  const gate = Promise.withResolvers()
  return {
    turn: async () => {
      await gate.promise
      return answer
    },
    release: gate.resolve
  }
}

async function scenario(t, aibo, ...waits) {
  const env = await desktop(t, undefined, { aibo })
  // What is still held is let go, so that a failing test ends too.
  t.after(() => waits.forEach((wait) => wait.release()))
  const { page, field, button, response, root } = env
  const input = field('아이보에게 질문')
  const working = page.locator('[data-aibo-working]')
  const ask = (text, pointer = false) =>
    input
      .fill(text)
      .then(() =>
        response(root + '/instructions', () =>
          pointer ? button('질문 전송').click() : input.press('Enter')
        )
      )
  async function finish(answered) {
    const result = await (await answered).json()
    await expect(page.getByRole('status', { name: '생각하고 있어요' })).toHaveCount(0)
    await expect(working).toHaveCount(0)
    return result
  }
  return { ...env, input, working, ask, finish }
}

test('600×400 · a new issue stays outlined while work goes on, and the end of it leaves the editor open', async (t) => {
  const rest = held()
  const env = await scenario(t, [{ calls: [issue] }, rest.turn], rest)
  const { page, api, root, ask, finish, working } = env
  await page.setViewportSize({ width: 600, height: 400 })
  const detail = page.locator('.pl-detail:visible')
  const answered = ask('교정 작업을 등록해 줘', true)
  await expect(working).toBeInViewport()
  const [row] = await api(root + '/issues')
  await expect(working).toHaveAttribute('data-aibo-issue', row.id)
  await expect(working).toHaveCSS('outline-style', 'solid')
  const editor = await detail.elementHandle()
  rest.release()
  const result = await finish(answered)
  assert.equal(result.links[0].id, row.id)
  assert.ok(await editor.evaluate((node) => node.isConnected && !node.hasAttribute('data-aibo-working')))
})

test('600×400 · however much was made, nothing that leads there slips under the input', async (t) => {
  const names = ['책등 교정 확인', '표지 색 맞추기', '인쇄소에 일정 묻기', '종이 견본 받기']
  const many = { name: 'write_issues', args: { issues: names.map((title) => ({ title })) } }
  const env = await scenario(t, [{ calls: [many, paper] }, { text: '이슈 네 개와 일정을 만들었어요.' }])
  const { page, api, root, ask, finish } = env
  await page.setViewportSize({ width: 600, height: 400 })
  await finish(ask('이슈 넷과 일정을 만들어 줘'))
  await expect(page.locator('.st-subtitle')).toBeVisible()
  await expect(page.locator('.st-ways').getByRole('button', { name: '돌아가기' })).toBeInViewport()
  await page.locator('[data-result]').last().click({ timeout: 3000 })
  const rows = await api(root + '/issues')
  const last = rows.find((row) => row.title === names.at(-1))
  await expect(page.locator('.pl-detail:visible')).toHaveAttribute('data-aibo-issue', last.id)
})

for (const action of ['edit', 'scroll', 'switch']) {
  test('The person keeps control after ' + action + ' and can still open what was made', async (t) => {
    const first = held({ calls: [paper] })
    const env = await scenario(t, [{ calls: [issue] }, first.turn, { text: '됐어요.' }], first)
    const { page, api, root, input, working, ask, finish } = env
    if (action === 'scroll') await page.setViewportSize({ width: 600, height: 400 })
    const answered = ask('교정 이슈와 일정을 확인해 줘')
    await expect(working).toHaveAttribute('data-aibo-issue', /.+/)
    if (action === 'edit') await input.fill('다음 질문의 초안')
    if (action === 'scroll') {
      const grid = working.locator('.pl-detail-grid')
      const scrollTop = () => page.locator('.pl-detail-grid').evaluate((el) => el.scrollTop)
      await grid.hover()
      const before = await scrollTop()
      await page.mouse.wheel(0, 300)
      await expect.poll(scrollTop).toBeGreaterThan(before)
    }
    if (action === 'switch') await page.getByTestId('nav-inbox').click()
    await expect(working).toHaveCount(0)
    first.release()
    const result = await finish(answered)
    const [doc] = await api(root + '/documents')
    assert.ok(result.links.some((link) => link.id === doc.id))
    await expect(page.locator('[data-active-document]')).toHaveCount(0)
    if (action === 'edit') await expect(input).toHaveValue('다음 질문의 초안')
    await expect(page.locator('.d-global')).toHaveAttribute(
      'data-section',
      action === 'switch' ? 'inbox' : 'issues'
    )
    // One button for each thing, and none of them under the input while the words still stand there.
    await expect(page.locator('[data-result]')).toHaveCount(result.links.length)
    await page.locator('[data-result=document]').click({ timeout: 3000 })
    await expect(page.locator('.dp-shell:visible')).toHaveAttribute('data-active-document', doc.id)
  })
}

test('A second request owns the view, even while the first is still unanswered', async (t) => {
  const first = held()
  const second = held()
  const env = await scenario(
    t,
    [{ calls: [inbox] }, first.turn, { calls: [issue] }, second.turn],
    first,
    second
  )
  const { page, working, ask, finish, root, api, input } = env
  const old = ask('먼저 받은 편지함을 보여 줘')
  await expect(working).toHaveAttribute('data-section', 'inbox')
  const sent = page.waitForRequest((r) => new URL(r.url()).pathname === root + '/instructions')
  await input.fill('지금은 교정 이슈를 등록해 줘')
  await input.press('Enter')
  await sent
  await old
  await expect(working).toHaveAttribute('data-aibo-issue', /.+/)
  const [row] = await api(root + '/issues')
  await expect(working).toHaveAttribute('data-aibo-issue', row.id)
  second.release()
  await expect(working).toHaveCount(0)
  await expect(page.locator('.pl-detail:visible')).toHaveAttribute('data-aibo-issue', row.id)
})
