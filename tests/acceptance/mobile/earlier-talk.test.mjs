import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { saveTurn } from '../../../apps/core/src/assistant/conversation.ts'
import { pc } from './fixture.mjs'

test('earlier talk on the phone', { timeout: 60000 }, async (t) => {
  const it = await pc(t)
  const { owner, project } = it
  const [, workspaceId, projectId] = /workspaces\/([^/]+)\/projects\/([^/]+)/.exec(project)
  const actor = { user: { id: owner.userId }, deviceId: owner.deviceId, workspaceId, role: 'owner' }
  const say = (id, prompt, text) =>
    saveTurn(it.ctx, actor, projectId, { id, prompt, reply: { text }, restricted: false })
  await say('first', '로그인 문구 바꿔 줘', '바꿨어요.')
  await say('secret', '공유기 password=동물이름123', '적어 둘 곳을 정해 볼까요?')
  await say('last', '몇 개 남았어?', '두 개 남았어요.')
  const dir = join(it.ctx.dataRoot, 'conversations')
  const file = join(dir, (await readdir(dir))[0])
  const kept = JSON.parse(await readFile(file, 'utf8'))
  for (const turn of kept.turns.slice(0, 2)) turn.at = new Date(Date.now() - 864e5).toISOString()
  await writeFile(file, JSON.stringify(kept))

  const { page, button, sheet } = await it.phone()
  await page.goto(await it.key())
  const open = async () => {
    await button(/메뉴 열기/).tap()
    await sheet.getByRole('button', { name: '지난 대화' }).tap()
  }

  await t.test('says on which day it was, and what was not kept', async () => {
    await open()
    await expect(sheet.locator('article')).toHaveCount(3)
    await expect(sheet.locator('article').getByRole('heading')).toHaveText(['어제', '오늘'])
    await expect(sheet.locator('article').nth(1)).toHaveText(
      '개인정보 보호를 위해 대화 내용을 저장하지 않았어요.'
    )
    await expect(sheet.getByText('두 개 남았어요.')).toBeVisible()
    await button('아이보').tap()
    await expect(sheet).toHaveCount(0)
  })

  await t.test('a page that fails leaves the rest of the app as it is', async () => {
    const turn = { id: 'x', restricted: false, prompt: '어', text: '네.', trail: 5, links: 5 }
    const nonsense = (route) => route.fulfill({ json: [turn, 5] })
    await page.route('**/conversation', nonsense)
    await open()
    const broken = sheet.getByRole('alert').filter({ hasText: '여기에서 문제가 생겼어요.' })
    await expect(broken).toBeVisible()
    await button('이슈').tap()
    await expect(broken).toHaveCount(0)
    await expect(sheet.getByText('아직 이슈가 없어요')).toBeVisible()
    await button('아이보').tap()
    await open()
    await expect(broken).toBeVisible()
    await page.unroute('**/conversation', nonsense)
    await sheet.getByRole('button', { name: '다시 열기' }).tap()
    await expect(sheet.getByText('두 개 남았어요.')).toBeVisible()
  })
})
