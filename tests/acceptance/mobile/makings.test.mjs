import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { delta, event, usage } from '../../../apps/core/test/stand-in-endpoint.ts'
import { watching } from '../../../apps/core/test/watching.ts'
import { pc, server } from './fixture.mjs'

const pictures = process.env.AIBO_PICTURES
async function picture(page, name) {
  if (!pictures) return
  await mkdir(pictures, { recursive: true })
  // Sheets and lines slide in.
  await page.waitForTimeout(600)
  await page.screenshot({ path: join(pictures, name + '.png') })
}

const call = (name, args) => ({ calls: [{ name, args }] })
const make = (title, kind = 'document') => call('make', { title, kind })
const sketch = (title, ...lines) => `<sketch title="${title}">\n${lines.join('\n')}\n</sketch>`
/** What whoever talks does for these words: before it has heard from its tools, and after. */
const begin = (title, kind, drawn = '…') => ['바로 할게요.', make(title, kind), drawn]

/**
 * Plays both Aibos of a server. Whoever talks answers from `talk`, by the words of the person.
 * Whoever makes something waits until the test has it write.
 */
function model(talk) {
  const desks = []
  const waiting = new Set()
  const heard = []
  function atTheDesk(input, messages, response) {
    response.setHeader('content-type', 'text/event-stream')
    const [, title] = /(?:Make|said something about) “(.+?)”/.exec(input)
    const end = (finish) => {
      response.write(delta({}, finish))
      response.write(event({ choices: [], usage }))
      response.end('data: [DONE]\n\n')
    }
    desks.push({
      title,
      input,
      messages,
      write: (content) => response.write(delta({ content })),
      done(words = '') {
        if (words) response.write(delta({ content: words }))
        end('stop')
      },
      use(name, args) {
        const made = { name, arguments: JSON.stringify(args) }
        response.write(delta({ tool_calls: [{ index: 0, id: name, function: made }] }))
        end('tool_calls')
      }
    })
    for (const look of waiting) look()
  }
  return {
    async answer({ messages }, response) {
      const at = messages.findLastIndex((message) => message.role === 'user')
      const input = String(messages[at].content)
      const rest = messages.slice(at + 1)
      if (/App notice: (you are the one at the desk|the user has said something)/.test(input))
        return atTheDesk(input, rest, response)
      const words = input.split('User: ').at(-1).trim()
      heard.push(words)
      const [first, tool, after] = talk[words] ?? ['네.']
      // A turn that stays under way: nothing is written to it.
      if (first === 'hold') return void response.setHeader('content-type', 'text/event-stream')
      const used = rest.some((message) => message.role === 'tool')
      if (used) return { text: after }
      return { text: first, ...tool }
    },
    heard,
    /** The next time whoever makes this is at it. */
    desk(title) {
      return new Promise((resolve, reject) => {
        const late = setTimeout(() => reject(Error('Nobody makes ' + title)), 9000)
        const look = () => {
          const at = desks.findIndex((desk) => desk.title === title)
          if (at < 0) return
          clearTimeout(late)
          waiting.delete(look)
          resolve(desks.splice(at, 1)[0])
        }
        waiting.add(look)
        look()
      })
    }
  }
}

async function scene(t, talk, options) {
  const aibo = model(talk)
  const it = await server(t, aibo.answer)
  const phone = await it.phone(options)
  const { page } = phone
  const speak = page.getByRole('textbox', { name: /에게 말하기/ })
  await expect(speak).toBeVisible()
  return {
    ...it,
    ...phone,
    aibo,
    async tell(words) {
      await speak.fill(words)
      await speak.press('Enter')
    },
    lines: page.locator('.words .beside .line-of'),
    words: page.locator('.words'),
    sheet: page.locator('.sheet'),
    paper: page.locator('.sheet .paper'),
    titles: () => it.owner.api(it.project + '/pages').then((all) => all.map((card) => card.title))
  }
}

