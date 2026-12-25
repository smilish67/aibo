// What somebody saw who used the app for the first time and knew nothing about it.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { delta, event, usage } from '../../../apps/core/test/stand-in-endpoint.ts'
import { desktop, showHistory } from './fixture.mjs'

const whole = async (page, locator, what) => {
  await expect(locator).toBeVisible()
  // It grows out of the corner for a moment.
  await locator.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  const box = await locator.boundingBox()
  const { width, height } = page.viewportSize()
  assert(box.x >= 0 && box.y >= 0, what + ' begins outside the window: ' + JSON.stringify(box))
  assert(box.x + box.width <= width && box.y + box.height <= height, what + ' ends outside the window')
  return box
}

test('the menu beside a new document opens above the tools of the board and can be read', async (t) => {
  const { page, tab, active, button } = await desktop(t)
  await page.setViewportSize({ width: 1440, height: 900 })
  await tab('보드').click()
  await active.locator('.b-tools').getByRole('button', { name: '새 문서 옵션' }).click()
  const menu = active.locator('.b-tools .dp-menu')
  const box = await whole(page, menu, 'The menu')
  const tools = await active.locator('.b-tools').boundingBox()
  assert(box.y + box.height <= tools.y + 1, 'The menu lies over its own button')
  const blank = await menu.getByRole('button', { name: '빈 캔버스' }).boundingBox()
  assert(blank.y >= box.y && blank.y + blank.height <= box.y + box.height)
})

test('the window with the settings for talking fits on a usual screen', async (t) => {
  const { page, tab, button } = await desktop(t)
  await tab('보드').click()
  for (const [width, height] of [
    [1440, 900],
    [1366, 768],
    [1280, 700]
  ]) {
    await page.setViewportSize({ width, height })
    await button('말하기 설정').click()
    const sheet = page.getByRole('dialog', { name: '말하기 설정' })
    await whole(page, sheet, `At ${width}×${height} the window`)
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
  }
})

test('a memo of one sentence can be read on the board', async (t) => {
  const { page, tab, active, button } = await desktop(t)
  await page.setViewportSize({ width: 1440, height: 900 })
  await tab('보드').click()
  const words = '일주일에 한 번 안 읽은 글 다섯 개를 골라 주는 것은 이번에 하지 않고 다음에 하기로 했다.'
  await button('메모').click()
  await page.keyboard.insertText(words)
  await button('추가').click()
  const memo = active.locator('article').filter({ hasText: '일주일에 한 번' })
  await expect(memo).toBeVisible()
  const cut = await memo.evaluate((el, words) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let all = false
    while (walk.nextNode()) {
      const node = walk.currentNode
      if (!node.data.includes(words)) continue
      const holder = node.parentElement
      all ||= holder.scrollWidth <= holder.clientWidth + 1 && holder.getClientRects().length > 0
    }
    return !all
  }, words)
  assert.equal(cut, false, 'The memo is cut off')
})

test('what Aibo reported stands once in the history, where it was said', async (t) => {
  const report = ['회의 준비를 문서로 적어 두었어요.', '결정할 것부터 앞에 놓았어요.']
  const env = await desktop(t, undefined, {
    async aibo(request, response) {
      const { content } = request.messages.findLast((message) => message.role === 'user')
      if (content.includes('you are the one at the desk now')) {
        response.setHeader('content-type', 'text/event-stream')
        const document = '<document title="회의 준비">\n첫 줄\n</document>\n'
        response.write(delta({ content: document + report.join(' ') }))
        response.write(delta({}, 'stop'))
        response.write(event({ choices: [], usage }))
        return void response.end('data: [DONE]\n\n')
      }
      const asked = content.split('User: ').at(-1)
      if (asked !== '회의 준비 적어 줘') return { text: '천만에요.' }
      return request.messages.at(-1).role === 'tool'
        ? { text: '…' }
        : { text: '네.', calls: [{ name: 'make', args: { title: '회의 준비', kind: 'document' } }] }
    }
  })
  const { page, root, response, active } = env
  // What is said comes by another way than the finished answer, and on a busy PC it comes later.
  await page.addInitScript(() => {
    const real = window.fetch
    window.fetch = async (...args) => {
      const answer = await real(...args)
      if (!String(args[0]).endsWith('/companion') || !answer.body) return answer
      const reader = answer.body.getReader()
      const late = new ReadableStream({
        async start(out) {
          for (let end = false; !end;) {
            const { value, done } = await reader.read()
            end = done
            setTimeout(() => (done ? out.close() : out.enqueue(value)), 500)
          }
        },
        cancel: () => reader.cancel()
      })
      return new Response(late, answer)
    }
  })
  await page.reload()
  await expect(page.getByRole('button', { name: '말하기 설정', exact: true })).toBeAttached()
  await env.tab('보드').click()
  const say = async (words) => {
    const request = await response(root + '/instructions', () =>
      page.evaluate((detail) => dispatchEvent(new CustomEvent('aibo:say', { detail })), words)
    )
    await request.json()
  }
  await say('회의 준비 적어 줘')
  await expect(active.locator('article[aria-label="회의 준비"]')).toBeVisible()
  await expect(page.locator('.st-say')).toContainText(report[1])
  await say('고마워')
  await showHistory(page)
  const log = page.getByRole('log')
  await expect(log).toContainText('천만에요.')
  const words = await log.innerText()
  for (const line of report) assert.equal(words.split(line).length, 2, words)
  assert(words.indexOf(report[1]) < words.indexOf('고마워'), words)
})

