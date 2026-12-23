import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { checkShell, desktop } from './fixture.mjs'

test('T3.2 · open a saved agent report, navigate, copy and download the exact source', async (t) => {
  const name = '주간 검토.md'
  const text = [
    '# 검토 결과',
    '',
    '## **실적** 요약',
    '',
    '| 이름 | 횟수 |',
    '| :--- | ---: |',
    '| 연습 | 9 |',
    '',
    '> **변경** 사항',
    '',
    '3. 진행',
    '4. 중지',
    '',
    '- 준비',
    '  - 시작',
    '',
    '```js',
    'const value = "<img>"',
    '```',
    '',
    '<script>window.injected = true</script>',
    '<img src="https://leak.invalid/a">',
    '![사진](https://leak.invalid/b)',
    '[링크](javascript:alert%281%29) [파일](file:///tmp/test) [자료](data:text/html,test)',
    '[출처](https://example.invalid/text)',
    '',
    '경로/'.repeat(140),
    '',
    '### 결과',
    '마지막 항목',
    ''
  ].join('\n')
  /** @type {import('../../../apps/core/src/assistant/toolkit.ts').Call[]} */
  const steps = [{ name: 'artifact', args: { kind: 'document', title: name, body: text } }]
  /** @type {import('../../../apps/core/src/assistant/brain-tools.ts').Planner} */
  const planner = async () => steps.shift()
  const companion = assistant({}, async () => null, planner)
  const { page, api, id, root, active, button, field, response, tab } = await desktop(t, undefined, {
    companion
  })
  await api(root + '/instructions', {
    id: randomUUID(),
    projectId: id,
    prompt: '“' + name + '” 보고서를 만들어 줘\n```md\n' + text + '\n```'
  })
  assert.equal(steps.length, 0)
  const cards = await api(root + '/board')
  assert.equal(cards.length, 1)
  const [card] = cards
  assert.equal(card.cardType, 'artifact')
  assert.equal(card.payload.title, name)
  assert.equal(card.payload.artifactType, 'document')
  assert.equal(card.payload.text, text)
  const preview = active.getByRole('article', { name }).getByRole('button', { name: /미리보기/ })
  await response(root + '/tabs', () => preview.press('Enter'), 'PUT')
  const report = active.locator('article[data-report="' + card.id + '"]')
  await report.waitFor()
  assert.equal(await report.locator('h1').textContent(), '검토 결과')
  assert.deepEqual(await report.getByRole('columnheader').allTextContents(), ['이름', '횟수'])
  assert.equal(await report.locator('tbody td').last().textContent(), '9')
  assert.equal(await report.locator('ol').getAttribute('start'), '3')
  assert.equal(await report.locator('ul ul li').textContent(), '시작')
  assert.equal(await report.locator('blockquote strong').textContent(), '변경')
  assert.equal(await report.locator('pre code').textContent(), 'const value = "<img>"')
  assert.equal(await report.locator('img,script,iframe,object').count(), 0)
  assert.equal(await page.evaluate(() => window.injected), undefined)
  assert.deepEqual(await report.locator('a').evaluateAll((links) => links.map((link) => link.href)), [
    'https://example.invalid/text'
  ])

  await page.setViewportSize({ width: 600, height: 400 })
  const toc = button('목차')
  await toc.press('Enter')
  const search = field('제목 찾기')
  await search.fill('없는 제목')
  await page.getByText('일치하는 제목이 없어요.').waitFor()
  await search.fill('결과')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  assert.equal(await report.locator('h3').evaluate((el) => el === document.activeElement), true)
  assert(
    await report.evaluate(
      (el) => el.scrollTop > 0 && el.clientHeight > 40 && el.scrollWidth === el.clientWidth
    )
  )
  await toc.click()
  await button('실적 요약').click()
  assert(await report.locator('h2').evaluate((el) => el === document.activeElement))
  await report.evaluate((el) =>
    el.dispatchEvent(new CustomEvent('aibo:report-heading', { detail: { heading: '검토 결과' } }))
  )
  assert(
    await report
      .locator('h1')
      .evaluate((el) => el === document.activeElement && el.getAnimations().length > 0)
  )
  await response(root + '/tabs', () => button('변경점 보기').click(), 'PUT')
  await active.locator('.d-changes').waitFor()
  await response(root + '/tabs', () => button('변경점 보기').press('Enter'), 'PUT')
  await report.waitFor()
  const [download] = await Promise.all([page.waitForEvent('download'), button('.md 저장').click()])
  assert.equal(download.suggestedFilename(), name)
  assert((await readFile(await download.path())).equals(Buffer.from(text)))

  // Use a browser-local clipboard double so this cannot overwrite the user's clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value) => {
          if (!window.copyAllowed) throw Error()
          window.copied = value
        }
      }
    })
  })
  const copy = button('마크다운 복사')
  await copy.click()
  const manual = field('마크다운 직접 복사')
  assert.equal(await manual.inputValue(), text)
  assert(await manual.evaluate((el) => el.selectionStart === 0 && el.selectionEnd === el.value.length))
  await manual.press('Escape')
  assert(await copy.evaluate((el) => el === document.activeElement))
  await page.evaluate(() => {
    window.copyAllowed = true
  })
  await copy.press('Enter')
  assert.equal(await page.evaluate(() => window.copied), text)
  await page.setViewportSize({ width: 1366, height: 820 })
  await response(root + '/tabs', () => tab('보드').click(), 'PUT')
  await response(root + '/tabs', () => tab(name).click(), 'PUT')
  await page.reload()
  await report.locator('h1').waitFor()
  await checkShell(page)
})

test('T3.3 · uploaded Markdown retries and editable material keeps a draft across preview', async (t) => {
  const { page, active, response, root, button, tab, field, note, api } = await desktop(t)
  const file = { name: '자료.md', mimeType: 'text/markdown', buffer: Buffer.from('# 자료\n\n본문') }
  const upload = await response(root + '/files', () => active.locator('.d-board').drop({ files: file }))
  const path = root + '/files/' + (await upload.json()).id
  await page.route('**' + path, (route) => route.fulfill({ status: 503 }), { times: 1 })
  const open = (name) =>
    active.getByRole('article', { name }).getByRole('button', { name: /열기/ }).click()
  await open(file.name)
  await button('다시 시도').waitFor()
  await response(path, () => button('다시 시도').click(), 'GET')
  const viewer = active.locator('.d-view:visible')
  await viewer.locator('[data-report] h1').waitFor()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    viewer.getByRole('link', { name: '다운로드' }).click()
  ])
  assert((await readFile(await download.path())).equals(file.buffer))
  await response(root + '/tabs', () => tab('보드').click(), 'PUT')
  const card = await note('회의', '## 일정')
  await open('회의')
  const draft = '## 변경된 일정\n\n- **내일**'
  await field('노트 편집').fill(draft)
  await viewer.getByRole('button', { name: '미리보기' }).press('Enter')
  assert.equal(await viewer.locator('li strong').textContent(), '내일')
  await viewer.getByRole('button', { name: '편집', exact: true }).click()
  assert.equal(await field('노트 편집').inputValue(), draft)
  assert.equal((await api(root + '/board')).find((c) => c.id === card.id).payload.text, '## 일정')
  await response(
    root + '/board/' + card.id,
    () => viewer.getByRole('button', { name: '저장', exact: true }).click(),
    'PUT'
  )
  assert.equal((await api(root + '/board')).find((c) => c.id === card.id).payload.text, draft)
})
