import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'
import { build } from 'vite'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, readFile, rm, truncate, writeFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import * as Y from 'yjs'
import { compose, print, parse, seed, transcript } from '../../../apps/core/src/desk/markdown.ts'

const origin = 'http://127.0.0.1'
const text = (p: Page) => p.evaluate(() => window.editorFixture.handle.snapshot().plainText)
const snapshot = (p: Page) => p.evaluate(() => Array.from(window.editorFixture.handle.snapshot().data))
const apply = (p: Page, bytes: number[]) =>
  p.evaluate((data) => window.editorFixture.handle.apply(Uint8Array.from(data)), bytes)
const inspect = (p: Page) => p.evaluate(() => window.editorFixture.inspect())
const changes = (p: Page) => p.evaluate(() => window.editorFixture.changes)
const button = (p: Page, name: string) =>
  p.locator('.aibo-tools').getByRole('button', { name, exact: true })
const markdown = (p: Page) => p.evaluate(() => window.editorFixture.handle.markdown!())
const elements = (p: Page) =>
  p.locator('main editor-host').evaluate((el) =>
    (
      el as HTMLElement & {
        store: { getBlocksByFlavour(name: string): { model: { elementModels: { type: string }[] } }[] }
      }
    ).store
      .getBlocksByFlavour('affine:surface')[0]
      .model.elementModels.map((model) => model.type)
  )
async function capture(p: Page, name: string) {
  if (process.env.AIBO_EDITOR_QA)
    await p.screenshot({ path: join(process.env.AIBO_EDITOR_QA, name + '.png') })
}
async function drag(p: Page, x: number, y: number, endX: number, endY: number) {
  await p.mouse.move(x, y, { steps: 10 })
  await p.mouse.down()
  await p.mouse.move(endX, endY, { steps: 18 })
  await p.mouse.up()
  await p.waitForTimeout(180)
}
async function upload(p: Page, label: string, name: string, mimeType: string, buffer: Buffer) {
  const chooser = p.waitForEvent('filechooser')
  await button(p, label).click()
  await (await chooser).setFiles({ name, mimeType, buffer })
}
async function slash(p: Page, command: string) {
  await p.keyboard.type('/' + command, { delay: 55 })
  await p.locator('affine-slash-menu').waitFor({ state: 'attached' })
  await p.waitForTimeout(130)
  await p.keyboard.press('Enter')
  await p.locator('affine-slash-menu').waitFor({ state: 'detached' })
  await p.waitForTimeout(150)
}

