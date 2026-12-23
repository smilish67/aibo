import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { announceCard, insertCard } from '../../../apps/core/src/desk/board.ts'
import { desktop } from './fixture.mjs'

const title = '교정 기록'
const open = { calls: [{ name: 'open', args: { thing: title } }] }
const said = { text: '교정 기록을 열었어요.' }

/** A report card as an earlier version left it on the canvas. */
async function reportCard({ api, ctx, ws, id }) {
  const me = await api('/api/auth/me')
  const actor = { ...me, workspaceId: ws.split('/').at(-1), role: 'owner' }
  const text = '# 교정 기록\n\n## 본문\n\n교정 완료'
  const payload = { title, text, summary: text, artifactType: 'document' }
  const card = await insertCard(ctx.db, actor, id, { cardType: 'artifact', payload })
  await announceCard(ctx, actor, card)
  return card
}

async function addArea({ button, field, response, root, active }) {
  await button('작업공간 추가').click()
  await field('작업공간 이름').fill('교열')
  const area = await (await response(root + '/areas', () => button('추가').click())).json()
  await expect(active).toHaveAttribute('data-area', area.id)
  return area.id
}

async function scenario(t) {
  const aibo = []
  const env = await desktop(t, undefined, { aibo })
  const { page, field, root, response } = env
  const release = Promise.withResolvers()
  const link = page.locator('[data-result=report]')
  async function ask() {
    // Aibo answers as usual, but the desk learns of the card late.
    await page.route('**' + root + '/board', async (route) => {
      await release.promise
      await route.continue()
    })
    const { id } = await reportCard(env)
    aibo.push(open, said)
    const input = field('아이보에게 질문')
    await input.fill('교정 결과를 보여 줘')
    const result = await (await response(root + '/instructions', () => input.press('Enter'))).json()
    assert.equal(result.links[0].id, id)
    await expect(link).toBeVisible()
    await expect(page.getByRole('status', { name: '생각하고 있어요' })).toHaveCount(0)
    const article = page.locator('article[data-report="' + id + '"]:visible')
    const card = page.locator('.d-desk[data-area=main] [data-card-id="' + id + '"]')
    return { id, article, card }
  }
  return { ...env, aibo, ask, release: release.resolve, link }
}

for (const change of ['tab', 'manual link then tab', 'area', 'project', 'none']) {
  test('A report still loading after the reply · ' + change, async (t) => {
    const env = await scenario(t)
    const { page, button, project, ws, root, response, api, tab, freeTab, ask, release, link } = env
    let other
    if (change === 'area') {
      other = root + '/tabs?area=' + (await addArea(env))
      await button('기본 작업공간').click()
    } else if (change === 'project') {
      const id = await project('검토실', 'REV')
      other = ws + '/projects/' + id + '/tabs'
      await page.getByTestId('project-switch-doc').click()
    }
    await freeTab('웹 브라우저')
    await response(root + '/tabs', () => tab('보드').click(), 'PUT')
    const before = await api(root + '/tabs')
    if (change === 'tab') await page.setViewportSize({ width: 600, height: 400 })
    const { id, article, card } = await ask()
    if (change === 'none') {
      await response(root + '/tabs', release, 'PUT')
      await expect(article).toHaveAttribute('data-aibo-guide', '')
    } else {
      try {
        if (change === 'manual link then tab') await link.click()
        if (change === 'area') await button('교열 작업공간').click()
        else if (change === 'project') await page.getByTestId('project-switch-rev').click()
        else await response(root + '/tabs', () => tab('웹 브라우저').press('Enter'), 'PUT')
      } finally {
        release()
      }
      await expect(card.first()).toBeAttached()
      if (other) {
        await expect(tab('보드')).toHaveAttribute('aria-selected', 'true')
        assert.equal((await api(other)).tabs.length, 1)
        if (change === 'area') await button('기본 작업공간').click()
        else await page.getByTestId('project-switch-doc').click()
      }
      await expect(link).toBeVisible()
      await expect(tab(other ? '보드' : '웹 브라우저')).toHaveAttribute('aria-selected', 'true')
      await expect(tab(title)).toHaveCount(0)
      const selected = await api(root + '/tabs')
      assert.deepEqual(selected.tabs, before.tabs)
      assert.equal(selected.activeTabId, selected.tabs[other ? 0 : 1].id)
      await response(root + '/tabs', () => link.press('Enter'), 'PUT')
    }
    await expect(article).toContainText('교정 완료')
    const saved = await api(root + '/tabs')
    assert.deepEqual(
      saved.tabs.filter((item) => item.resourceId === id).map((item) => item.id),
      [saved.activeTabId]
    )
  })
}

test('An answer that arrives after a switch of work area leaves the screen and offers the way back', async (t) => {
  const env = await scenario(t)
  const { aibo, field, active, button, tab, response, root, api } = env
  const area = await addArea(env)
  const tabs = root + '/tabs?area=' + area
  await reportCard(env)
  const ready = Promise.withResolvers()
  const finish = Promise.withResolvers()
  aibo.push(async () => {
    ready.resolve()
    await finish.promise
    return open
  }, said)
  const input = field('아이보에게 질문')
  await input.fill('교정 결과를 보여 줘')
  try {
    const reply = response(root + '/instructions?area=' + area, () => input.press('Enter'))
    await Promise.race([ready.promise, reply.then(() => assert.fail('Answered too soon'))])
    await button('기본 작업공간').click()
    await expect(active).toHaveAttribute('data-area', 'main')
    finish.resolve()
    await reply
  } finally {
    finish.resolve()
  }
  await expect(active).toHaveAttribute('data-area', 'main')
  await expect(tab('보드')).toHaveAttribute('aria-selected', 'true')
  assert.equal((await api(root + '/tabs')).tabs.length, 1)
  await expect(button('결과 보기')).toBeVisible()
  await response(tabs, () => button('결과 보기').click(), 'PUT')
  await expect(active).toHaveAttribute('data-area', area)
  await expect(active.locator('article[data-report]:visible')).toContainText('교정 완료')
  assert.equal((await api(root + '/tabs')).tabs.length, 1)
  assert.equal((await api(tabs)).tabs.length, 2)
})
