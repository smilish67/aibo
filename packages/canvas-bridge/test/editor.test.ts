import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'
import { build } from 'vite'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises'
import * as Y from 'yjs'

const origin = 'http://127.0.0.1'
const text = (p: Page) => p.evaluate(() => window.editorFixture.handle.snapshot().plainText)
const snapshot = (p: Page) => p.evaluate(() => Array.from(window.editorFixture.handle.snapshot().data))
const apply = (p: Page, bytes: number[]) =>
  p.evaluate((data) => window.editorFixture.handle.apply(Uint8Array.from(data)), bytes)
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
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH })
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
    await p.evaluate(() => navigator.clipboard.writeText(' 공유합니다'))
    await p.keyboard.press('Control+v')
    await p.waitForFunction(() =>
      window.editorFixture.handle.snapshot().plainText.includes('공유합니다')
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
    await rename.fill('회의 자료')
    await rename.press('Enter')
    await p.waitForFunction(() =>
      window.editorFixture.handle.snapshot().plainText.includes('회의 자료.txt')
    )
    const download = p.waitForEvent('download')
    await p.locator('[aria-label="다운로드"]').last().click()
    assert.equal((await download).suggestedFilename(), '회의 자료.txt')
    await capture(p, '1366-page-media')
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
})