test(
  'L9: what is being made has a line, is read along and turns into the document',
  { timeout: 90000 },
  async (t) => {
    const drawn = sketch(
      '결제 인수인계',
      '## 지금 상황',
      '결제 모듈의 남은 일',
      '## 연락처',
      '누구에게 물을지'
    )
    const it = await scene(t, {
      '인수인계 써 줘': begin('결제 인수인계', 'document', drawn)
    })
    const { aibo, page, button, tell, lines, words, sheet, paper, titles } = it
    await tell('인수인계 써 줘')
    const desk = await aibo.desk('결제 인수인계')
    await expect(lines).toHaveCount(1)
    await expect(lines).toContainText('결제 인수인계')
    await expect(lines).toContainText('만드는 중')
    // A screen reader hears the name and what is happening, as they change.
    await expect(lines).toHaveRole('status')
    await expect(words).toContainText('바로 할게요.')
    await picture(page, '1-line')

    await button(/결제 인수인계.*만드는 중/).tap()
    await expect(paper.getByRole('heading', { level: 1 })).toHaveText('결제 인수인계')
    await expect(paper.locator('.sketch')).toContainText('누구에게 물을지')
    await expect(lines, 'the page itself says how far it is').toHaveCount(0)
    await picture(page, '3-sketch')

    desk.write('<document title="결제 인수인계">\n# 결제 인수인계\n\n## 지금 상황\n\n')
    desk.write('결제는 새 정산 방식으로 옮기는 중이에요.\n\n')
    await expect(paper.locator('.md')).toContainText('새 정산 방식')
    await expect(paper.locator('.sketch')).toHaveCount(0)
    const now = paper.locator('.line-of')
    await expect(now).toContainText('지금 상황')
    // The letters that run in are not announced.
    await expect(
      paper.locator('.md').locator('xpath=ancestor-or-self::*[@role="status" or @aria-live]')
    ).toHaveCount(0)
    desk.write(
      '## 남은 일\n\n' + Array.from({ length: 40 }, (_, i) => `- ${i + 1}번째 할 일\n`).join('')
    )
    await expect(paper.locator('.md')).toContainText('40번째 할 일')
    await expect(now).toContainText('남은 일')
    assert.equal(
      await sheet.locator('.sheet-body').evaluate((body) => body.scrollTop),
      0,
      'it does not run away from the reader'
    )
    await picture(page, '4-half-written')
    assert.deepEqual(await titles(), [])

    desk.done('</document>\n다 썼어요.')
    await expect(now).toHaveCount(0)
    await expect(paper.getByRole('heading', { level: 1 })).toHaveText('결제 인수인계')
    await expect(paper).toContainText('40번째 할 일')
    await expect.poll(titles).toEqual(['결제 인수인계'])
    await picture(page, '5-finished')

    // It was made for this phone, long after the answer. So the way back comes here.
    const toast = page.locator('.toast').filter({ has: button('되돌리기') })
    await expect(toast).toBeVisible()
    await toast.getByRole('button', { name: '되돌리기' }).tap()
    await expect.poll(titles).toEqual([])
  }
)

