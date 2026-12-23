import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { desktop } from './fixture.mjs'

const title = '교정 기록'
const present = { name: 'present', args: { title, markdown: '# 교정 기록\n\n## 본문\n\n교정 완료' } }

async function addArea({ button, field, response, root, active }) {
  await button('작업공간 추가').click()
  await field('작업공간 이름').fill('교열')
  const area = await (await response(root + '/areas', () => button('추가').click())).json()
  await expect(active).toHaveAttribute('data-area', area.id)
  return area.id
}

async function scenario(t, plan = async () => present) {
  const companion = assistant({}, async () => assert.fail('Unexpected synthesis'), plan)
  const env = await desktop(t, undefined, { companion })
  const { page, field, root, response } = env
  const release = Promise.withResolvers()
  const link = page.locator('[data-result=report]')
  async function ask() {
    // Let Core save and reply normally, but delay the originating desk's card lookup.
    await page.route('**' + root + '/board', async (route) => {
      await release.promise
      await route.continue()
    })
    const input = field('아이보에게 질문')
    await input.fill('교정 결과를 정리해 줘')
    const result = await (await response(root + '/instructions', () => input.press('Enter'))).json()
    await expect(link).toBeVisible()
    await expect(page.getByRole('status', { name: '생각하고 있어요' })).toHaveCount(0)
    const id = result.links[0].id
    const article = page.locator('article[data-report="' + id + '"]:visible')
    const card = page.locator('.d-desk[data-area=main] [data-card-id="' + id + '"]')
    return { id, article, card }
  }
  return { ...env, ask, release: release.resolve, link }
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

test('Switch before the reply · the notice reopens the requested heading in the original area', async (t) => {
  const ready = Promise.withResolvers()
  const finish = Promise.withResolvers()
  let first = true
  const env = await scenario(t, async () => {
    if (first) {
      first = false
      return present
    }
    ready.resolve()
    await finish.promise
    return { name: 'reopen', args: { target: 'latest', section: 1 } }
  })
  const { field, active, button, tab, response, root, api } = env
  const area = await addArea(env)
  const tabs = root + '/tabs?area=' + area
  const input = field('아이보에게 질문')
  await input.fill('교정 결과를 정리해 줘')
  await response(tabs, () => input.press('Enter'), 'PUT')
  const article = active.locator('article[data-report]:visible')
  await expect(article).toContainText('교정 완료')
  await response(tabs, () => tab('보드').click(), 'PUT')
  await input.fill('본문을 다시 보여 줘')
  try {
    const reply = response(root + '/instructions?area=' + area, () => input.press('Enter'))
    await Promise.race([
      ready.promise,
      reply.then((r) => r.json()).then(() => assert.fail('Missing reopen'))
    ])
    await button('기본 작업공간').click()
    await expect(active).toHaveAttribute('data-area', 'main')
  } finally {
    finish.resolve()
  }
  await expect(button('결과 보기')).toBeVisible()
  await expect(tab('보드')).toHaveAttribute('aria-selected', 'true')
  await response(tabs, () => button('결과 보기').click(), 'PUT')
  await expect(active).toHaveAttribute('data-area', area)
  await expect(article.locator('h2')).toBeFocused()
  assert.equal((await api(root + '/tabs')).tabs.length, 1)
  assert.equal((await api(tabs)).tabs.length, 2)
})
