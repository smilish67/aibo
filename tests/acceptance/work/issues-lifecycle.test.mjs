import test from 'node:test'
import assert from 'node:assert/strict'
import { expect } from 'playwright/test'
import { colleague, desktop } from '../desktop/fixture.mjs'

async function setup(t) {
  const host = await desktop(t)
  await colleague(host)
  const { page, root, ws, api } = host
  const panel = page.locator('.plane')
  const button = (name) => panel.getByRole('button', { name, exact: true })
  const detail = panel.locator('.pl-detail')
  const field = (name) => panel.getByLabel(name, { exact: true })
  const open = () => page.getByTestId('nav-issues').click()
  async function single() {
    const row = await api(root + '/issues', { title: '한 건 검토' })
    await open()
    await panel.locator('.aw-open').click()
    await expect(detail.getByRole('heading')).toHaveText(row.title)
    return ws + '/issues/' + row.id
  }
  return { ...host, panel, button, detail, field, open, single }
}

test('아이보 issues · empty workspace, Korean project name and title only, keyboard and pointer scopes', async (t) => {
  const { page, api, open, panel, button, field, response, detail } = await setup(t)
  const empty = await api('/api/workspaces', { name: '첫 작업', slug: 'first-work' })
  const projects = '/api/workspaces/' + empty.id + '/projects'
  await page.goto(new URL('/?workspace=' + empty.id, page.url()).href)
  await page.locator('.d-network.online').waitFor()
  await open()
  await expect(panel).toContainText('프로젝트가 없어요.')
  await page.keyboard.press('c')
  await expect(field('프로젝트 이름')).toBeFocused()
  await page.keyboard.press('Escape')
  await button('새 프로젝트').click()
  await field('프로젝트 이름').fill('첫 번째 작업')
  await expect(button('프로젝트 생성')).toBeEnabled()
  const project = await (await response(projects, () => page.keyboard.press('Enter'))).json()
  await expect(button('프로젝트 선택')).toContainText(project.name)
  await page.keyboard.press('c')
  await expect(field('제목')).toBeFocused()
  await page.keyboard.insertText('첫 검토')
  const path = projects + '/' + project.id + '/issues'
  const row = await (await response(path, () => page.keyboard.press('Enter'))).json()
  await expect(detail.getByRole('heading')).toHaveText(row.title)
  await page.keyboard.press('Escape')
  await expect(panel.locator('.aw-open')).toHaveCount(1)
  await expect(panel.locator('.aw-open')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(detail.getByRole('heading')).toHaveText(row.title)
  await page.keyboard.press('Escape')
  const other = await api(projects, { name: '두 번째 작업' })
  await button('프로젝트 선택').click()
  await panel.locator(':popover-open').getByRole('button', { name: '모든 프로젝트' }).click()
  await button('새 이슈').click()
  await field('프로젝트').selectOption(other.id)
  await field('제목').fill('두 번째 검토')
  await button('이슈 생성').click()
  await expect(detail.getByRole('heading')).toHaveText('두 번째 검토')
  await button('상세 닫기').click()
  await button('프로젝트 선택').click()
  await button(project.keyPrefix + ' · ' + project.name).click()
  await expect(panel.locator('.aw-open')).toHaveCount(1)
  await expect(panel.locator('.aw-open')).toContainText(row.issueKey)
  assert.equal((await api(path)).length, 1)
  assert.equal((await api(projects + '/' + other.id + '/issues')).length, 1)
})

test('아이보 issues · rapid edits agree across detail and filtered list before and after Core replies', async (t) => {
  const { page, single, api, root, panel, field, detail } = await setup(t)
  const url = await single()
  const states = await api(root + '/states')
  const status = detail.getByLabel('DOC-1 상태', { exact: true })
  const release = Promise.withResolvers()
  await page.route('**' + url, async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue()
    await release.promise
    return route.continue()
  })
  try {
    await page.keyboard.press('i')
    await expect(detail.getByText('검수자', { exact: true })).toBeVisible()
    await page.keyboard.press('i')
    await status.selectOption(states[2].id)
    await expect(status).toHaveValue(states[2].id)
    await expect(panel.locator('.pl-list [data-group="started"] .aw-open')).toHaveCount(1)
    await status.selectOption(states[4].id)
    await detail.getByLabel('DOC-1 마감일').fill('2027-04-05')
    await expect(status).toHaveValue(states[4].id)
  } finally {
    release.resolve()
  }
  await expect.poll(async () => (await api(url)).dueDate).toBe('2027-04-05')
  const saved = await api(url)
  assert.deepEqual(saved.assigneeIds, [])
  assert.equal(saved.stateId, states[4].id)
  const due = detail.getByLabel('DOC-1 마감일')
  await due.focus()
  await due.press('ArrowUp')
  await expect(due).toHaveCSS('opacity', '1')
  const newDate = await due.inputValue()
  assert.notEqual(newDate, saved.dueDate)
  await expect.poll(async () => (await api(url)).dueDate).toBe(newDate)
  await detail.getByLabel('상세 닫기').click()
  await field('상태 필터').selectOption('started')
  await expect(panel.locator('.aw-open')).toHaveCount(0)
  await field('상태 필터').selectOption('completed')
  await expect(panel.locator('.aw-open')).toHaveCount(1)
})