test('a view shows the parts of its sketch and never its source', { timeout: 90000 }, async (t) => {
  // A server draws no views, so this one is made on a PC, by the stand-in for its agent.
  const it = await pc(t)
  const { page, button } = await it.phone({ size: { width: 390, height: 844 } })
  await page.goto(await it.key())
  const seen = await watching(t, it)
  const paper = page.locator('.sheet .paper')
  const send = page
    .getByRole('region', { name: '회의 시간' })
    .frameLocator('iframe')
    .getByRole('button', { name: '보내기' })
  const script = [
    'const secretSource = 1',
    'const { h, show } = aibo',
    'show(() => [h("button", {}, "보내기")])'
  ].join('\n')
  const written = [
    ['wait', 3000],
    ['say', `<view title="회의 시간">\n<script>\n${script}\n`],
    ['wait', 3000],
    ['say', '</script>\n</view>'],
    ['say', '만들었어요.']
  ]
  const drawn = sketch(
    '회의 시간',
    '- 요일: 월요일부터 금요일까지',
    '- 시간：오전과 오후',
    '10:30에 닫히는 보내기 단추'
  )
  const speak = page.getByRole('textbox', { name: /에게 말하기/ })
  await speak.fill(
    JSON.stringify([
      ['say', '바로 할게요.'],
      ['quiet', ['make', { title: '회의 시간', kind: 'view' }]],
      ['desk', { '회의 시간': written }],
      ['say', drawn],
      ['say', '…']
    ])
  )
  await speak.press('Enter')

  await button(/회의 시간.*만드는 중/).tap()
  const parts = paper.locator('.parts li')
  const known = ['요일월요일부터 금요일까지', '시간오전과 오후', '10:30에 닫히는 보내기 단추']
  await expect(parts).toHaveText(known)
  await picture(page, '6-view-sketch')
  await seen.until('the source', ({ type, text }) => type === 'laid' && text.includes('secretSource'))
  // What the watcher has seen reaches the phone a moment later.
  await page.waitForTimeout(500)
  await expect(parts).toHaveText(known)
  await expect(paper).not.toContainText('secretSource')

  // Nobody is at the PC to look at how it turned out, so it takes a while to be laid down.
  await expect(send).toBeVisible({ timeout: 25000 })
  await expect(paper).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('secretSource')
  await picture(page, '6-view-finished')

  // The link in what she says about it leads to the view, not to its source.
  await button('닫기').tap()
  await page
    .locator('.words .results')
    .getByRole('button', { name: /회의 시간/ })
    .tap()
  await expect(send).toBeVisible()
  await expect(page.locator('body')).not.toContainText('secretSource')
})

test(
  'what is stopped says so on its page, which closes with one touch',
  { timeout: 60000 },
  async (t) => {
    const { aibo, button, tell, sheet, paper } = await scene(t, {
      '인수인계 써 줘': begin('결제 인수인계')
    })
    await tell('인수인계 써 줘')
    await aibo.desk('결제 인수인계')
    await button(/결제 인수인계.*만드는 중/).tap()
    await button('“결제 인수인계” 멈추기').tap()
    await expect(paper.getByRole('status')).toHaveText('멈췄어요.')
    await button('닫기').tap()
    await expect(sheet).toHaveCount(0)
  }
)

test('an answer brings no line', { timeout: 60000 }, async (t) => {
  const { tell, words, lines } = await scene(t, { '지금 뭐 해': ['쉬고 있었어요.'] })
  await tell('지금 뭐 해')
  await expect(words).toContainText('쉬고 있었어요.')
  await expect(words.locator('.doing')).toHaveCount(0)
  await expect(lines).toHaveCount(0)
})

test(
  'L1, L10: the talk goes on, and what is said about it goes into the same one',
  { timeout: 60000 },
  async (t) => {
    const { aibo, tell, words, lines } = await scene(t, {
      '인수인계 써 줘': begin('결제 인수인계'),
      '점심 뭐 먹지': ['국수 어때요.'],
      '민수만 보게 써 줘': ['네, 바꿀게요.', call('tell', { title: '결제 인수인계' }), '…']
    })
    await tell('인수인계 써 줘')
    const first = await aibo.desk('결제 인수인계')
    first.write('<document title="결제 인수인계">\n## 지금 상황\n\n')
    await expect(lines).toContainText('지금 상황')

    await tell('점심 뭐 먹지')
    await expect(words).toContainText('국수 어때요.')
    await expect(lines).toContainText('결제 인수인계')

    await tell('민수만 보게 써 줘')
    const again = await aibo.desk('결제 인수인계')
    assert.match(again.input, /민수만 보게 써 줘/)
    await expect(words).toContainText('네, 바꿀게요.')
    await expect(lines).toHaveCount(1)
  }
)

