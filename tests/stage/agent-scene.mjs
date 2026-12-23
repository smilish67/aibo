// Opt-in local acceptance. Disposable account, DB, worktree and Chromium profile.
// Uses the installed AGY model, never fixtures as the decision maker.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { desktop } from '../acceptance/desktop/fixture.mjs'
import { installDesktop } from '../../apps/core/src/desktop/index.ts'
import { installAssistant } from '../../apps/core/src/assistant/index.ts'
import { defaultModel } from '../../apps/core/src/agents/choice.ts'
import { localDay } from '../../apps/core/src/apps/clock.ts'

assert.deepEqual(process.argv.slice(2), ['--generate'], 'This check requires explicit model use')
test(
  'Aibo reads the week, speaks while working and opens an editable briefing',
  { timeout: 300000 },
  async (t) => {
    process.env.AIBO_DESKTOP_TOKEN = randomBytes(32).toString('hex')
    const { page, root, ws, api, field, response } = await desktop(t, undefined, {
      companion: async (ctx) => {
        await installDesktop(ctx)
        await installAssistant(ctx)
      }
    })
    const config = await api(ws + '/desktop')
    assert.ok(config.machines.some((m) => m.id === 'local' && m.agents.includes('agy')))
    const brain = { agent: 'agy', model: defaultModel, host: 'local' }
    await api(
      ws + '/desktop',
      {
        settings: { ...config.settings, brain, session: { agent: 'shell' } },
        character: config.character
      },
      'PUT'
    )
    const today = localDay(new Date())
    await api(root + '/issues', { title: '인쇄소 교정지 확인', priority: 'urgent', dueDate: today })
    await api(root + '/issues', { title: '표지 일러스트 색상 승인', priority: 'high', dueDate: today })
    await api(root + '/issues', { title: '지지난달 폐기한 초대장', dueDate: '2022-10-03' })
    const before = await api(root + '/documents')
    assert.equal(before.length, 0)
    await page.evaluate(() => {
      const start = performance.now()
      window.observations = { highlights: [], speech: 0 }
      const mark = (k) => {
        window.observations[k] ??= Math.round(performance.now() - start)
      }
      const seen = new WeakSet()
      new MutationObserver(() => {
        const el = document.querySelector('[data-aibo-working]')
        if (el && !seen.has(el)) {
          seen.add(el)
          mark('firstHighlightMs')
          window.observations.highlights.push(
            el.hasAttribute('data-active-document')
              ? 'document'
              : el.matches('.d-global')
                ? 'section'
                : 'item'
          )
        }
        for (const m of document.querySelectorAll('.d-assistant .d-message:not(.d-mine)')) {
          if (!seen.has(m) && m.textContent?.trim()) {
            seen.add(m)
            mark('firstSpeechMs')
            window.observations.speech++
          }
        }
      }).observe(document.body, { childList: true, attributes: true, subtree: true })
    })
    page.setDefaultTimeout(250000)
    const input = field('아이보에게 질문')
    await input.fill('이번 주 이슈 보고 발표 자료 만들어 줘')
    const start = performance.now()
    const r = await response(root + '/instructions', () => input.press('Enter'))
    const raw = (await r.text())
      .trim()
      .split('\n')
      .map((e) => JSON.parse(e))
    const answer = await r.json()
    const frames = raw.map((e) => (e.type === 'show' ? e.type + '/' + e.link.kind : e.type))
    const observations = await page.evaluate(() => window.observations)
    console.log(
      'AGY',
      defaultModel,
      'frames',
      frames,
      'DOM',
      observations,
      'elapsedMs',
      Math.round(performance.now() - start)
    )
    assert.ok(
      frames.filter((e) => e === 'speak').length >= 2,
      'Expected an update while working as well as the initial announcement'
    )
    assert.equal(frames.filter((e) => e === 'show/document').length, 1, 'Open the saved page once')
    assert.ok(observations.highlights.length >= 1, 'Work is visibly located on screen')
    assert.ok(answer.text.length < 320, 'Short final handoff')
    const docs = await api(root + '/documents')
    assert.equal(docs.length, 1)
    const document = await api(root + '/documents/' + docs[0].id)
    assert.ok(
      document.plainText.includes('교정지') && document.plainText.includes('일러스트'),
      'Include both actual issues'
    )
    assert.ok(!document.plainText.includes('폐기한 초대장'), 'No unrelated tasks')
    const editor = page.locator('.dp-page:visible editor-host')
    await expect(editor.locator('affine-paragraph').first()).toBeVisible({ timeout: 10000 })
    await expect(page.locator('[data-aibo-working]')).toHaveCount(0)
    const marker = ' · 확인 완료'
    await editor.locator('affine-paragraph').last().click()
    await page.keyboard.press('End')
    await page.keyboard.insertText(marker)
    await expect
      .poll(async () => (await api(root + '/documents/' + docs[0].id)).plainText.includes(marker), {
        timeout: 10000
      })
      .toBe(true)
    console.log('Verified scoped facts, final navigation, editing and saved changes')
  }
)