test('the last words stay until somebody is there, and the way back to them is always in sight', async (t) => {
  const { page, tab, root, response } = await desktop(t, undefined, {
    aibo: () => ({ text: '천만에요.' })
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await tab('보드').click()
  await page.mouse.move(400, 500)
  const words = page.locator('.st-subtitle')
  const request = await response(root + '/instructions', () =>
    page.evaluate(() => dispatchEvent(new CustomEvent('aibo:say', { detail: '고마워' })))
  )
  await request.json()
  await expect(words).toContainText('천만에요.')
  // Nobody touches anything: they may have gone to fetch a coffee.
  await page.waitForTimeout(11_000)
  await expect(words).toContainText('천만에요.')
  await page.mouse.move(420, 520)
  await expect(words).toHaveCount(0, { timeout: 9000 })
  const back = page.locator('.st-tools').getByRole('button', { name: '지난 대화' })
  assert.equal(
    await back.evaluate((el) => {
      let seen = 1
      for (let at = el; at; at = at.parentElement) seen *= Number(getComputedStyle(at).opacity)
      return seen
    }),
    1,
    'The way back to what was said is hidden'
  )
})

test('a file that is added to a full board lands in front of the person', async (t) => {
  const { page, tab, active, root, api } = await desktop(t)
  await page.setViewportSize({ width: 1440, height: 900 })
  // The next free spot of the board is far away from where they look.
  for (const y of [36, 260, 484, 708, 932])
    for (const x of [32, 362, 692])
      await api(root + '/board', {
        ...{ cardType: 'material', payload: { title: `메모 ${x} ${y}`, text: '글' } },
        ...{ x, y, width: 300, height: 200 }
      })
  await api(root + '/board', {
    ...{ cardType: 'material', payload: { title: '먼 메모', text: '글' } },
    ...{ x: 2400, y: 2400, width: 300, height: 200 }
  })
  await page.reload()
  await tab('보드').click()
  const far = active.locator('article').filter({ hasText: '먼 메모' })
  await far.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }))
  await expect(far).toBeInViewport()
  await active.locator('input[type=file]').setInputFiles({
    name: '영수증.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('합계 12,900원')
  })
  const added = active.locator('article').filter({ hasText: '영수증.txt' })
  await expect(added).toBeInViewport({ ratio: 1 })
  await expect(far).toBeInViewport()
})

test('Ctrl+Z on the board takes back what was moved, sized or taken off, step by step', async (t) => {
  const { page, tab, active, root, api } = await desktop(t)
  await page.setViewportSize({ width: 1440, height: 900 })
  const payload = { title: '첫 카드', text: '글' }
  const { id } = await api(root + '/board', {
    ...{ cardType: 'material', payload, x: 40, y: 40, width: 300, height: 200 }
  })
  await page.reload()
  await tab('보드').click()
  const card = active.locator(`article[data-card-id="${id}"]`)
  await expect(card).toBeVisible()
  const place = async () => {
    const { x, y, width, height } = (await api(root + '/board')).find((one) => one.id === id) ?? {}
    return [x, y, width, height]
  }
  const drag = async ({ x, y }, dx, dy) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 })
    await page.mouse.move(x + dx, y + dy, { steps: 4 })
    await page.mouse.up()
  }
  const box = await card.boundingBox()
  await drag({ x: box.x + 60, y: box.y + 120 }, 260, 90)
  await expect.poll(place).toEqual([300, 130, 300, 200])
  await expect.poll(async () => (await card.boundingBox()).x).toBe(box.x + 260)
  const corner = await card.locator('.grip').boundingBox()
  await drag({ x: corner.x + 8, y: corner.y + 8 }, 100, 60)
  await expect.poll(place).toEqual([300, 130, 400, 260])

  await page.keyboard.press('Control+z')
  await expect.poll(place).toEqual([300, 130, 300, 200])
  await page.keyboard.press('Control+z')
  await expect.poll(place).toEqual([40, 40, 300, 200])
  await expect.poll(async () => (await card.boundingBox()).x).toBe(box.x)
  // Nothing is left to take back, and nothing happens.
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+Shift+z')
  await expect.poll(place).toEqual([300, 130, 300, 200])
  await page.keyboard.press('Control+y')
  await expect.poll(place).toEqual([300, 130, 400, 260])

  await card.focus()
  await page.keyboard.press('Delete')
  await expect(card).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await expect(card).toBeVisible()
  await expect.poll(place).toEqual([300, 130, 400, 260])
})

