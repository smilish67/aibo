// Opt-in local acceptance. Disposable account, DB, worktree and Chromium profile.
// Uses the installed AGY model, never fixtures as the decision maker.
import assert from 'node:assert/strict'
import { randomBytes, randomInt } from 'node:crypto'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { desktop } from '../acceptance/desktop/fixture.mjs'
import { installDesktop } from '../../apps/core/src/desktop/index.ts'
import { planner } from '../../apps/core/src/assistant/brain-tools.ts'
import { assistant } from '../../apps/core/src/assistant/index.ts'
import { defaultModel } from '../../apps/core/src/desktop/brain.ts'

assert.deepEqual(process.argv.slice(2), ['--generate'], 'This check requires explicit model use')
test(
  'An agent compares a visible issue with an authorized attachment, speaks, and opens an owner-only draft',
  { timeout: 360000 },
  async (t) => {
    process.env.AIBO_DESKTOP_TOKEN = randomBytes(32).toString('hex')
    const { page, root, ws, api, field, response, button } = await desktop(t, undefined, {
      companion: async (ctx) => {
        await installDesktop(ctx)
        const live = planner(ctx)
        await assistant({}, undefined, async (actor, turn) => {
          const decision = await live(actor, {
            ...turn,
            diagnostic: (why) => console.log('Model exchange', why, Date.now() - start),
            execute: async (call) => {
              const elapsedMs = Date.now() - start
              const result = await turn.execute(call)
              console.log(
                'Tool',
                call.name,
                result.status,
                result.evidence?.source ?? '-',
                elapsedMs,
                Date.now() - start
              )
              return result
            }
          })
          console.log('Decision', decision?.name ?? 'unavailable', Date.now() - start)
          return decision
        })(ctx)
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
    const left = randomInt(71, 91)
    const right = randomInt(27, 48)
    const before = '전시용 바구니 ' + left + '개를 청람관에서 수령한다.'
    const after = '납품처 변경. 수정 수량은 ' + right + '개. 수령지는 연두관.'
    const issue = await api(root + '/issues', { title: '전시 물품 인수', descriptionMd: before })
    await page.goto(
      new URL('/?workspace=' + ws.split('/').at(-1) + '&issue=' + issue.id, page.url()).href
    )
    await expect(page.locator('.pl-detail:visible')).toHaveAttribute('data-aibo-issue', issue.id)
    const panel = page.getByTestId('right-amadeus-panel')
    const input = field('아이보에게 질문')
    await panel
      .locator('.d-portrait')
      .drop({ files: { name: '납품처 회신.txt', mimeType: 'text/plain', buffer: Buffer.from(after) } })
    await expect(button('납품처 회신.txt 참조 해제')).toBeVisible()
    await input.fill(
      '지금 보는 이슈 설명이랑 첨부한 회신을 대조해 봐. 얼마나 줄었는지 찾으면 중간에 한마디 해 주고, 전후 수량과 두 장소를 다 담아 내일 발표용으로 편집 가능한 문서 초안을 써서 펼쳐 줘.'
    )
    const start = Date.now()
    const metrics = { model: defaultModel }
    page.setDefaultTimeout(310000)
    await page.evaluate(() => {
      const start = performance.now()
      window.marks = {}
      const watcher = new MutationObserver(() => {
        if (document.querySelector('[data-aibo-working]'))
          window.marks.focusMs ??= Math.round(performance.now() - start)
        if (document.querySelector('.d-assistant .d-message:not(.d-mine)'))
          window.marks.messageMs ??= Math.round(performance.now() - start)
      })
      watcher.observe(document.body, { subtree: true, attributes: true, childList: true })
    })
    const r = await response(root + '/instructions', () => input.press('Enter'))
    const sent = r.request().postDataJSON()
    assert.equal(sent.subject?.id, issue.id)
    assert.equal(sent.blockIds.length, 1)
    const raw = r.text()
    const consent = button('이번 요청만 허용')
    const step = await Promise.race([raw.then(() => false), consent.waitFor().then(() => true)])
    if (step) {
      metrics.consentMs = Date.now() - start
      const [approval] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes('/assistant/read-access/') && r.request().method() === 'POST'
        ),
        consent.press('Enter')
      ])
      assert.equal(approval.status(), 200)
      metrics.approvedMs = Date.now() - start
    }
    const frames = (await raw)
      .trim()
      .split('\n')
      .map((row) => JSON.parse(row))
    const handoff = frames.at(-1)?.result
    const cards = await api(root + '/board')
    const drafts = cards.filter((c) => c.personal && c.payload.draft)
    const current = drafts[0]?.payload.text || ''
    const speech = frames.findIndex((f) => f.type === 'speak' && f.text.includes(String(left - right)))
    const opened = frames.findIndex((f) => f.type === 'show' && f.link.id === drafts[0]?.id)
    const full = [String(left), String(right), '청람관', '연두관'].every((v) => current.includes(v))
    console.log(
      'AGY comparison',
      JSON.stringify({
        ...metrics,
        elapsedMs: Date.now() - start,
        frames: frames.map((f) => f.type + (f.link ? '/' + f.link.kind : '')),
        ...(await page.evaluate(() => window.marks)),
        drafts: drafts.length,
        full,
        explained: speech >= 0 && speech < opened,
        finalLength: handoff?.text.length
      })
    )
    assert.ok(step, 'A file requires first-use consent')
    assert.equal(drafts.length, 1, 'One private draft, saved once')
    assert.equal(
      (await api(root + '/documents')).length,
      0,
      'No shared document before explicit sharing'
    )
    assert.ok(full, 'The draft contains the two randomly generated values and both venues')
    assert.ok(speech >= 0 && speech < opened, 'The difference was spoken before opening the draft')
    assert.equal(handoff?.links?.[0]?.id, drafts[0].id)
    assert.ok(handoff.text.length < 320, 'Short handoff')
    const sources = drafts[0].payload.sources
    assert.ok([issue.id, sent.blockIds[0]].every((id) => sources.some((s) => s.id === id)))
    await expect(button('초안 편집')).toBeVisible()
    await button('초안 편집').press('Enter')
    const body = field('초안 본문')
    await body.fill(current + '\n\n추가 확인')
    await response(root + '/drafts/' + drafts[0].id, () => body.press('Control+s'), 'PUT')
    assert.ok(
      (await api(root + '/board')).find((c) => c.id === drafts[0].id)?.payload.text.endsWith('추가 확인')
    )
  }
)
