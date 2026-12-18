import assert from 'node:assert/strict'
import { test } from 'node:test'
import { desktop } from './fixture.mjs'

test('shared links switch to an authorized workspace, reveal issue and reply, and refuse foreign spaces', async (t) => {
  const { page, api } = await desktop(t)
  const origin = new URL(page.url()).origin
  const team = await api('/api/workspaces', { name: '공동 작업실', slug: 'shared-work' })
  const ws = '/api/workspaces/' + team.id
  const project = await api(ws + '/projects', { name: '출판', keyPrefix: 'PUB' })
  const issue = await api(ws + '/projects/' + project.id + '/issues', { title: '교정지 검수 요청' })
  const projectPath = ws + '/projects/' + project.id
  const pin = () =>
    api(projectPath + '/board', { cardType: 'live_ref', payload: { refType: 'issue', refId: issue.id } })
  const [first, second] = await Promise.all([pin(), pin()])
  assert.equal(first.id, second.id)
  assert.equal((await api(projectPath + '/board')).length, 1)
  const room = await api(ws + '/channels', { name: '편집회의', projectId: project.id })
  const messages = ws + '/channels/' + room.id + '/messages'
  const parent = await api(messages, { contentMd: '최종 교정지가 올라왔어요' })
  const reply = await api(messages, { contentMd: '목차를 확인했어요', parentMessageId: parent.id })
  const base = origin + '/?workspace=' + team.id
  await page.goto(base + '&issue=' + issue.id)
  const surface = page.locator('.d-global:visible')
  await surface.getByText('교정지 검수 요청', { exact: true }).first().waitFor()
  await page.reload()
  await surface.getByText('교정지 검수 요청', { exact: true }).first().waitFor()
  await page.goto(base + '&thread=' + reply.id)
  await surface.getByText('목차를 확인했어요', { exact: true }).first().waitFor()
  await page.reload()
  await surface.getByText('목차를 확인했어요', { exact: true }).first().waitFor()
  await page.getByTitle('이슈', { exact: true }).first().click()
  assert.equal(new URL(page.url()).searchParams.has('thread'), false)
  const paths = []
  page.on('request', (req) => paths.push(new URL(req.url()).pathname))
  await page.goto(origin + '/?workspace=unavailable&thread=' + reply.id)
  await page.getByText(/이 링크를 열 수 없습니다/).waitFor()
  assert(!paths.some((path) => path.includes('/unavailable/') || path.includes(reply.id)))
  assert.equal(await page.getByText('목차를 확인했어요').count(), 0)
})