test('아이보 issues · recover a lost comment response without duplicating the comment', async (t) => {
  const { page, single, api, field, panel, button } = await setup(t)
  const url = (await single()) + '/comments'
  let lost = false
  await page.route('**' + url, async (route) => {
    if (lost || route.request().method() !== 'POST') return route.continue()
    lost = true
    const committed = await route.fetch()
    assert.equal(committed.status(), 200)
    return route.abort()
  })
  await field('댓글').fill('재전송할 내용')
  await page.keyboard.press('Control+Enter')
  await expect(panel.getByRole('alert')).toBeVisible()
  await expect(field('댓글')).toHaveValue('재전송할 내용')
  await button('댓글 등록').click()
  await expect(field('댓글')).toHaveValue('')
  const comments = await api(url)
  assert.equal(comments.length, 1)
  await api(url, { bodyMd: '다른 원고', clientCommentId: comments[0].id }, 'POST', 409)
  await field('댓글').fill('재전송할 내용')
  await page.keyboard.press('Control+Enter')
  await expect(field('댓글')).toHaveValue('')
  assert.equal((await api(url)).length, 2)
})

test('아이보 issues · link retry reuses uploaded bytes and preserves a concurrent attachment', async (t) => {
  const { page, single, root, api, field, detail, button, panel } = await setup(t)
  const url = await single()
  let uploads = 0
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === root + '/files') uploads++
  })
  let failed = false
  await page.route('**' + url, (route) => {
    if (failed || route.request().method() !== 'PATCH') return route.continue()
    failed = true
    return route.fulfill({ status: 503, json: { code: 'unavailable' } })
  })
  const file = { name: '검토.txt', mimeType: 'text/plain', buffer: Buffer.from('첫 내용') }
  await field('파일 첨부').setInputFiles(file)
  await expect(button('첨부 다시 시도')).toBeVisible()
  await button('상세 닫기').click()
  await panel.locator('.aw-open').click()
  await expect(button('첨부 다시 시도')).toBeVisible()
  const origin = new URL(page.url()).origin
  const other = await page.request.post(origin + root + '/files', {
    headers: { origin },
    multipart: { file: { ...file, name: '별도.txt' } }
  })
  assert.equal(other.status(), 200)
  await api(url, { attachmentIds: [(await other.json()).id] }, 'PATCH')
  await button('첨부 다시 시도').click()
  const link = detail.getByRole('link', { name: file.name })
  await expect(link).toBeVisible()
  await expect(detail.getByRole('link', { name: '별도.txt' })).toBeVisible()
  assert.deepEqual(
    await (await page.request.get(origin + (await link.getAttribute('href')))).body(),
    file.buffer
  )
  assert.equal(uploads, 1)
  assert.equal((await api(url)).attachments.length, 2)
  const project = await api(root.split('/projects/')[0] + '/projects', { name: '별도 프로젝트' })
  const foreignFile = await page.request.post(
    origin + root.split('/projects/')[0] + '/projects/' + project.id + '/files',
    {
      headers: { origin },
      multipart: { file }
    }
  )
  assert.equal(foreignFile.status(), 200)
  const foreign = await foreignFile.json()
  await api(url, { attachmentChange: { action: 'add', id: foreign.id } }, 'PATCH', 400)
  await api(
    url,
    { attachmentChange: { action: 'remove', id: foreign.id }, attachmentIds: [] },
    'PATCH',
    400
  )
  await link.locator('..').getByRole('button', { name: '첨부 연결 해제' }).click()
  await expect(link).toHaveCount(0)
  assert.deepEqual(
    (await api(url)).attachments.map((f) => f.filename),
    ['별도.txt']
  )
})