test('a frame drawn on the board chooses cards, however small they are shown', async (t) => {
  const { page, tab, active, root, api, button } = await desktop(t)
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const x of [40, 400])
    await api(root + '/board', {
      ...{ cardType: 'material', payload: { title: '카드 ' + x, text: '글' } },
      ...{ x, y: 40, width: 300, height: 200 }
    })
  await page.reload()
  await tab('보드').click()
  await expect(active.locator('article')).toHaveCount(2)
  for (let i = 0; i < 8; i++) await button('작게').click()
  await expect(button('원래 크기')).toHaveText('25%')
  const [first, last] = await Promise.all(
    [0, 1].map((at) => active.locator('article').nth(at).boundingBox())
  )
  await page.mouse.move(first.x - 6, first.y - 6)
  await page.mouse.down()
  await page.mouse.move(last.x + last.width + 6, last.y + last.height + 6, { steps: 8 })
  await page.mouse.up()
  await expect(active.locator('[data-selected]')).toHaveCount(2)
})

test('a question of Aibo waits under “Today” too, and leads back to where it is asked', async (t) => {
  const args = { question: '언제로 할까요?', choices: ['금요일', '월요일'] }
  const { page, tab, button } = await desktop(t, undefined, {
    aibo: [{ calls: [{ name: 'ask', args }] }, { text: '금요일로 했어요.' }]
  })
  await page.evaluate(() => dispatchEvent(new CustomEvent('aibo:say', { detail: '회의를 옮겨 줘' })))
  await expect(page.locator('.st-ask')).toContainText('언제로 할까요?')
  await page.locator('.d-rail').getByRole('button', { name: /^오늘/ }).click()
  const waiting = page.locator('.d-global:visible .d-request')
  await expect(waiting).toContainText('언제로 할까요?')
  await waiting.getByRole('button', { name: '답하기' }).click()
  await expect(tab('보드')).toHaveAttribute('aria-selected', 'true')
  await button('금요일').click()
  await page.locator('.d-rail').getByRole('button', { name: /^오늘/ }).click()
  await expect(page.locator('.d-global:visible')).toContainText('기다리는 일이 없어요')
  await expect(waiting).toHaveCount(0)
})

test('the subtitles that were chosen are still chosen after the window was loaded anew', async (t) => {
  const { page, tab, button } = await desktop(t)
  const chosen = (name) =>
    page.getByRole('radiogroup', { name: '자막' }).getByRole('radio', { name, exact: true })
  await tab('보드').click()
  await button('말하기 설정').click()
  await expect(chosen('없음')).toHaveAttribute('aria-checked', 'false')
  await chosen('없음').click()
  await expect(chosen('없음')).toHaveAttribute('aria-checked', 'true')
  await page.waitForTimeout(500)
  await page.reload()
  await tab('보드').click()
  await button('말하기 설정').click()
  await expect(chosen('없음')).toHaveAttribute('aria-checked', 'true')
})

test('the search finds an issue by half a word, and a card of the board', async (t) => {
  const { page, tab, root, api, button } = await desktop(t)
  await api(root + '/issues', { title: '합계에 쉼표가 있으면 금액을 잘못 읽는 문제' })
  await api(root + '/board', {
    ...{ cardType: 'material', payload: { title: '은주의 부탁', text: '영수증을 한꺼번에' } },
    ...{ x: 40, y: 40, width: 300, height: 200 }
  })
  await tab('보드').click()
  await button('통합 검색').click()
  const finder = page.locator('.d-finder')
  await finder.locator('input').fill('쉼표')
  await expect(finder).toContainText('금액을 잘못 읽는 문제')
  await finder.locator('input').fill('은주의')
  await expect(finder).toContainText('은주의 부탁')
})