test('AFFiNE 문서 · 브라우저 프로덕션 번들', async (t) => {
  const result = await build({
    configFile: false,
    logLevel: 'error',
    root: fileURLToPath(new URL('.', import.meta.url)),
    build: {
      write: false,
      target: 'es2022',
      rollupOptions: { input: fileURLToPath(new URL('editor.html', import.meta.url)) }
    }
  })
  if (Array.isArray(result) || !('output' in result)) throw Error('Expected one build')
  const assets = new Map(result.output.map((item) => ['/' + item.fileName, item]))
  const browser = await chromium.launch({
    headless: true,
    args: ['--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader'],
    executablePath: process.env.CHROMIUM_PATH
  })
  t.after(() => browser.close())

  async function fixture(t: TestContext, query = '', width = 1366, height = 768) {
    const context = await browser.newContext({ viewport: { width, height }, locale: 'ko-KR' })
    const page = await context.newPage()
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().slice(0, 250))
    })
    page.on('dialog', (d) => {
      errors.push('Unexpected dialog')
      void d.dismiss()
    })
    page.setDefaultTimeout(6000)
    // Only serve this build. No live project, accounts, network, or remote assets.
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url())
      const item = url.origin === origin ? assets.get(url.pathname) : undefined
      if (!item) {
        errors.push('Unexpected request ' + url.pathname.slice(0, 100))
        return route.abort()
      }
      if (item.type === 'chunk')
        return route.fulfill({ contentType: 'text/javascript', body: item.code })
      return route.fulfill({
        contentType: url.pathname.endsWith('.css') ? 'text/css' : 'text/html',
        body: typeof item.source === 'string' ? item.source : Buffer.from(item.source)
      })
    })
    t.after(async () => {
      try {
        errors.push(...(await page.evaluate(() => window.editorFixture?.errors.map(String) ?? [])))
        assert.deepEqual(errors, [])
      } finally {
        await context.close()
      }
    })
    await page.goto(origin + '/editor.html?' + query)
    await page.waitForFunction(() => !!window.editorFixture?.handle)
    await page.locator('main .inline-editor').first().waitFor()
    await page.waitForTimeout(160)
    assert.equal(await changes(page), 0)
    assert.equal(
      await page.getByRole('button', { name: /산출물 만들기|새 세션|카드 꽂기|보드 편집/ }).count(),
      0
    )
    return page
  }
  await t.test('기존 보드와 공존 · 제목과 목록 · 포인터 서식 · 링크와 목차', async (t) => {
    const p = await fixture(t, 'board', 1920, 1080)
    assert.equal(await p.locator('aside article').count(), 1)
    const k = p.keyboard
    await p.locator('affine-paragraph').first().click()
    await p.waitForTimeout(160)
    await k.type('# ', { delay: 65 })
    await k.insertText('회의 일정')
    await k.press('Enter')
    await p.waitForTimeout(180)
    await k.type('- ', { delay: 65 })
    await k.insertText('자료 정리')
    await p.waitForTimeout(180)
    await k.press('Shift+Home')
    await p.waitForTimeout(150)
    await button(p, '굵게').click()
    await p.waitForTimeout(160)
    assert.match(await markdown(p), /# 회의 일정\s+\* \*\*자료 정리\*\*/)
    await p.locator('affine-paragraph').first().click()
    await k.press('End')
    await k.press('Shift+Home')
    await p.waitForTimeout(150)
    await k.press('Control+k')
    await p.getByPlaceholder('링크 입력 또는 붙여넣기').fill('https://example.org/agenda')
    await k.press('Enter')
    await p.waitForTimeout(200)
    assert.match(await markdown(p), /https:\/\/example.org\/agenda/)
    await button(p, '목차').click()
    await p.locator('affine-outline-panel').waitFor()
    await capture(p, '1920-page-board')
    await p.evaluate(() => window.editorFixture.handle.destroy())
    assert.equal(await p.locator('editor-host').count(), 1)
    assert.equal(await p.locator('aside article').count(), 1)
  })
  await t.test('블록 이동 · 아래에 추가 · 실행 취소와 다시 실행 · 슬래시 메뉴 닫기', async (t) => {
    const p = await fixture(t, 'text=처음%0A다음%0A끝')
    const first = p.locator('affine-paragraph').first()
    await first.hover()
    const handle = p.locator('.affine-drag-handle-container').first()
    await handle.waitFor()
    const anchor = (await handle.boundingBox())!
    const last = (await p.locator('affine-paragraph').last().boundingBox())!
    await drag(p, anchor.x + 7, anchor.y + 15, last.x + 52, last.y + last.height - 6)
    assert.equal((await text(p)).trim(), '다음\n끝\n처음')
    await button(p, '실행 취소').click()
    assert.equal((await text(p)).trim(), '처음\n다음\n끝')
    await button(p, '다시 실행').click()
    assert.equal((await text(p)).trim(), '다음\n끝\n처음')
    await first.hover()
    await p.getByRole('button', { name: '아래에 문단 추가' }).click()
    await p.waitForTimeout(180)
    await p.keyboard.insertText('추가')
    await p.waitForTimeout(150)
    assert.equal((await text(p)).trim(), '다음\n추가\n끝\n처음')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(150)
    await p.keyboard.type('/')
    await p.locator('affine-slash-menu').waitFor({ state: 'attached' })
    await p.waitForTimeout(160)
    await capture(p, '1366-slash')
    await p.evaluate(() => {
      window.editorFixture.handle.destroy()
      window.editorFixture.handle.destroy()
    })
    assert.equal(await p.locator('editor-host,affine-slash-menu,.aibo-document').count(), 0)
  })
  await t.test('표 셀 편집 · 코드 블록 · HTML과 Markdown', async (t) => {
    const p = await fixture(t, 'text=담당자%0A코드')
    const k = p.keyboard
    await p.locator('affine-paragraph').first().click()
    await p.waitForTimeout(180)
    await k.press('End')
    await p.waitForTimeout(90)
    await k.press('Enter')
    await p.waitForTimeout(200)
    await slash(p, 'table')
    const cells = p.locator('affine-table .inline-editor')
    await p.waitForTimeout(200)
    await cells.first().click()
    await p.waitForFunction(() => !!document.activeElement?.closest('affine-table'))
    await k.insertText('업무')
    await p.waitForTimeout(160)
    await capture(p, '1366-table-cell')
    await p.waitForFunction(() => window.editorFixture.handle.snapshot().plainText.includes('업무'))
    await cells.nth(1).click()
    await p.waitForTimeout(160)
    await k.insertText('기한')
    await p.waitForFunction(() => window.editorFixture.handle.snapshot().plainText.includes('기한'))
    await p.locator('affine-paragraph').last().click()
    await p.waitForTimeout(180)
    await k.press('End')
    await p.waitForTimeout(90)
    await k.press('Enter')
    await p.waitForTimeout(180)
    await slash(p, 'code')
    await k.insertText('print(3)')
    await p.waitForTimeout(200)
    assert.match(await text(p), /업무\t기한/)
    assert.match(await markdown(p), /print\(3\)/)
    assert.match(await p.evaluate(() => window.editorFixture.handle.html!()), /<table/)
    await capture(p, '1366-page-table-code')
  })
  await t.test('페이지와 같은 노트 · 도형과 연결선 · 펜 · 프레임 발표 · 확대 · 복제본', async (t) => {
    const p = await fixture(t, 'text=계획')
    const k = p.keyboard
    await p.locator('#edgeless').click()
    await p.locator('affine-edgeless-note').first().waitFor()
    await p.waitForTimeout(400)
    assert.equal(await changes(p), 0)
    await p.locator('affine-edgeless-note').first().dblclick()
    await p.waitForTimeout(180)
    await k.press('End')
    await k.insertText(' 공유')
    await p.mouse.click(130, 330)
    await p.locator('edgeless-shape-tool-button').click()
    await p.waitForTimeout(160)
    await drag(p, 180, 180, 315, 254)
    assert.deepEqual(await elements(p), ['shape'])
    await k.press('c')
    await p.waitForTimeout(130)
    await drag(p, 310, 220, 400, 254)
    await k.press('p')
    await p.waitForTimeout(130)
    await drag(p, 180, 455, 300, 420)
    const drawn = ['brush', 'connector', 'shape']
    assert.deepEqual((await elements(p)).sort(), drawn)
    await k.press('f')
    await p.waitForTimeout(140)
    await drag(p, 110, 150, 443, 520)
    await k.press('n')
    await p.mouse.click(882, 279)
    await p.waitForTimeout(240)
    await k.insertText('두 번째 메모')
    await p.waitForTimeout(240)
    assert.match(await text(p), /두 번째 메모/)
    await capture(p, '1366-edgeless')
    await button(p, '프레임').click()
    await p.locator('affine-frame-panel').waitFor()
    await button(p, '발표').click()
    await p.waitForFunction(() => document.fullscreenElement !== null)
    await p.waitForTimeout(550)
    await capture(p, '1366-presentation')
    await k.press('Escape')
    await p.waitForFunction(() => !document.fullscreenElement)
    const zoom = p.locator('.zoom-percent')
    const old = await zoom.textContent()
    await p.locator('edgeless-zoom-toolbar edgeless-tool-icon-button').nth(2).click()
    await p.waitForTimeout(320)
    assert.notEqual(await zoom.textContent(), old)
    await k.press('Alt+s')
    await p.locator('affine-page-root').waitFor()
    assert.match(await p.locator('main').innerText(), /계획 공유/)
    assert.doesNotMatch(await p.locator('main').innerText(), /두 번째 메모/)
    await p.evaluate(() =>
      window.editorFixture.start({
        id: 'copy',
        snapshot: window.editorFixture.handle.snapshot().data,
        mode: 'edgeless'
      })
    )
    await p.waitForTimeout(400)
    assert.equal(await changes(p), 0)
    assert.deepEqual((await elements(p)).sort(), drawn)
    assert.match(await text(p), /두 번째 메모/)
  })

  await t.test('동시 편집 병합 · 원격 변경 재전송 방지 · 읽기 전용 · 작은 화면', async (t) => {
    const a = await fixture(t, 'text=기록')
    const b = await fixture(t, 'text=기록&canvas')
    await a.evaluate(() => window.editorFixture.handle.insertText('초안'))
    await b.evaluate(() => window.editorFixture.handle.insertText('의견'))
    const [left, right] = await Promise.all([snapshot(a), snapshot(b)])
    const before = [await changes(a), await changes(b)]
    assert.ok(before.every((x) => x > 0))
    await apply(a, right)
    await apply(b, left)
    await apply(b, left)
    await b.waitForTimeout(350)
    assert.equal(await text(a), await text(b))
    assert.match(await text(b), /초안/)
    assert.match(await text(a), /의견/)
    assert.deepEqual([await changes(a), await changes(b)], before)
    await assert.rejects(apply(a, [42, 19, 9]))
    const broken = new Y.Doc()
    Y.applyUpdate(broken, Uint8Array.from(left))
    const note = broken.getMap<Y.Map<Y.Array<string>>>('blocks').get('note')!
    note.get('sys:children')!.push(['note'])
    await assert.rejects(apply(a, Array.from(Y.encodeStateAsUpdate(broken))))
    broken.destroy()
    const invalidId = new Y.Doc()
    Y.applyUpdate(invalidId, Uint8Array.from(left))
    const invalid = new Y.Map<unknown>()
    const id = 'bad"><style>'
    invalid.set('sys:id', id)
    invalid.set('sys:flavour', 'affine:paragraph')
    invalid.set('sys:children', new Y.Array())
    invalidId.getMap('blocks').set(id, invalid)
    await assert.rejects(apply(a, Array.from(Y.encodeStateAsUpdate(invalidId))), /블록/)
    invalidId.destroy()
    assert.equal(await text(a), await text(b))
    const reader = await fixture(t, 'readonly&text=기록', 390, 844)
    await capture(reader, '390-page-single')
    await apply(reader, await snapshot(a))
    await reader.evaluate(() => window.editorFixture.handle.insertText('차단'))
    assert.equal(await reader.locator('main [contenteditable=true],.aibo-tools button').count(), 0)
    await reader.locator('affine-paragraph').first().click()
    await reader.keyboard.type('test')
    await reader.locator('#edgeless').click()
    await reader.locator('affine-edgeless-note').first().waitFor()
    await reader.mouse.click(20, 240)
    await reader.keyboard.press('s')
    await drag(reader, 50, 224, 210, 290)
    assert.deepEqual(await elements(reader), [])
    assert.equal(await reader.locator('edgeless-shape-tool-button').count(), 0)
    assert.equal(await reader.locator('.zoom-percent:visible').count(), 0)
    assert.equal(await changes(reader), 0)
    assert.equal(await text(reader), await text(a))
    await capture(reader, '390-edgeless-view')
  })
  await t.test('본문 붙여넣기 · 파일과 이미지 · 저장된 이미지 복원 · 오프라인 내보내기', async (t) => {
    const p = await fixture(t)
    await capture(p, '1366-page-empty')
    await upload(
      p,
      '가져오기',
      '일정.md',
      'text/markdown',
      Buffer.from('# 일정표\n\n**기록** 및 회의\n\n![원격](https://unavailable.invalid/test)')
    )
    await p.locator('affine-paragraph').filter({ hasText: '일정표' }).waitFor()
    assert.match(await markdown(p), /\*\*기록\*\*/)
    await p.locator('affine-paragraph').last().click()
    await p.keyboard.press('End')
    await p.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
    await p.evaluate(() => navigator.clipboard.writeText(' 공유해요'))
    await p.keyboard.press('Control+v')
    await p.waitForFunction(() =>
      window.editorFixture.handle.snapshot().plainText.includes('공유해요')
    )
    const png = await p.locator('body > header').screenshot()
    await upload(p, '이미지', '자료.png', 'image/png', png)
    await p.locator('affine-image').waitFor()
    assert.equal(await p.evaluate(() => window.editorFixture.blobs.size), 1)
    await p.evaluate(() =>
      window.editorFixture.start({ id: 'copy', snapshot: window.editorFixture.handle.snapshot().data })
    )
    await p.waitForFunction(() => window.editorFixture.reads > 0)
    await p.locator('affine-image img').first().waitFor()
    assert.equal(
      await p.evaluate(async () => (await window.editorFixture.handle.exportFile!('markdown')).type),
      'application/zip'
    )
    assert.equal(await changes(p), 0)
    await upload(p, '가져오기', '메모.html', 'text/html', Buffer.from('<h2>결정 사항</h2><p>검토</p>'))
    await p.locator('affine-paragraph').filter({ hasText: '결정 사항' }).waitFor()
    await p.locator('affine-paragraph').last().click()
    await upload(p, '파일 첨부', '기록.txt', 'text/plain', Buffer.from('정리'))
    await p.locator('affine-attachment').first().waitFor()
    assert.equal(await p.evaluate(() => window.editorFixture.blobs.size), 2)
    assert.match(await text(p), /기록.txt/)
    await p.locator('affine-attachment').first().click()
    await p.locator('[aria-label="이름 변경"]').first().click()
    const rename = p.locator('.affine-attachment-rename-container input')
    await rename.fill('취소할 이름')
    await rename.press('Escape')
    await rename.waitFor({ state: 'detached' })
    assert.match(await text(p), /기록\.txt/)
    await p.waitForTimeout(420)
    const openRename = p.locator('[aria-label="이름 변경"]:visible').first()
    if (!(await openRename.count())) await p.locator('affine-attachment').first().click()
    await openRename.click()
    await rename.fill('회의 자료')
    await rename.press('Enter')
    await p.waitForFunction(() =>
      window.editorFixture.handle.snapshot().plainText.includes('회의 자료.txt')
    )
    const download = p.waitForEvent('download')
    await p.locator('[aria-label="다운로드"]').last().click()
    assert.equal((await download).suggestedFilename(), '회의 자료.txt')
    await capture(p, '1366-page-media')
    await p.evaluate(() =>
      window.editorFixture.start({ snapshot: window.editorFixture.handle.snapshot().data })
    )
    await p.locator('affine-image img').first().waitFor()
    // Reproduce the shell's initially hidden mount and pending native caret.
    await suspend(p)
    await resume(p)
    await p
      .locator('affine-attachment')
      .first()
      .evaluate((el) =>
        el.addEventListener(
          'mousedown',
          () => {
            const text = document.querySelector('main affine-paragraph .inline-editor')!
            getSelection()?.collapse(text, 0)
          },
          { once: true }
        )
      )
    await p.locator('affine-attachment').first().click()
    await p.waitForTimeout(330)
    const savedDownload = p.waitForEvent('download')
    await p.locator('[aria-label="다운로드"]:visible').last().click()
    const file = await savedDownload
    assert.equal(file.suggestedFilename(), '회의 자료.txt')
    assert.deepEqual(await readFile(await file.path()), Buffer.from('정리'))
    for (const format of ['markdown', 'html'] as const) {
      const zip = await p.evaluate(
        async (format) =>
          Array.from(
            new Uint8Array(await (await window.editorFixture.handle.exportFile!(format)).arrayBuffer())
          ),
        format
      )
      const entries = unzipSync(Uint8Array.from(zip))
      const image = Object.keys(entries).find(
        (path) => path.startsWith('assets/') && path.endsWith('.png')
      )
      assert.ok(image)
      assert.deepEqual(Buffer.from(entries[image]), png)
      assert.deepEqual(Buffer.from(entries['attachments/회의 자료.txt']), Buffer.from('정리'))
      const body = Buffer.from(entries[format === 'html' ? 'index.html' : 'index.md']).toString()
      assert.ok(body.includes(image))
      assert.ok(body.includes('attachments/' + encodeURIComponent('회의 자료.txt')))
    }
    await p.evaluate(() => {
      const f = window.editorFixture
      for (const [id, blob] of f.blobs) if (blob.type === 'text/plain') f.blobs.delete(id)
      return f.start({ snapshot: f.handle.snapshot().data })
    })
    for (const format of ['markdown', 'html'] as const)
      await assert.rejects(
        p.evaluate((format) => window.editorFixture.handle.exportFile!(format), format),
        /첨부 파일/
      )
  })
  await t.test('로컬 이미지가 포함된 HTML과 일반 텍스트 가져오기 · 파일 크기 제한', async (t) => {
    const p = await fixture(t)
    const image = (await p.locator('body > header').screenshot()).toString('base64')
    await upload(
      p,
      '가져오기',
      '자료.html',
      'text/html',
      Buffer.from(
        '<p>이미지</p><img src="data:image/png;base64,' +
          image +
          '"><img src="https://ref.invalid/image"><img src="/unwanted">'
      )
    )
    await p.locator('affine-image img').first().waitFor()
    assert.equal(await p.locator('affine-image').count(), 1)
    assert.equal(await p.evaluate(() => window.editorFixture.blobs.size), 1)
    await upload(p, '가져오기', 'plain.txt', 'text/plain', Buffer.from('**원본**\n# 제목'))
    await p.locator('affine-paragraph').filter({ hasText: '**원본**' }).waitFor()
    assert.match(await text(p), /\*\*원본\*\*\n# 제목/)
    await p.locator('affine-paragraph').last().click()
    // A real sparse file exercises the browser's file metadata without copying
    // 32 MiB through the Playwright protocol before the size check.
    const directory = await mkdtemp(join(tmpdir(), 'aibo-editor-'))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const big = join(directory, '대용량.txt')
    await writeFile(big, '')
    await truncate(big, 32 * 1024 * 1024 + 1)
    const chooser = p.waitForEvent('filechooser')
    await button(p, '파일 첨부').click()
    await (await chooser).setFiles(big)
    await p
      .locator('.toast-container')
      .getByText(/파일은.+추가할 수 있습니다/)
      .waitFor()
    assert.equal(await p.locator('affine-attachment').count(), 0)
    assert.equal(await p.evaluate(() => window.editorFixture.blobs.size), 1)
  })
  await t.test('호스트 제목을 파일에만 반영하고 채팅 문구와 꺾쇠를 안전하게 내보내기', async (t) => {
    const body = '<팀> **본문** <script>문자열</script>'
    const p = await fixture(t, 'text=' + encodeURIComponent(body))
    const before = await snapshot(p)
    const title = '<민수> "회의" & **기록** </title><img src=x> $&'
    const result = await p.evaluate(async (title) => {
      const h = window.editorFixture.handle
      h.setDocuments!([{ id: 'one', title }])
      const html = await h.html!()
      const doc = new DOMParser().parseFromString(html, 'text/html')
      const md = await h.markdown!()
      const saved = await (await h.exportFile!('html')).text()
      h.setDocuments!([{ id: 'one', title: '새 제목' }])
      return {
        title: doc.title,
        heading: doc.querySelector('h1')?.textContent,
        content: doc.body.textContent,
        unsafe: doc.querySelectorAll('img,script').length,
        same: saved === html,
        md,
        updated: await (await h.exportFile!('markdown')).text()
      }
    }, title)
    assert.equal(result.title, title)
    assert.equal(result.heading, title)
    assert.ok(result.content?.includes(body))
    assert.equal(result.unsafe, 0)
    assert.equal(result.same, true)
    assert.match(result.md, /^# .*민수/)
    assert.doesNotMatch(result.md, /(?:^|[^\\])<(?:img|script|\/title)/)
    assert.match(result.updated, /^# 새 제목/)
    assert.equal(await changes(p), 0)
    assert.deepEqual(await snapshot(p), before)
  })
  await t.test('제목에서 이동 · 문서 참조 · 권한 변경과 테마 · 편집기 다음 보드 로드', async (t) => {
    const p = await fixture(t)
    await p.evaluate(async () => {
      const f = window.editorFixture
      await f.start({
        documents: [{ id: 'two', title: '관련 메모' }],
        onOpenDocument: f.opened.push.bind(f.opened)
      })
      await f.handle.focusStart!('서론')
    })
    await p.waitForTimeout(240)
    await p.keyboard.press('End')
    await p.keyboard.type(' @', { delay: 60 })
    await p.locator('affine-linked-doc-popover').waitFor({ state: 'attached' })
    await p.waitForTimeout(180)
    await p.keyboard.press('Enter')
    await p.getByText('관련 메모', { exact: true }).first().click()
    assert.deepEqual(await p.evaluate(() => window.editorFixture.opened), ['two'])
    assert.deepEqual(await p.evaluate(() => window.editorFixture.handle.references!()), ['two'])
    await p.evaluate(() => {
      window.editorFixture.handle.setDocuments!([])
      document.body.dataset.theme = 'light'
    })
    await p.locator('.aibo-document[data-theme=light]').waitFor()
    await p.getByText('접근할 수 없는 문서').first().click()
    assert.deepEqual(await p.evaluate(() => window.editorFixture.opened), ['two'])
    await p.evaluate(async () => {
      await window.editorFixture.board()
    })
    await p.locator('aside article').waitFor()
    await capture(p, '1366-light-board')
  })
  await t.test('블록 선택과 Enter · 들여쓰기 · 체크 목록과 인라인 키보드 서식', async (t) => {
    const p = await fixture(t, 'text=첫째%0A둘째')
    const k = p.keyboard
    const handle = p.locator('.affine-drag-handle-container').first()
    const select = async () => {
      await p.locator('affine-paragraph').first().hover()
      await handle.click()
      await p.waitForTimeout(180)
    }
    await select()
    await k.press('Escape')
    await p.waitForTimeout(180)
    assert.equal(await text(p), '첫째\n둘째')
    await select()
    await k.press('Enter')
    await p.waitForTimeout(200)
    assert.equal((await text(p)).trim(), '첫째\n\n둘째')
    await k.insertText('세부')
    await k.press('Tab')
    await p.locator('affine-paragraph affine-paragraph').waitFor()
    await p.waitForTimeout(200)
    await k.press('Shift+Tab')
    await p.locator('affine-paragraph affine-paragraph').waitFor({ state: 'detached' })
    assert.equal((await text(p)).trim(), '첫째\n세부\n둘째')
    await p.waitForTimeout(240)
    await k.press('End')
    await p.waitForTimeout(90)
    await k.press('Enter')
    await p.waitForTimeout(180)
    await k.type('[x] ', { delay: 60 })
    await p.waitForTimeout(140)
    await k.insertText('확인')
    await p.locator('.affine-list--checked').waitFor()
    await k.press('Shift+Home')
    await p.waitForTimeout(150)
    for (const [key, label] of [
      ['b', '굵게'],
      ['i', '기울임'],
      ['u', '밑줄'],
      ['e', '인라인 코드']
    ]) {
      for (const pressed of ['true', 'false']) {
        await k.press('Control+' + key)
        await p
          .locator('.aibo-tools button[aria-label="' + label + '"][aria-pressed="' + pressed + '"]')
          .waitFor()
      }
    }
    await p.locator('.affine-list-block__todo-prefix').click()
    await p.locator('.affine-list--checked').waitFor({ state: 'detached' })
    assert.match(await markdown(p), /\[ \] 확인/)
  })
  await t.test('캔버스 노트의 페이지 표시 · 알림에서 실행 취소와 목차 열기', async (t) => {
    const p = await fixture(t, 'canvas&text=처음')
    await p.mouse.click(120, 280)
    await p.keyboard.press('n')
    await p.mouse.click(200, 240)
    await p.waitForTimeout(220)
    await p.keyboard.insertText('준비')
    await p.waitForTimeout(200)
    const select = async () => {
      await p.mouse.click(120, 280)
      await p.waitForTimeout(230)
      const box = (await p.locator('affine-edgeless-note').last().boundingBox())!
      await p.mouse.click(box.x + 40, box.y + 10)
    }
    const show = p.locator('[data-testid=display-in-page]')
    await select()
    await show.click()
    await p.locator('.aibo-notice').getByRole('button', { name: '실행 취소' }).click()
    await p.waitForTimeout(200)
    await select()
    assert.equal(await show.getAttribute('aria-label'), '페이지에 표시')
    await show.click()
    await p.locator('.aibo-notice').getByRole('button', { name: '목차 열기' }).click()
    await p.locator('affine-outline-panel').waitFor()
    await p.waitForTimeout(200)
    await capture(p, '1366-edgeless-outline')
    await p.locator('#page').click()
    await p.locator('affine-paragraph').filter({ hasText: '준비' }).waitFor()
    assert.match(await p.locator('main').innerText(), /처음[\s\S]+준비/)
  })
  await t.test('검색어로 새 문서 연결 · 호스트 생성 콜백', async (t) => {
    const p = await fixture(t)
    await p.evaluate(() =>
      window.editorFixture.start({ documents: [], onCreateDocument: window.editorFixture.create })
    )
    await p.locator('affine-paragraph').first().click()
    await p.waitForTimeout(150)
    await p.keyboard.type('@notes', { delay: 60 })
    await p.locator('affine-linked-doc-popover').waitFor({ state: 'attached' })
    await p.waitForTimeout(200)
    await p.keyboard.press('ArrowDown')
    await p.keyboard.press('Enter')
    await p.waitForFunction(() => window.editorFixture.handle.references!().includes('created'))
    assert.deepEqual(await p.evaluate(() => window.editorFixture.created), [
      { title: 'notes', mode: 'edgeless' }
    ])
  })
  await t.test('두 블록 한꺼번에 들여쓰기와 복귀 · 목록의 오른쪽으로 옮겨 중첩', async (t) => {
    const p = await fixture(t, 'text=상위%0A가%0A나%0A끝')
    const k = p.keyboard
    const rows = p.locator('affine-paragraph')
    const handle = p.locator('.affine-drag-handle-container').first()
    await rows.nth(1).hover()
    await handle.click()
    await p.waitForTimeout(140)
    await k.press('Shift+ArrowDown')
    await p.waitForTimeout(150)
    assert.equal((await inspect(p)).selected.length, 2)
    await k.press('Tab')
    await p.waitForTimeout(160)
    assert.deepEqual((await inspect(p)).notes[0].rows[0].children, ['가', '나'])
    await k.press('Shift+Tab')
    await p.waitForTimeout(160)
    assert.deepEqual(
      (await inspect(p)).notes[0].rows.map((r) => r.text),
      ['상위', '가', '나', '끝']
    )
    await k.press('Escape')
    await p.waitForTimeout(180)
    await rows.first().click({ position: { x: 18, y: 10 } })
    await k.press('Home')
    await k.type('- ', { delay: 60 })
    const list = (await p.locator('affine-list').first().boundingBox())!
    await rows.last().hover()
    const rect = (await handle.boundingBox())!
    await drag(p, rect.x + 8, rect.y + 12, list.x + list.width - 4, list.y + list.height / 2)
    assert.deepEqual((await inspect(p)).notes[0].rows[0].children, ['끝'])
  })
  await t.test('슬래시 키 순환과 하위 메뉴 · 숨긴 탭의 포털과 바로가기 해제 · 재개', async (t) => {
    const p = await fixture(t)
    const k = p.keyboard
    await p.evaluate(() => {
      const field = document.createElement('input')
      field.id = 'other-tab'
      document.querySelector('header')!.append(field)
    })
    const other = p.locator('#other-tab')
    const hide = async () => {
      const before = await changes(p)
      await p.evaluate(() => {
        document.querySelector('main')!.hidden = true
        document.getElementById('other-tab')!.focus()
      })
      await p.locator('main editor-host').waitFor({ state: 'detached' })
      await p.locator('affine-slash-menu').waitFor({ state: 'detached' })
      await p.getByPlaceholder('링크 입력 또는 붙여넣기').waitFor({ state: 'detached' })
      await other.fill('새 탭')
      await k.press('Enter')
      await k.press('Control+b')
      await k.insertText(' 내용')
      assert.equal(await other.inputValue(), '새 탭 내용')
      await p.evaluate(() => {
        document.querySelector('main')!.hidden = false
      })
      await p.locator('main .inline-editor').first().waitFor()
      await p.waitForTimeout(230)
      assert.equal(await changes(p), before)
      assert.ok(await other.evaluate((el) => el === document.activeElement))
    }
    const rows = p.locator('affine-paragraph')
    await rows.first().click()
    await p.waitForTimeout(180)
    await k.type('/')
    const focused = p.locator('.slash-menu-item[hover=true]')
    await focused.first().waitFor({ state: 'attached' })
    assert.equal(await focused.first().getAttribute('text'), '본문')
    await k.press('ArrowUp')
    await p.locator('.slash-menu-item[hover=true][text=삭제]').waitFor({ state: 'attached' })
    await k.press('ArrowDown')
    await p.locator('.slash-menu-item[hover=true][text=본문]').waitFor({ state: 'attached' })
    for (let i = 0; i < 4; i++) await k.press('ArrowDown')
    await k.press('Enter')
    await p.locator('.slash-menu-item[hover=true][text="제목 4"]').waitFor({ state: 'attached' })
    await k.press('Escape')
    await p.locator('affine-slash-menu').waitFor({ state: 'detached' })
    await k.press('Backspace')
    await p.waitForTimeout(140)
    await k.type('/')
    await focused.first().waitFor({ state: 'attached' })
    await hide()
    await rows.first().click()
    await k.press('End')
    await k.insertText('문서')
    await k.press('Shift+Home')
    await p.waitForTimeout(200)
    await k.press('Control+k')
    await p.getByPlaceholder('링크 입력 또는 붙여넣기').waitFor()
    await hide()
    assert.equal(await text(p), '/문서')
    await rows.first().click()
    await k.press('End')
    await k.insertText(' 복귀')
    assert.equal(await text(p), '/문서 복귀')
  })
  await t.test('대괄호로 참조 · 문서 권한 회수 · 코드 블록의 참조 문법 제외', async (t) => {
    const p = await fixture(t)
    const k = p.keyboard
    await p.evaluate(() =>
      window.editorFixture.start({ documents: [{ id: 'other-secret', title: '회의 안건' }] })
    )
    await p.locator('affine-paragraph').first().click()
    await k.type('[[', { delay: 90 })
    await p.locator('affine-linked-doc-popover').waitFor({ state: 'attached' })
    await p.waitForTimeout(190)
    await k.press('Enter')
    await p.getByText('회의 안건', { exact: true }).first().waitFor()
    assert.deepEqual(await p.evaluate(() => window.editorFixture.handle.references!()), ['other-secret'])
    assert.match(await markdown(p), /회의 안건/)
    await k.press('End')
    await k.press('Enter')
    await p.waitForTimeout(190)
    await slash(p, 'code')
    await p.locator('affine-code').first().waitFor()
    await k.type('[[ @', { delay: 80 })
    assert.equal(await p.locator('affine-linked-doc-popover').count(), 0)
    assert.match(await text(p), /\[\[ @/)
    await p.evaluate(() => window.editorFixture.handle.setDocuments!([]))
    for (const file of [
      await markdown(p),
      await p.evaluate(() => window.editorFixture.handle.html!())
    ]) {
      assert.doesNotMatch(file, /other-secret|회의 안건/)
      assert.match(file, /접근할 수 없는 문서/)
    }
  })
  await t.test('비신뢰 문서 가져오기 · 상대 주소, 같은 호스트, 스크립트, 외부 자원 차단', async (t) => {
    const p = await fixture(t)
    await p.locator('affine-paragraph').first().click()
    await p.waitForTimeout(150)
    await p.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
    await p.evaluate(() =>
      navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob(
            [
              '<p><b>공유</b> <a href="../private.md">이동</a></p><img src="/private.img"><iframe src="https://site.invalid/"></iframe>'
            ],
            { type: 'text/html' }
          ),
          'text/plain': new Blob(['대체 텍스트'], { type: 'text/plain' })
        })
      ])
    )
    await p.keyboard.press('Control+v')
    await p.waitForFunction(() => window.editorFixture.handle.snapshot().plainText.includes('공유'))
    assert.match(await markdown(p), /\*\*공유\*\*/)
    assert.doesNotMatch(await markdown(p), /private\.md/)
    const denied = [
      '/api/foo.md',
      '//site.invalid/no',
      'javascript:alert%281%29',
      '../p.md',
      'https://a:b@site.invalid/',
      origin + '/api',
      'test.md',
      'data:text/html,hello',
      'blob:https://ref.invalid/id'
    ]
    const list = denied.map((url, i) => '[문구' + i + '](' + url + ')').join(' ')
    await upload(
      p,
      '가져오기',
      '경로.md',
      'text/markdown',
      Buffer.from(list + ' [정상](https://example.org/docs)')
    )
    await p.getByText('정상', { exact: true }).first().waitFor()
    assert.deepEqual(
      await p
        .locator('main a[href]')
        .evaluateAll((els) => els.map((e) => [e.getAttribute('href'), e.getAttribute('rel')])),
      [['https://example.org/docs', 'noopener noreferrer']]
    )
    await upload(
      p,
      '가져오기',
      '콘텐츠.html',
      'text/html',
      Buffer.from(
        '<p>내용 <a href="/aibo/private">내부</a></p><img src="/asset.png" onerror="alert(1)"><script>alert(1)</script><iframe src="https://ref.invalid"></iframe>'
      )
    )
    await p.locator('affine-paragraph').filter({ hasText: '내부' }).waitFor()
    const result = await p.evaluate(async () => {
      const html = await window.editorFixture.handle.html!()
      const doc = new DOMParser().parseFromString(html, 'text/html')
      return [
        doc.querySelectorAll('img,script,iframe,object,[onerror]').length,
        Array.from(doc.querySelectorAll('a[href]'), (a) => a.getAttribute('href'))
      ]
    })
    assert.deepEqual(result, [0, ['https://example.org/docs']])
    assert.doesNotMatch(
      await markdown(p),
      /site\.invalid|javascript:|aibo\/private|data:text|foo\.md|test\.md/
    )
  })
  await t.test(
    '데이터베이스 표에서 제목과 다중 선택 속성 추가 · 같은 행을 칸반으로 표시 · 재마운트',
    async (t) => {
      const p = await fixture(t)
      const m = p.mouse,
        k = p.keyboard
      await p.locator('affine-paragraph').first().click()
      await p.waitForTimeout(170)
      await slash(p, 'database')
      await p.locator('affine-database').waitFor()
      await p.waitForTimeout(320)
      await m.dblclick(429, 270)
      await p.waitForTimeout(220)
      await k.insertText('기획서')
      await k.press('Enter')
      await p.waitForTimeout(180)
      await m.click(605, 237)
      await p.getByPlaceholder('속성 이름').waitFor()
      await p.waitForTimeout(140)
      await k.insertText('상태')
      await k.press('Enter')
      await p.waitForTimeout(210)
      await m.dblclick(680, 270)
      const tag = p.getByPlaceholder('값 입력…')
      await tag.waitFor()
      await p.waitForTimeout(230)
      await tag.fill('검토')
      await p.waitForTimeout(180)
      await tag.press('Enter')
      await p.waitForFunction(() => window.editorFixture.handle.snapshot().plainText.includes('검토'))
      await p.waitForTimeout(160)
      await k.press('Escape')
      await m.click(100, 567)
      await p.waitForTimeout(180)
      assert.match(await text(p), /상태[\s\S]+기획서[\s\S]+검토/)
      assert.match(await markdown(p), /제목.*상태[\s\S]+기획서.*검토/)
      await capture(p, '1366-database')
      await p.locator('[data-testid=database-add-view-button]').click()
      await p.getByText('칸반 보드', { exact: true }).first().click()
      await p.locator('affine-database').getByText('그룹 없음').first().waitFor()
      await capture(p, '1366-kanban')
      await p.locator('affine-database').getByText('표 보기', { exact: true }).first().click()
      await p.locator('data-view-table-row').first().waitFor()
      await p.evaluate(() =>
        window.editorFixture.start({
          snapshot: window.editorFixture.handle.snapshot().data,
          readOnly: true
        })
      )
      await p.locator('affine-database').getByText('기획서').first().waitFor()
      await p.locator('affine-database').getByText('검토').first().waitFor()
      await m.dblclick(429, 270)
      await k.insertText('거부')
      assert.equal(await changes(p), 0)
      assert.doesNotMatch(await text(p), /거부/)
    }
  )
  await t.test('첨부 실패 후 재시도 · 파일 선택 취소와 숨긴 탭의 미완료 업로드 취소', async (t) => {
    const p = await fixture(t)
    await p.evaluate(() => window.editorFixture.retryFixture())
    await p.locator('affine-paragraph').first().click()
    await p.waitForTimeout(150)
    const choose = p.waitForEvent('filechooser')
    await button(p, '파일 첨부').click()
    await (await choose).element().dispatchEvent('cancel')
    assert.equal(await p.locator('affine-paragraph').count(), 1)
    await upload(p, '파일 첨부', '자료.pdf', 'application/pdf', Buffer.from('pdf'))
    const retry = p.getByRole('button', { name: '다시 시도', exact: true })
    const cancel = p.getByRole('button', { name: '취소', exact: true })
    const attempts = () => p.evaluate(() => window.editorFixture.attempts)
    await retry.waitFor()
    assert.equal(await retry.count(), 1)
    assert.equal(await cancel.count(), 1)
    assert.equal(await attempts(), 1)
    assert.equal(await changes(p), 0)
    await retry.focus()
    await capture(p, '1366-retry')
    await p.keyboard.press('Enter')
    await retry.waitFor({ state: 'hidden' })
    assert.equal(await attempts(), 2)
    await p.locator('affine-attachment').waitFor()
    assert.match(await text(p), /자료\.pdf/)
    await p.evaluate(() => window.editorFixture.handle.focusStart!('다음'))
    await p.waitForTimeout(180)
    await upload(p, '파일 첨부', '실패.txt', 'text/plain', Buffer.from('file'))
    await cancel.click()
    await p.waitForTimeout(3200)
    assert.equal(await attempts(), 3)
    assert.equal(await retry.count(), 0)
    assert.equal(await cancel.count(), 0)
    assert.equal(await p.locator('affine-attachment').count(), 1)
    assert.doesNotMatch(await text(p), /실패\.txt/)
    await upload(p, '파일 첨부', '실패.txt', 'text/plain', Buffer.from('file'))
    await p.locator('.aibo-uploads').getByText('다시 시도').waitFor()
    assert.equal(await attempts(), 4)
    await p.evaluate(() => {
      document.querySelector('main')!.hidden = true
    })
    await p.locator('.aibo-uploads button').first().waitFor({ state: 'detached' })
    assert.doesNotMatch(await text(p), /실패\.txt/)
  })
  async function tool(p: Page, key: string) {
    await p.mouse.click(74, 550)
    await p.waitForTimeout(130)
    await p.keyboard.press(key)
    await p.waitForTimeout(160)
  }
  async function drawFrame(p: Page, x: number, y: number, width = 206, height = 136) {
    await tool(p, 'f')
    await drag(p, x, y, x + width, y + height)
  }
  async function framedShape(p: Page) {
    await tool(p, 's')
    await drag(p, 156, 191, 248, 260)
    await drawFrame(p, 101, 159, 257, 167)
  }
  await t.test('프레임과 포함 도형 이동 · 삭제와 복원 · 그룹 해제 · 페이지 삽입', async (t) => {
    const p = await fixture(t, 'canvas&text=본문')
    await framedShape(p)
    const before = await inspect(p)
    await drag(p, 140, 143, 210, 212)
    const moved = await inspect(p)
    assert.equal(moved.frames.length, 1)
    for (const key of ['frames', 'elements'] as const) {
      const from = before[key][0].rect,
        to = moved[key][0].rect
      assert.deepEqual([to[0] - from[0], to[1] - from[1]], [70, 69])
    }
    await p.keyboard.press('Backspace')
    await p.waitForTimeout(220)
    assert.deepEqual((await inspect(p)).frames, [])
    assert.deepEqual(await elements(p), [])
    await p.keyboard.press('Control+z')
    await p.waitForTimeout(360)
    assert.equal((await inspect(p)).frames.length, 1)
    assert.deepEqual(await elements(p), ['shape'])
    const frame = (await inspect(p)).frames[0]
    await p.mouse.click(frame.rect[0] + 353 + 40, frame.rect[1] + 364 - 16)
    await p.locator('[data-testid=ungroup]:visible').first().click()
    await p.waitForTimeout(200)
    assert.deepEqual((await inspect(p)).frames, [])
    assert.deepEqual(await elements(p), ['shape'])
    await drawFrame(p, 100, 124, 330, 311)
    await p.locator('[data-testid=insert-into-page]:visible').first().click()
    await p.waitForTimeout(220)
    await p.locator('#page').click()
    await p.locator('affine-surface-ref').first().waitFor()
    await capture(p, '1366-frame-page')
    await p.evaluate(() => window.editorFixture.start({ mode: 'edgeless', initialText: '본문' }))
    await p.waitForTimeout(320)
    await framedShape(p)
    await drag(p, 102, 242, 282, 242)
    const shrunk = await inspect(p)
    assert.ok(shrunk.frames[0].rect[0] > shrunk.elements[0].rect[0] + shrunk.elements[0].rect[2])
    await drag(p, 313, 143, 345, 182)
    const after = await inspect(p)
    assert.notDeepEqual(after.frames[0].rect, shrunk.frames[0].rect)
    assert.deepEqual(after.elements[0].rect, shrunk.elements[0].rect)
  })
  await t.test(
    '프레임 목록에서 Shift 다중 선택과 드래그 · 맞춤 · 변경된 순서로 선택한 장부터 발표',
    async (t) => {
      const p = await fixture(t, 'canvas&text=본문', 1920, 1080)
      const k = p.keyboard
      await button(p, '발표').click()
      await p
        .getByText(/프레임을 먼저/)
        .first()
        .waitFor()
      assert.equal(await p.evaluate(() => !!document.fullscreenElement), false)
      await framedShape(p)
      await drawFrame(p, 750, 180)
      await drawFrame(p, 120, 476)
      await button(p, '프레임').click()
      const cards = p.locator('affine-frame-card')
      await cards.nth(2).waitFor()
      await p.waitForTimeout(380)
      await cards.nth(1).click()
      await cards.last().click({ modifiers: ['Shift'] })
      await p.waitForTimeout(200)
      assert.equal(await p.locator('affine-frame-card .frame-card-container.selected').count(), 2)
      const a = (await cards.nth(1).boundingBox())!,
        b = (await cards.first().boundingBox())!
      await drag(p, a.x + 32, a.y + 42, b.x + 38, b.y + 3)
      await p.waitForTimeout(260)
      assert.deepEqual(
        (await cards.allInnerTexts()).map((value) => value.match(/프레임 \d/)?.[0]),
        ['프레임 2', '프레임 3', '프레임 1']
      )
      await capture(p, '1920-frames')
      const zoom = p.locator('main .zoom-percent').first()
      const old = await zoom.textContent()
      await cards.first().dblclick()
      await p.waitForTimeout(650)
      assert.notEqual(await zoom.textContent(), old)
      await cards.last().click()
      await p.waitForTimeout(230)
      await button(p, '발표').click()
      await p.waitForFunction(() => !!document.fullscreenElement)
      const count = p.locator('.edgeless-frame-navigator-count')
      const title = p.locator('.edgeless-frame-navigator-title')
      await p.waitForTimeout(700)
      assert.equal((await count.textContent())?.trim(), '3 / 3')
      assert.equal((await title.textContent())?.trim(), '프레임 1')
      await k.press('ArrowRight')
      await p.waitForTimeout(200)
      assert.equal((await count.textContent())?.trim(), '3 / 3')
      await k.press('ArrowLeft')
      await p.waitForTimeout(300)
      assert.equal((await title.textContent())?.trim(), '프레임 3')
      await k.press('ArrowLeft')
      await p.waitForTimeout(300)
      assert.equal((await title.textContent())?.trim(), '프레임 2')
      await k.press('ArrowRight')
      await p.waitForTimeout(320)
      assert.equal((await count.textContent())?.trim(), '2 / 3')
      await capture(p, '1920-presentation-order')
      await k.press('Escape')
      await p.waitForFunction(() => !document.fullscreenElement)
    }
  )
  await t.test('두 도형에 연결 · Shift로 각도 고정과 결합 해제 · 배율 맞춤', async (t) => {
    const p = await fixture(t, 'canvas&text=본문')
    await tool(p, 's')
    await drag(p, 156, 191, 248, 260)
    await tool(p, 's')
    await drag(p, 451, 224, 557, 291)
    await tool(p, 'c')
    await drag(p, 200, 223, 497, 246)
    const [source, target, line] = (await inspect(p)).elements
    assert.equal(line.source, source.id)
    assert.equal(line.target, target.id)
    await tool(p, 'c')
    await p.keyboard.down('Shift')
    await drag(p, 246, 225, 499, 245)
    await p.keyboard.up('Shift')
    const { elements: models, selected } = await inspect(p)
    const snapped = models.at(-1)!
    assert.equal(snapped.type, 'connector')
    assert.equal(snapped.source, source.id)
    assert.equal(snapped.target, undefined)
    assert.equal(snapped.rect[3], 0)
    assert.ok(selected.includes(snapped.id))
    await capture(p, '1366-shift-connector')
    const zoom = p.locator('.zoom-percent')
    const change = async (index: number) => {
      await p.locator('edgeless-zoom-toolbar edgeless-tool-icon-button').nth(index).click()
      await p.waitForTimeout(450)
      return (await zoom.textContent())?.trim()
    }
    assert.equal(await change(2), '125%')
    assert.equal(await change(0), '100%')
    assert.equal(await change(1), '75%')
    await zoom.click()
    await p.waitForTimeout(360)
    assert.equal((await zoom.textContent())?.trim(), '100%')
  })
  await t.test('캔버스 노트 분할과 범위 유지 · 드래그로 만든 노트는 페이지에서 제외', async (t) => {
    const p = await fixture(t, 'canvas&text=가%0A나%0A다')
    const notes = p.locator('affine-edgeless-note')
    await notes.first().click()
    await p.locator('[aria-label="노트 나누기"]').first().click()
    await p.locator('.note-slicer-dividing-line-container').first().click()
    await p.waitForTimeout(340)
    const state = await inspect(p)
    assert.equal(state.notes.length, 2)
    assert.equal(state.notes[0].display, state.notes[1].display)
    assert.deepEqual(
      state.notes.map((n) => n.rows.map((row) => row.text)),
      [['가'], ['나', '다']]
    )
    assert.ok(state.selected.includes(state.notes[1].id))
    await tool(p, 'n')
    await drag(p, 65, 163, 324, 291)
    await p.waitForTimeout(200)
    await p.keyboard.insertText('설계안')
    await p.waitForTimeout(170)
    const added = (await inspect(p)).notes.at(-1)!
    assert.equal(added.display, 'edgeless')
    assert.equal(added.rows[0].text, '설계안')
    await p.locator('#page').click()
    await p.locator('affine-page-root').waitFor()
    assert.doesNotMatch(await p.locator('main').innerText(), /설계안/)
  })
  await t.test('호스트 높이 변경 직후 캔버스 노트의 포인터 좌표 갱신', async (t) => {
    const p = await fixture(t, 'text=계획')
    await p.keyboard.press('Alt+s')
    await p.locator('affine-edgeless-note').first().waitFor()
    await p.waitForTimeout(160)
    await p.evaluate(() => {
      document.body.style.gridTemplateRows = '234px minmax(0,1fr)'
    })
    await p.locator('affine-edgeless-note').first().dblclick()
    await p.waitForTimeout(170)
    await p.keyboard.press('End')
    await p.keyboard.insertText(' 추가')
    await p.waitForTimeout(150)
    assert.equal((await inspect(p)).notes[0].rows[0].text, '계획 추가')
    assert.equal(await p.locator('affine-edgeless-text').count(), 0)
  })
  await t.test('손 도구로 이동 · 떨어진 개체와 노트를 화면에 맞추기 · 축소 한계', async (t) => {
    const p = await fixture(t, 'canvas&text=원본')
    await tool(p, 'h')
    await drag(p, 190, 288, 1178, 340)
    await p.keyboard.press('s')
    await p.waitForTimeout(160)
    await drag(p, 66, 202, 183, 292)
    const buttons = p.locator('edgeless-zoom-toolbar edgeless-tool-icon-button')
    const zoom = p.locator('.zoom-percent')
    await buttons.first().click()
    await p.waitForTimeout(590)
    assert.ok(parseInt((await zoom.textContent())!) < 100)
    const note = (await p.locator('affine-edgeless-note').first().boundingBox())!
    assert.ok(note.x >= 0 && note.x + note.width <= 1366)
    await zoom.click()
    await p.waitForTimeout(430)
    for (let i = 0; i < 5; i++) {
      await buttons.nth(1).click()
      await p.waitForTimeout(400)
    }
    assert.equal((await zoom.textContent())?.trim(), '10%')
  })
  async function suspend(p: Page) {
    await p.evaluate(() => {
      document.querySelector('main')!.hidden = true
      const outside = document.querySelector('header')!
      outside.tabIndex = -1
      outside.focus()
    })
    await p.locator('main editor-host').waitFor({ state: 'detached' })
  }
  async function resume(p: Page) {
    await p.evaluate(() => {
      document.querySelector('main')!.hidden = false
    })
    await p.locator('main .inline-editor').first().waitFor()
    await p.waitForTimeout(230)
  }
  await t.test('110문단 · 숨김 및 모드 전환 뒤 역방향 선택과 스크롤 · 원격 편집 뒤 커서', async (t) => {
    const body = Array.from({ length: 110 }, (_, i) => '검수 문단 ' + i).join('\n')
    const p = await fixture(t, 'text=' + encodeURIComponent(body))
    const k = p.keyboard
    const position = () =>
      p.evaluate(() => {
        const selection = getSelection()!
        return {
          focus: document.activeElement?.tagName,
          selected: selection.toString(),
          start: selection.anchorOffset,
          end: selection.focusOffset,
          top: document.querySelector('.affine-page-viewport')!.scrollTop
        }
      })
    await p.locator('main affine-paragraph').nth(77).click()
    await k.press('End')
    await k.press('Shift+Home')
    await p.waitForTimeout(200)
    const before = await position()
    assert.equal(before.selected, '검수 문단 77')
    assert.equal(before.focus, 'AFFINE-PAGE-ROOT')
    assert.ok(before.top > 2000 && before.start > before.end)
    await suspend(p)
    await k.type('test')
    await k.press('Control+z')
    await p.evaluate(() => window.editorFixture.handle.insertText('비활성 입력'))
    assert.equal(await changes(p), 0)
    await resume(p)
    assert.deepEqual(await position(), before)
    await p.locator('#edgeless').click()
    await p.locator('affine-edgeless-note').first().waitFor()
    await p.locator('#page').click()
    await p.locator('.affine-page-viewport .inline-editor').first().waitFor()
    await p.waitForTimeout(270)
    assert.deepEqual(await position(), before)
    await capture(p, '1366-selection-restored')
    await k.press('End')
    await k.press('ArrowLeft')
    await p.waitForTimeout(130)
    const caret = await position()
    assert.equal(caret.start, 7)
    assert.equal(caret.start, caret.end)
    await suspend(p)
    const peer = new Y.Doc()
    Y.applyUpdate(peer, Uint8Array.from(await snapshot(p)))
    peer.getMap<Y.Map<Y.Text>>('blocks').get('p-77')!.get('prop:text')!.insert(0, '새 ')
    await apply(p, Array.from(Y.encodeStateAsUpdate(peer)))
    peer.destroy()
    await resume(p)
    assert.deepEqual(await position(), { ...caret, start: 9, end: 9 })
    assert.equal(await changes(p), 0)
    await k.insertText('가')
    assert.match(await text(p), /새 검수 문단 7가7/)
  })
  await t.test('도구 모음 · 데스크톱과 좁은 창의 너비 · 키보드로 숨은 서식 적용 및 닫기', async (t) => {
    const p = await fixture(t, 'text=검토자료')
    const k = p.keyboard
    const bar = p.getByRole('toolbar', { name: '편집 도구', exact: true })
    const more = button(p, '편집 도구 더 보기')
    const menu = p.getByRole('group', { name: '추가 편집 도구' })
    const resize = async (width: number) => {
      await p.locator('main').evaluate((el, w) => {
        el.style.width = w + 'px'
      }, width)
      await p.waitForTimeout(120)
      assert.deepEqual(await bar.evaluate((el) => [el.clientWidth, el.scrollWidth]), [width, width])
    }
    await p.locator('affine-paragraph').first().click()
    await k.press('End')
    await k.press('Shift+Home')
    await resize(778)
    assert.ok(await button(p, '가져오기').isVisible())
    await resize(554)
    await more.click()
    await menu.waitFor()
    await p.locator('header strong').click()
    await menu.waitFor({ state: 'hidden' })
    await p.setViewportSize({ width: 390, height: 800 })
    await resize(390)
    await resize(340)
    await p.locator('affine-paragraph').first().click()
    await k.press('End')
    await k.press('Shift+Home')
    await k.press('Alt+F10')
    await k.press('End')
    assert.ok(await more.evaluate((el) => el === document.activeElement))
    await k.press('ArrowDown')
    await menu.waitFor()
    assert.ok(await menu.evaluate((el) => el.contains(document.activeElement)))
    await capture(p, '390-overflow')
    await k.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    assert.ok(await more.evaluate((el) => el === document.activeElement))
    await k.press('Enter')
    await menu.waitFor()
    assert.equal(await changes(p), 0)
    await k.press('Home')
    const heading = button(p, '제목 2')
    for (let i = 0; i < 4 && !(await heading.evaluate((el) => el === document.activeElement)); i++)
      await k.press('ArrowRight')
    assert.ok(await heading.evaluate((el) => el === document.activeElement))
    await k.press('Enter')
    await menu.waitFor({ state: 'hidden' })
    assert.match(await markdown(p), /## 검토자료/)
    await p.setViewportSize({ width: 1366, height: 768 })
    await resize(1200)
    assert.ok(await more.isHidden())
    assert.ok(await heading.isVisible())
  })
  await t.test('캔버스 · 좁은 창에서 확대 복귀와 직접 배율 유지 · 노트 선택 복원', async (t) => {
    const p = await fixture(t, 'text=문서', 340, 800)
    await p.locator('#edgeless').click()
    const note = p.locator('affine-edgeless-note').first()
    const zoom = p.locator('.zoom-percent')
    await note.waitFor()
    await p.waitForTimeout(400)
    assert.ok(parseInt((await zoom.textContent())!) < 65)
    await p.setViewportSize({ width: 1366, height: 768 })
    await p.waitForTimeout(490)
    assert.equal((await zoom.textContent())?.trim(), '100%')
    await p.locator('edgeless-zoom-toolbar edgeless-tool-icon-button').nth(1).click()
    await p.waitForTimeout(440)
    const manual = (await zoom.textContent())?.trim()
    assert.notEqual(manual, '100%')
    await p.setViewportSize({ width: 1120, height: 768 })
    await p.waitForTimeout(430)
    assert.equal((await zoom.textContent())?.trim(), manual)
    await note.dblclick()
    await p.waitForTimeout(180)
    await p.keyboard.press('End')
    await p.keyboard.press('Shift+Home')
    await p.waitForTimeout(200)
    assert.equal(await p.evaluate(() => getSelection()?.toString()), '문서')
    await suspend(p)
    await resume(p)
    assert.equal(await p.evaluate(() => getSelection()?.toString()), '문서')
    assert.equal(await changes(p), 0)
    await p.keyboard.insertText('변경')
    assert.match(await text(p), /변경/)
  })
  await t.test('다른 문서에서 쓰는 중 기존 문서를 다시 표시해도 초점과 입력 대상 유지', async (t) => {
    const p = await fixture(t, 'text=첫 번째')
    const k = p.keyboard
    await p.locator('main affine-paragraph').first().click()
    await k.press('End')
    await k.press('Shift+Home')
    await p.waitForTimeout(150)
    await suspend(p)
    await p.evaluate(() => window.editorFixture.mountSecond())
    const second = p.locator('aside affine-paragraph').first()
    await second.click()
    await k.press('End')
    await k.insertText(' 문서')
    await resume(p)
    assert.ok(await p.evaluate(() => document.querySelector('aside')?.contains(document.activeElement)))
    await k.insertText(' 계속')
    await p.waitForTimeout(150)
    assert.match(await second.innerText(), /두 번째 문서 계속/)
    assert.equal(await changes(p), 0)
    assert.equal((await text(p)).trim(), '첫 번째')
  })
  await t.test(
    '다른 탭으로 넘어간 뒤 완료된 첨부·이미지 저장과 파일 읽기는 본문에 반영하지 않음',
    async (t) => {
      const p = await fixture(t)
      const png = await p.locator('body > header').screenshot()
      for (const [label, name, mime, buffer] of [
        ['파일 첨부', '전송중.txt', 'text/plain', Buffer.from('내용')],
        ['이미지', '전송중.png', 'image/png', png],
        ['가져오기', '가져오는중.md', 'text/markdown', Buffer.from('## 전송중')]
      ] as const) {
        await p.evaluate(() => window.editorFixture.pendingUpload())
        await p.locator('affine-paragraph').first().click()
        await p.waitForTimeout(140)
        await upload(p, label, name, mime, buffer)
        await p.waitForFunction(() => document.body.dataset.pending === 'true')
        await suspend(p)
        await p.evaluate(() => document.dispatchEvent(new Event('finish-upload')))
        await p.waitForTimeout(180)
        await resume(p)
        assert.equal(await changes(p), 0)
        assert.equal(await p.locator('affine-attachment').count(), 0)
        assert.equal(await p.locator('affine-image').count(), 0)
        assert.doesNotMatch(await text(p), /전송중/)
      }
    }
  )
  // Core writes documents without a browser. Both sides must build the very same
  // blocks, or a page that is open while Aibo writes would end up twice.
  await t.test('아이보가 쓴 Markdown · 같은 문서로 열리고 열린 빈 문서에 합쳐짐', async (t) => {
    const written = [
      '**결론:** [유지](https://example.org/a)',
      '',
      '## 진행',
      '',
      '- [x] 속도 재기',
      '- [ ] 들어 보기',
      '',
      '| 엔진 | 첫말 |',
      '| --- | --- |',
      '| A | 0.3초 |',
      '',
      '```sh',
      'npm test',
      '```'
    ].join('\n')
    for (const value of ['', '첫 줄\n둘째 줄', '한글 😀']) {
      const p = await fixture(t, 'text=' + encodeURIComponent(value))
      const mine = seed(value)
      const theirs = new Y.Doc()
      Y.applyUpdate(theirs, Uint8Array.from(await snapshot(p)))
      assert.deepEqual(theirs.getMap('blocks').toJSON(), mine.getMap('blocks').toJSON())
      // Nothing is new to the other side: the same operations, not a second copy.
      assert.deepEqual(Y.encodeStateVector(theirs), Y.encodeStateVector(mine))
    }
    const p = await fixture(t)
    await apply(p, Array.from(Buffer.from(compose(written, '비교').snapshot, 'base64')))
    await p.locator('affine-table').waitFor()
    assert.equal(await p.locator('affine-list').count(), 2)
    assert.equal(await p.locator('affine-code').count(), 1)
    assert.equal(await p.locator('main h2, main .h2').first().isVisible(), true)
    const doc = new Y.Doc()
    Y.applyUpdate(doc, Uint8Array.from(await snapshot(p)))
    assert.equal(transcript(doc).trim(), print(parse(written)).trim())
    // Reading it is not a change.
    assert.equal(await changes(p), 0)
    await capture(p, 'aibo-markdown')
  })
})