test('아이보 issues · cancel failed upload, preserve draft and roll back refused changes', async (t) => {
  const { page, single, root, panel, api, button, field, detail } = await setup(t)
  const url = await single()
  let attempts = 0
  await page.route('**' + root + '/files', (route) => {
    attempts++
    return route.abort()
  })
  await field('댓글').fill('이 댓글은 보존')
  await field('파일 첨부').setInputFiles({
    name: '보류.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('취소')
  })
  await button('첨부 취소').click()
  await expect(button('첨부 다시 시도')).toHaveCount(0)
  await expect(field('파일 첨부')).toBeEnabled()
  const change = detail.getByRole('button', { name: 'DOC-1 예정 상태로 전환' })
  const release = Promise.withResolvers()
  await page.route('**' + url, async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue()
    await release.promise
    await route.fulfill({ status: 503, json: { code: 'unavailable' } })
  })
  try {
    await change.click()
    await expect(detail.getByRole('button', { name: 'DOC-1 진행 중 상태로 전환' })).toBeVisible()
  } finally {
    release.resolve()
  }
  await expect(panel.getByRole('alert')).toBeVisible()
  await expect(change).toBeVisible()
  await page.unroute('**' + url)
  await change.click()
  await expect.poll(async () => (await api(url)).stateId).toBe((await api(root + '/states'))[1].id)
  await button('상세 닫기').click()
  await panel.locator('.aw-open').click()
  await expect(field('댓글')).toHaveValue('이 댓글은 보존')
  assert.equal(attempts, 1)
  assert.deepEqual((await api(url)).attachments, [])
})

test('아이보 issues · narrow desktop, remove immediately, roll back failure and undo by keyboard', async (t) => {
  const { page, api, root, ws, panel, open, button } = await setup(t)
  const row = await api(root + '/issues', { title: '작은 화면의 단일 항목' })
  await page.setViewportSize({ width: 600, height: 400 })
  await open()
  const trigger = panel.locator('.aw-open')
  await trigger.focus()
  const release = Promise.withResolvers()
  let failed = false
  await page.route('**' + ws + '/issues/' + row.id, async (route) => {
    if (failed || route.request().method() !== 'DELETE') return route.continue()
    failed = true
    await release.promise
    return route.fulfill({ status: 503, json: { code: 'unavailable' } })
  })
  try {
    await page.keyboard.press('Delete')
    await expect(trigger).toBeHidden()
    await expect(panel.getByRole('dialog')).toHaveCount(0)
  } finally {
    release.resolve()
  }
  await expect(panel.getByRole('alert')).toBeVisible()
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Delete')
  await expect(button('실행 취소')).toBeVisible()
  await button('실행 취소').click({ trial: true })
  await page.keyboard.press('Control+z')
  await expect(trigger).toBeVisible()
  assert.deepEqual(await api(ws + '/approvals'), [])
  assert.equal((await api(root + '/issues'))[0].id, row.id)
})

test('아이보 issues · failed deletion keeps the new keyboard position', async (t) => {
  const { page, api, root, ws, panel, open } = await setup(t)
  const first = await api(root + '/issues', { title: '첫 번째 항목' })
  await api(root + '/issues', { title: '다음 항목' })
  await page.setViewportSize({ width: 600, height: 400 })
  await open()
  const item = (title) => panel.locator('.aw-open').filter({ hasText: title })
  const release = Promise.withResolvers()
  await page.route('**' + ws + '/issues/' + first.id, async (route) => {
    if (route.request().method() !== 'DELETE') return route.continue()
    await release.promise
    return route.fulfill({ status: 503, json: { code: 'unavailable' } })
  })
  try {
    await item('첫 번째 항목').press('Delete')
    await expect(item('첫 번째 항목')).toBeHidden()
    await item('다음 항목').focus()
  } finally {
    release.resolve()
  }
  await expect(panel.getByRole('alert')).toBeVisible()
  await expect(item('첫 번째 항목')).toBeVisible()
  await expect(item('다음 항목')).toBeFocused()
})

for (const moved of [true, false]) {
  test(
    '아이보 issues · failed detail deletion ' +
      (moved ? 'preserves the next question' : 'restores detail focus'),
    async (t) => {
      const { page, panel, single, detail } = await setup(t)
      const path = await single()
      await expect(detail).toBeFocused()
      const question = page.getByLabel('아이보에게 질문', { exact: true }).filter({ visible: true })
      const release = Promise.withResolvers()
      await page.route('**' + path, async (route) => {
        if (route.request().method() !== 'DELETE') return route.continue()
        await release.promise
        return route.fulfill({ status: 503, json: { code: 'unavailable' } })
      })
      try {
        await page.keyboard.press('Delete')
        await expect(detail).toBeHidden()
        if (moved) await question.fill('다음 일정은?')
      } finally {
        release.resolve()
      }
      await expect(detail).toBeVisible()
      await expect(panel.getByRole('alert').first()).toBeVisible()
      await expect(moved ? question : detail).toBeFocused()
      if (moved) await expect(question).toHaveValue('다음 일정은?')
    }
  )
}