test(
  'L2: one of two is stopped with its own button, and then everything',
  { timeout: 60000 },
  async (t) => {
    const it = await scene(t, {
      '첫 번째 써 줘': begin('첫 번째 문서'),
      '두 번째 써 줘': begin('두 번째 문서'),
      '세 번째 써 줘': begin('세 번째 문서'),
      '기다려 봐': ['hold']
    })
    const { aibo, page, button, tell, words, lines } = it
    await tell('첫 번째 써 줘')
    await aibo.desk('첫 번째 문서')
    await tell('두 번째 써 줘')
    await aibo.desk('두 번째 문서')
    await expect(lines).toHaveCount(2)
    await picture(page, '2-two-lines')
    await tell('세 번째 써 줘')
    await aibo.desk('세 번째 문서')
    // More than two are one line that opens all of them.
    await expect(lines).toHaveCount(2)
    await button('1개 더 보기').tap()
    await expect(lines).toHaveCount(3)
    await button('작게 보기').tap()
    await expect(lines).toHaveCount(2)
    await button('1개 더 보기').tap()

    await button('“첫 번째 문서” 멈추기').tap()
    await expect(lines).toHaveCount(2)
    await expect(words).not.toContainText('첫 번째 문서')
    await expect(lines.filter({ hasText: '두 번째 문서' })).toHaveCount(1)

    // The button of a request stops all of it.
    await tell('기다려 봐')
    await button('그만').tap()
    await expect(lines).toHaveCount(0)
  }
)

test(
  'a question of whoever makes something is answered with a touch while the talk goes on',
  { timeout: 60000 },
  async (t) => {
    const { aibo, page, button, tell, words, lines, owner, base, project } = await scene(t, {
      '인수인계 써 줘': begin('결제 인수인계'),
      '점심 뭐 먹지': ['국수 어때요.']
    })
    await tell('인수인계 써 줘')
    const desk = await aibo.desk('결제 인수인계')
    desk.use('ask', { question: '누가 읽어요?', choices: ['민수', '모두'] })
    const card = words.locator('.ask')
    await expect(card).toContainText('누가 읽어요?')
    await expect(card).toContainText('결제 인수인계')
    await expect(lines).toHaveCount(1)
    await picture(page, '7-question')

    // It is not the request that asks, so these words are not taken as the answer.
    await tell('점심 뭐 먹지')
    await expect(words).toContainText('국수 어때요.')
    await expect(card).toBeVisible()
    assert.deepEqual(aibo.heard.at(-1), '점심 뭐 먹지')

    await button('민수').tap()
    await expect(card).toHaveCount(0)
    const next = await aibo.desk('결제 인수인계')
    assert.match(JSON.stringify(next.messages), /민수/)

    // What it wants to read is asked in the same place, and the talk is still seen.
    const room = await owner.api(base + '/channels', 'POST', {
      name: '연봉',
      kind: 'private',
      projectId: project.split('/').at(-1)
    })
    await owner.api(base + '/channels/' + room.id + '/messages', 'POST', {
      clientMsgId: randomUUID(),
      contentMd: '7%'
    })
    next.use('read', { things: ['#연봉'] })
    await expect(card).toContainText('#연봉')
    await expect(words).toContainText('국수 어때요.')
    await card.getByRole('button', { name: '이번만' }).tap()
    await expect(card).toHaveCount(0)
  }
)

test('after the line was down only what is still going on is there', { timeout: 60000 }, async (t) => {
  const it = await scene(t, {
    '첫 번째 써 줘': begin('첫 번째 문서'),
    '두 번째 써 줘': begin('두 번째 문서')
  })
  const { aibo, button, tell, lines, line, owner, project, paper, sheet } = it
  const seen = await watching(t, it)
  await tell('첫 번째 써 줘')
  const first = await aibo.desk('첫 번째 문서')
  await tell('두 번째 써 줘')
  await aibo.desk('두 번째 문서')
  await expect(lines).toHaveCount(2)
  await button(/첫 번째 문서.*만드는 중/).tap()
  await expect(paper.getByRole('heading', { level: 1 })).toHaveText('첫 번째 문서')
  // What shows written words is loaded when they first show. The line is cut only after that.
  first.write('<document title="첫 번째 문서">\n## 지금 상황\n\n첫 줄\n')
  await expect(paper.locator('.md')).toContainText('첫 줄')

  line.reach(false)
  // Meanwhile somebody stops the first one elsewhere.
  const { id } = await seen.making('첫 번째 문서')
  await owner.api(project + '/companion', 'POST', { action: 'stop', id })
  await seen.making('첫 번째 문서', ({ state }) => state === 'stopped')
  line.reach(true)
  // The page of what is gone closes by itself, and only the other one is left.
  // The phone comes back by itself, a little later with every try.
  await expect(sheet).toHaveCount(0, { timeout: 15000 })
  await expect(lines).toHaveText([/두 번째 문서/])
})

