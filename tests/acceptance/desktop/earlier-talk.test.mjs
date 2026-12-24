import assert from 'node:assert/strict'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { desktop, showHistory } from './fixture.mjs'

/** Puts more in front of what was said today, as if the days before had been spent together too. */
export async function saidBefore(ctx, turns) {
  const dir = join(ctx.dataRoot, 'conversations')
  const file = join(dir, (await readdir(dir))[0])
  const kept = JSON.parse(await readFile(file, 'utf8'))
  await writeFile(file, JSON.stringify({ ...kept, turns: [...turns, ...kept.turns] }))
}
export const daysAgo = (days) => new Date(Date.now() - days * 864e5).toISOString()
export const dated = (id, days, prompt, text) => ({
  id,
  at: daysAgo(days),
  restricted: false,
  prompt,
  text
})

test('Earlier talk says on which day it was, and its words leave the button in the corner alone', async (t) => {
  const { page, root, ctx, field, response, button } = await desktop(t, undefined, {
    aibo: [{ text: '오늘은 두 개 남았어요.' }]
  })
  await field('아이보에게 질문').fill('몇 개 남았어?')
  await response(root + '/instructions', () => page.keyboard.press('Enter'))
  await showHistory(page)
  const log = page.locator('.st-history')
  await expect(log.getByText('오늘은 두 개 남았어요.')).toBeVisible()
  await expect(log.getByRole('heading')).toHaveCount(0)

  const long = Array.from({ length: 30 }, (_, i) => '표 ' + i + '번째 줄은 끝까지 갑니다.').join('\n')
  await saidBefore(ctx, [
    dated('first', 3, '로그인 문구 바꿔 줘', '바꿨어요.'),
    { id: 'secret', at: daysAgo(1), restricted: true },
    dated('long', 1, '표로 정리해 줘', long)
  ])
  await page.reload()
  await showHistory(page)
  const first = new Date(Date.now() - 3 * 864e5)
  await expect(log.getByRole('heading')).toHaveText([
    first.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' }),
    '어제',
    '오늘'
  ])
  await expect(log.getByText('개인정보 보호를 위해 대화 내용을 저장하지 않았어요.')).toHaveCount(1)

  // Words behind the button would show in its picture.
  const words = log.locator('.d-discussion')
  const clear = button('대화 기록 지우기')
  const media = await page.context().newCDPSession(page)
  for (const value of ['no-preference', 'reduce']) {
    await media.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-transparency', value }]
    })
    const [panel, corner] = [await log.boundingBox(), await clear.boundingBox()]
    assert(
      corner.x > panel.x &&
        corner.x + corner.width < panel.x + panel.width &&
        corner.y > panel.y &&
        corner.y + corner.height < panel.y + panel.height,
      'The button is in its own panel'
    )
    await words.evaluate((el) => (el.scrollTop = el.scrollHeight / 2))
    const over = await clear.screenshot({ animations: 'disabled' })
    await words.evaluate((el) => (el.style.visibility = 'hidden'))
    const alone = await clear.screenshot({ animations: 'disabled' })
    await words.evaluate((el) => (el.style.visibility = ''))
    assert(over.equals(alone), 'No words under the button')
  }
})