test('it is told once when it is finished, and the link opens it', { timeout: 60000 }, async (t) => {
  const { aibo, page, button, tell, words, lines, paper } = await scene(t, {
    '인수인계 써 줘': begin('결제 인수인계')
  })
  await tell('인수인계 써 줘')
  const desk = await aibo.desk('결제 인수인계')
  desk.write('<document title="결제 인수인계">\n결제 담당은 민수예요.\n</document>\n')
  desk.done('다 썼어요.')
  await expect(words).toContainText('다 썼어요.')
  await expect(lines).toHaveCount(0)
  const link = words.locator('.results').getByRole('button', { name: /결제 인수인계/ })
  await expect(link).toBeVisible()
  await picture(page, '8-told')
  await link.tap()
  await expect(paper).toContainText('결제 담당은 민수예요.')

  await page.reload()
  await page.waitForTimeout(1500)
  await button('아이보').tap()
  await expect(words).not.toContainText('다 썼어요.')
})

test(
  'V3: what I want to see as soon as it is there opens by itself, unless I am reading something',
  { timeout: 60000 },
  async (t) => {
    const it = await scene(t, {
      '점검할 일 나눠 줘. 다 되면 보여 줘': begin('배포 점검', 'issues'),
      '문서도 봐 줘. 다 되면 보여 줘': begin('문서 점검', 'issues')
    })
    const { aibo, button, tell, words, sheet, owner, project } = it
    await owner.api(project + '/issues', 'POST', { title: '점검표 만들기' })
    const issue = sheet.getByText('점검표 만들기').first()
    /** Whoever makes it opens the issue before the last words. */
    async function finish(title) {
      const desk = await aibo.desk(title)
      desk.use('open', { thing: 'DR-1' })
      return () => aibo.desk(title).then((last) => last.done(title + '을 끝냈어요.'))
    }
    await tell('점검할 일 나눠 줘. 다 되면 보여 줘')
    const first = await finish('배포 점검')
    await expect(sheet).toHaveCount(0)
    await first()
    await expect(issue).toBeVisible()

    await button('아이보').tap()
    await expect(sheet).toHaveCount(0)
    await tell('문서도 봐 줘. 다 되면 보여 줘')
    const second = await finish('문서 점검')
    await button('프로젝트').tap()
    await expect(sheet).toHaveCount(1)
    await second()
    await expect(words).toContainText('문서 점검을 끝냈어요.')
    await expect(issue).toHaveCount(0)
    await words
      .locator('.results')
      .getByRole('button', { name: /점검표 만들기/ })
      .tap()
    await expect(issue).toBeVisible()
  }
)

test(
  'what was finished in another project waits under “Today” and is told there',
  { timeout: 60000 },
  async (t) => {
    const { aibo, page, button, tell, words, sheet, owner, base } = await scene(t, {
      '인수인계 써 줘': begin('결제 인수인계')
    })
    await owner.api(base + '/projects', 'POST', { name: '산책길', keyPrefix: 'SN' })
    await tell('인수인계 써 줘')
    const desk = await aibo.desk('결제 인수인계')
    await page.reload()
    await button(/메뉴 열기/).tap()
    await sheet.getByRole('radio', { name: '산책길' }).tap()
    await expect(button('산책길, 메뉴 열기')).toBeVisible()
    desk.write('<document title="결제 인수인계">\n결제 담당은 민수예요.\n</document>\n')
    desk.done('다 썼어요.')
    await button(/^오늘/).tap()
    const row = sheet.getByRole('button', { name: /드래곤.*결과 보기/ })
    await expect(row).toBeVisible()
    await picture(page, '9-today')
    await row.tap()
    await expect(button('드래곤, 메뉴 열기')).toBeVisible()
    await expect(words).toContainText('다 썼어요.')
    await button(/^오늘/).tap()
    await expect(sheet.getByRole('button', { name: /결과 보기/ })).toHaveCount(0)
  }
)
