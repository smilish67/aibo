import { test } from 'node:test'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chromium, expect } from 'playwright/test'
import { randomUUID } from 'node:crypto'
import { desktop, checkShell } from './fixture.mjs'

// Fixed bytes exercise the image upload without capturing window contents.
const imageFixture = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1kAAAAASUVORK5CYII=',
  'base64'
)

async function mounted(t) {
  const host = await desktop(t)
  const { page, button, field, response, root, api } = host
  const editor = page.locator('.dp-page:visible')
  const headline = field('문서 제목')
  const doc = editor.locator('editor-host')
  const folder = root + '/documents'
  const btn = (name) => editor.getByRole('button', { name, exact: true })
  const open = async (name = '새 문서') => {
    const result = await response(folder, () => button(name).click())
    const first = await result.json()
    await expect(headline).toHaveValue(first.title, { timeout: 15_000 })
    await expect(editor.locator('.dp-saved')).toHaveText('저장됨')
    await expect(page.locator('.d-toast').filter({ hasText: '문서 만들기' })).toHaveCount(0)
    return first.id
  }
  const saved = async (id) => {
    await page.keyboard.press('Control+s')
    await expect(editor.locator('.dp-saved')).toHaveText('저장됨')
    return api(folder + '/' + id)
  }
  const shot = async (file) => {
    if (process.env.AIBO_DOC_QA)
      await page.screenshot({ path: join(process.env.AIBO_DOC_QA, file + '.png') })
  }
  const failure = async (name, run) => {
    try {
      await run()
    } catch (e) {
      await shot(name + '-failed')
      throw e
    }
  }
  return { ...host, editor, headline, doc, btn, folder, saved, open, shot, failure }
}

test('AF-03/04/19/20 · 제목 분할과 한글 조합, 캔버스 양방향 편집과 다시 열기', async (t) => {
  const { page, editor, api, root, headline, doc, open, btn, saved, shot, failure } = await mounted(t)
  await failure('mode', async () => {
    const id = await open()
    await headline.fill('리서치 노트실험 조건')
    await headline.evaluate((el) => {
      el.setSelectionRange(6, 6)
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))
    })
    await expect(headline).toHaveValue('리서치 노트실험 조건')
    await headline.press('Enter')
    await expect(headline).toHaveValue('리서치 노트')
    const first = doc.locator('affine-paragraph').first()
    await expect(first).toContainText('실험 조건')
    await headline.press('ArrowDown')
    await expect
      .poll(() => page.evaluate(() => !!document.activeElement?.closest('editor-host')))
      .toBe(true)
    await page.keyboard.press('End')
    await page.keyboard.insertText('을 기록합니다.')
    await expect(first).toContainText('실험 조건을 기록합니다.')
    await page.keyboard.press('Enter')
    await page.keyboard.type('/')
    await page.locator('affine-slash-menu').waitFor({ state: 'attached' })
    await expect(
      page
        .locator('affine-slash-menu')
        .getByText('제목 1', { exact: true })
        .filter({ visible: true })
        .first()
    ).toBeVisible()
    await shot('slash')
    await page.keyboard.press('Escape')
    await expect(page.locator('affine-slash-menu')).toHaveCount(0)
    await page.keyboard.press('Backspace')
    await page.keyboard.insertText('같은 문서를 캔버스에서 다시 검토합니다.')
    const current = await saved(id)
    assert.equal(current.title, '리서치 노트')
    assert.match(current.plainText, /실험 조건을 기록합니다/)
    await shot('page')
    await page.keyboard.press('Alt+s')
    const note = doc.locator('affine-edgeless-note').first()
    await expect(note).toBeVisible()
    await expect(btn('캔버스 보기')).toHaveAttribute('aria-pressed', 'true')
    await expect(page).toHaveURL(new RegExp('document=' + id + '.*mode=edgeless'))
    await expect(note).toContainText('실험 조건')
    await expect(page.getByTestId('right-amadeus-panel')).toBeVisible()
    // Immediately after changing the layout, the current offset must win over
    // the origin cached by BlockSuite during render.
    await note.dblclick()
    await expect.poll(() => note.evaluate((el) => el.contains(document.activeElement))).toBe(true)
    await page.keyboard.press('End')
    await page.keyboard.insertText(' 변경됨')
    await expect(note).toContainText('변경됨')
    await saved(id)
    await shot('canvas')
    await page.reload()
    await expect(doc.locator('affine-edgeless-note').first()).toContainText('변경됨', { timeout: 15000 })
    await btn('페이지 보기').click()
    await expect(doc.locator('affine-page-root')).toContainText('변경됨')
    assert.equal((await api(root + '/board')).filter((c) => c.payload.documentId === id).length, 1)
    await btn('이 문서를 아이보에게 묻기').click()
    await expect(page.locator('.d-assistant')).toContainText('리서치 노트')
    await expect(page.getByLabel('아이보에게 질문')).toBeFocused()
    await btn('보드로 돌아가기').click()
    await expect(editor).toHaveCount(0)
    await expect.poll(() => new URL(page.url()).searchParams.has('document')).toBe(false)
    const card = page.locator('article[data-card-id="' + id + '"]')
    await card.locator('[data-action=open]').click()
    await expect(headline).toHaveValue('리서치 노트')
    await expect(doc.locator('affine-page-root')).toBeVisible()
    await checkShell(page)
  })
})
test('AF-01/02 · 작성 기본값, 템플릿 복제, 버전 기록 및 휴지통 복원', async (t) => {
  const { page, api, button, headline, doc, editor, btn, open, saved, shot, failure, folder } =
    await mounted(t)
  await failure('settings', async () => {
    await button('새 문서 옵션').click()
    await page.getByLabel('기본 보기', { exact: true }).selectOption('ask')
    await page.keyboard.press('Escape')
    await button('새 문서').click()
    assert.deepEqual(await api(folder), [])
    const first = await open('빈 페이지')
    await headline.fill('사용성 검토')
    await headline.press('Enter')
    await page.keyboard.insertText('다음 번에 볼 내용')
    await saved(first)
    await btn('문서 메뉴').click()
    await btn('템플릿으로 지정').click()
    await expect(editor.locator('.dp-info')).toContainText('템플릿')
    await btn('새 문서 옵션').click()
    await page.getByLabel('기본 템플릿').selectOption(first)
    await page.keyboard.press('Escape')
    const copy = await open()
    assert.notEqual(first, copy)
    await expect(doc.locator('affine-page-root')).toContainText('다음 번에 볼 내용')
    await headline.fill('개별 작업')
    await saved(copy)
    await editor.getByTitle('버전 기록').click()
    await btn('현재 버전 기록').click()
    await expect(editor.locator('.dp-version').first()).toContainText('개별 작업')
    await shot('history')
    await page.keyboard.press('Escape')
    await btn('문서 메뉴').click()
    await btn('휴지통으로 이동').click()
    await expect(editor).toHaveCount(0)
    assert.equal((await api(folder)).length, 1)
    await page.locator('.d-toast').getByRole('button', { name: '실행 취소', exact: true }).click()
    await expect.poll(async () => (await api(folder)).length).toBe(2)
    await button('문서함').click()
    await page.getByLabel('문서 찾기').fill('개별')
    const shelf = page.getByRole('complementary', { name: '문서함' })
    await expect(shelf.locator('.dp-entry')).toHaveCount(1)
    await shelf.getByText('개별 작업').click()
    await expect(headline).toHaveValue('개별 작업')
    await expect(doc.locator('affine-page-root')).toContainText('다음 번에 볼 내용')
    assert.equal((await api(folder + '/' + first)).title, '사용성 검토')
    await btn('문서함').click()
    await expect(shelf).toBeVisible()
    await shot('library')
  })
})
test('AF-17/44/45 · 프로젝트 내부 참조, 역링크, 실제 다운로드와 클립보드 거절', async (t) => {
  const { page, api, btn, open, headline, editor, doc, folder, saved, shot, failure } = await mounted(t)
  await failure('references', async () => {
    const linked = await api(folder, { title: '편집 기준', initialText: '원문 자료' })
    const first = await open()
    await headline.fill('자막 검수')
    await headline.press('Enter')
    await page.keyboard.insertText('참조 자료')
    await page.keyboard.type(' @', { delay: 70 })
    await page.locator('affine-linked-doc-popover').waitFor({ state: 'attached' })
    await expect(
      page.locator('affine-linked-doc-popover').getByText('편집 기준', { exact: true }).first()
    ).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(doc).toContainText('편집 기준')
    await expect.poll(async () => (await saved(first)).references).toEqual([linked.id])
    await doc.getByText('편집 기준', { exact: true }).first().click()
    await expect(headline).toHaveValue('편집 기준')
    await editor.getByTitle('연결된 문서').click()
    await expect(btn('자막 검수')).toBeVisible()
    const origin = editor.locator('.dp-origin-line')
    await expect(origin).toContainText('참조 자료')
    const locations = (await api(folder + '/' + linked.id + '/backlinks')).items[0].locations
    assert.equal(locations[0].targetId, linked.id)
    await shot('backlinks')
    await origin.click()
    await expect(headline).toHaveValue('자막 검수')
    await expect
      .poll(() => page.evaluate(() => document.getAnimations().some((v) => v.id === 'aibo-reference')))
      .toBe(true)
    await shot('origin')
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: () => Promise.reject(new Error('denied')) }
      })
    )
    await btn('공유 및 내보내기').click()
    await expect(btn('문서 링크 복사')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(btn('마크다운 복사')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByLabel('복사할 내용')).toHaveValue(/참조 자료/)
    await expect(page.getByLabel('복사할 내용')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(btn('공유 및 내보내기')).toBeFocused()
    await btn('문서 메뉴').click()
    await expect(editor.locator('.dp-menu').getByRole('button', { name: '연결된 문서' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(editor.locator('.dp-links')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(btn('문서 메뉴')).toBeFocused()
    for (const [type, ext] of [
      ['마크다운', 'md'],
      ['HTML', 'html'],
      ['문서 스냅샷', 'aibo.json']
    ]) {
      await btn('공유 및 내보내기').click()
      const result = page.waitForEvent('download')
      await btn(type + ' 다운로드').click()
      const file = await result
      assert.equal(file.suggestedFilename(), '자막 검수.' + ext)
      const body = await readFile(await file.path(), 'utf8')
      assert.match(body, /참조 자료/)
      assert.match(body, /자막 검수/)
      if (ext === 'aibo.json') assert.ok(JSON.parse(body).snapshot.length > 0)
    }
  })
})

test('AF-44 · 파일을 실제로 저장하고 다시 열 때와 ZIP 내보내기에서 원본 보존', async (t) => {
  const { page, doc, editor, btn, open, headline, saved, shot, failure } = await mounted(t)
  await failure('files', async () => {
    const id = await open()
    await headline.fill('녹음 환경 점검')
    const upload = async (action, name, mimeType, buffer) => {
      if (!(await btn(action).isVisible())) await btn('편집 도구 더 보기').click()
      const result = page.waitForEvent('filechooser')
      await btn(action).click()
      await (await result).setFiles({ name, mimeType, buffer })
    }
    await upload(
      '가져오기',
      '점검.md',
      'text/markdown',
      Buffer.from(
        '## 확인할 내용\n\n**잡음**이 섞인 구간을 표시했습니다.\n\n![원격](https://unavailable.invalid/img.jpg)'
      )
    )
    await expect(doc.locator('affine-paragraph').filter({ hasText: '확인할 내용' })).toBeVisible()
    await doc.locator('affine-paragraph').last().click()
    const png = imageFixture
    await upload('이미지', '작업창.png', 'image/png', png)
    await expect(doc.locator('affine-image img').first()).toBeVisible()
    await doc.locator('affine-paragraph').first().click()
    const bytes = Buffer.from('01:23 첫 번째 화자')
    await upload('파일 첨부', '구간.txt', 'text/plain', bytes)
    await expect(doc.locator('affine-attachment').first()).toContainText('구간.txt')
    await expect.poll(async () => (await saved(id)).plainText).toMatch(/구간.txt/)
    await page.reload()
    await expect(headline).toHaveValue('녹음 환경 점검', { timeout: 15000 })
    await expect
      .poll(() =>
        doc
          .locator('affine-image img')
          .first()
          .evaluate((el) => el.complete && el.naturalWidth > 0)
      )
      .toBe(true)
    await expect(doc.locator('affine-attachment').first()).toContainText('구간.txt')
    await shot('files')
    await doc.locator('affine-attachment').first().click()
    const download = page.locator('[aria-label="다운로드"]:visible').last()
    await expect(download).toBeVisible()
    const [attachment] = await Promise.all([page.waitForEvent('download'), download.click()])
    assert.deepEqual(await readFile(await attachment.path()), bytes)
    await page.keyboard.press('Escape')
    const zip = await import('yauzl')
    for (const [type, index] of [
      ['마크다운', 'index.md'],
      ['HTML', 'index.html']
    ]) {
      await btn('공유 및 내보내기').click()
      const result = page.waitForEvent('download')
      await btn(type + ' 다운로드').click()
      const file = await result
      assert.equal(file.suggestedFilename(), '녹음 환경 점검.zip')
      const path = await file.path()
      const archive = await new Promise((resolve, reject) =>
        zip.open(path, { lazyEntries: true }, (e, f) => (e ? reject(e) : resolve(f)))
      )
      const contents = new Map()
      await new Promise((resolve, reject) => {
        archive.on('error', reject).on('end', resolve)
        archive.on('entry', (e) =>
          archive.openReadStream(e, (error, stream) => {
            if (error) return reject(error)
            const parts = []
            stream
              .on('data', (c) => parts.push(c))
              .on('error', reject)
              .on('end', () => {
                contents.set(e.fileName, Buffer.concat(parts))
                archive.readEntry()
              })
          })
        )
        archive.readEntry()
      })
      assert.match(contents.get(index)?.toString() || '', /잡음/)
      for (const data of [png, bytes])
        assert.ok(
          [...contents.values()].some((x) => x.equals(data)),
          JSON.stringify([...contents.keys()])
        )
    }
  })
})

test('AF-동기화 · 두 창의 실시간 본문 반영, 저장 오류와 복구, 편집 중 공백 보존', async (t) => {
  const { page, doc, root, headline, open, saved, shot, failure } = await mounted(t)
  await failure('sync', async () => {
    const id = await open()
    await headline.fill('논의 ')
    await saved(id)
    await expect(headline).toHaveValue('논의 ')
    await page.keyboard.insertText('기록')
    await headline.press('Enter')
    const first = doc.locator('affine-paragraph').first()
    await page.keyboard.insertText('시작')
    await expect(first).toContainText('시작')
    await saved(id)
    const peer = await page.context().newPage()
    peer.on('pageerror', (e) => assert.fail(e.message))
    await peer.goto(page.url())
    const remote = peer.locator('.dp-page:visible editor-host affine-paragraph').first()
    await expect(remote).toContainText('시작', { timeout: 15000 })
    await expect(peer.getByLabel('문서 제목', { exact: true })).toHaveValue('논의 기록')
    await remote.click()
    await peer.keyboard.press('End')
    await peer.keyboard.insertText('·동료')
    await expect(first).toContainText('시작·동료')
    await headline.fill('기록 갱신')
    await expect.poll(async () => (await saved(id)).plainText).toContain('시작·동료')
    await page.reload()
    await expect(first).toContainText('시작·동료', { timeout: 15000 })
    const target = '**' + root + '/documents/' + id
    const deny = (r) => (r.request().method() === 'PUT' ? r.abort('failed') : r.continue())
    await page.route(target, deny)
    await first.click()
    await page.keyboard.press('End')
    await page.keyboard.insertText('·복원')
    await expect(page.locator('.dp-notice')).toContainText('저장하지 못했어요')
    await shot('offline')
    await page.unroute(target, deny)
    await page.locator('.dp-notice').getByRole('button', { name: '다시 시도' }).click()
    await expect(remote).toContainText('시작·동료·복원')
    await peer.close()
    await page.reload()
    await expect(first).toContainText('시작·동료·복원', { timeout: 15000 })
  })
})

test('공유 원고 · 게스트 읽기 전용, 권한 회수 즉시 종결, 다시 열면 접근 거부', async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const { page, ws, headline, open, api, saved, folder, failure } = await mounted(t)
  await failure('guest', async () => {
    const id = await open()
    await headline.fill('발표 전 초안')
    await headline.press('Enter')
    await page.keyboard.insertText('미리 볼 수 있는 게스트')
    await saved(id)
    const url = page.url()
    const origin = new URL(url).origin
    const reader = await browser.newPage({ serviceWorkers: 'block' })
    await reader.route(
      (u) => u.origin !== origin,
      (r) => r.abort()
    )
    const enrolled = await reader.request.post(origin + '/api/auth/register', {
      data: { name: '검토자', password: randomUUID(), email: 'reviewer@example.invalid' },
      headers: { origin }
    })
    assert.equal(enrolled.status(), 200)
    const { user } = await enrolled.json()
    await api(ws + '/invites', { userId: user.id, role: 'guest' })
    await reader.goto(url)
    const heading = reader.getByLabel('문서 제목', { exact: true })
    await expect(heading).toHaveValue('발표 전 초안', { timeout: 15000 })
    await expect(heading).toHaveJSProperty('readOnly', true)
    await expect(reader.locator('affine-page-root')).toContainText('미리 볼 수 있는 게스트')
    await expect(reader.locator('.dp-page .aibo-tools [aria-label="이미지"]')).toHaveCount(0)
    await expect(reader.getByRole('button', { name: '새 문서', exact: true })).toHaveCount(0)
    const update = await reader.request.put(origin + folder + '/' + id, {
      data: { revision: 1, title: '다른 제목' },
      headers: { origin }
    })
    assert.equal(update.status(), 403)
    await api(ws + '/members/' + user.id, undefined, 'DELETE')
    await expect(heading).toHaveCount(0, { timeout: 15000 })
    await reader.goto(url)
    await expect(reader.getByText(/이 링크를 열 수 없어요/)).toBeVisible({ timeout: 12000 })
    await expect(reader.getByText('미리 볼 수 있는 게스트')).toHaveCount(0)
    await reader.close()
  })
})

test('문서 작업 중 공간 이동 · 좁은 편집창, 프로젝트와 전역 화면 격리, Esc 복귀', async (t) => {
  const {
    page,
    headline,
    doc,
    open,
    saved,
    project,
    editor,
    shot,
    btn,
    id: p,
    failure
  } = await mounted(t)
  await failure('narrow', async () => {
    const id = await open()
    await headline.fill('달력 변경 이력')
    await headline.press('Enter')
    await page.keyboard.insertText('금요일')
    await saved(id)
    const next = await project('다른 프로젝트', 'OTH')
    await expect(editor).toHaveCount(0)
    await expect.poll(() => new URL(page.url()).searchParams.has('document')).toBe(false)
    await expect(page.getByText('금요일', { exact: true }).filter({ visible: true })).toHaveCount(0)
    await page.locator('.d-rail').getByTitle('기록실', { exact: true }).click()
    await expect(page.locator('.d-desk:visible')).toHaveAttribute('data-project', p)
    assert.notEqual(next, p)
    await expect(headline).toHaveValue('달력 변경 이력')
    await expect(doc.locator('affine-page-root')).toContainText('금요일')
    await page.getByTestId('nav-issues').click()
    await expect(editor).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(headline).toHaveValue('달력 변경 이력')
    await expect(page).toHaveURL(new RegExp('document=' + id))
    for (const width of [1366, 960, 760, 560, 390]) {
      await page.setViewportSize({ width, height: width < 600 ? 800 : 768 })
      await expect(page.getByTestId('right-amadeus-panel')).toBeVisible()
      await expect(btn('페이지 보기')).toBeVisible()
      await btn('공유 및 내보내기').click()
      await expect(btn('문서 링크 복사')).toBeVisible()
      await shot('narrow-' + width)
      const boxes = await editor.evaluate((node) => {
        const x = node.getBoundingClientRect()
        const rects = ['.dp-header', '.dp-heading', '.dp-menu.dp-pop', '.dp-mode'].map((s) =>
          node.querySelector(s).getBoundingClientRect()
        )
        return rects.map((r) => [Math.round(r.left - x.left), Math.round(x.right - r.right)])
      })
      assert.ok(
        boxes.flat().every((v) => v >= -1),
        width + 'px ' + JSON.stringify(boxes)
      )
      await page.keyboard.press('Escape')
      await expect(editor.locator('.dp-pop')).toHaveCount(0)
    }
  })
})

test('AF-43 · 문서 본문만 이미지와 인쇄로 내보내기, 캔버스에서는 두 동작을 제외', async (t) => {
  const { page, headline, editor, doc, open, btn, shot, saved, failure } = await mounted(t)
  await failure('print', async () => {
    const id = await open()
    await headline.fill('자료 전달')
    await headline.press('Enter')
    await page.keyboard.insertText('첫 번째 문단입니다.')
    await page.keyboard.press('Enter')
    await page.keyboard.insertText('두 번째 문단입니다.')
    await expect(
      doc.locator('affine-paragraph').filter({ hasText: '두 번째 문단입니다.' })
    ).toBeVisible()
    await saved(id)
    const menu = async () => {
      await btn('공유 및 내보내기').click()
      for (const name of ['HTML', '마크다운', '문서 스냅샷'])
        await expect(btn(name + ' 다운로드')).toBeVisible()
    }
    await menu()
    await expect(btn('인쇄')).toBeVisible()
    await shot('share')
    const next = page.waitForEvent('download', { timeout: 12500 })
    await btn('PNG 다운로드').click()
    const file = await next
    assert.equal(file.suggestedFilename(), '자료 전달.png')
    const bytes = await readFile(await file.path())
    assert.equal(bytes.readUInt32BE(0), 0x89504e47)
    if (process.env.AIBO_DOC_QA) await file.saveAs(join(process.env.AIBO_DOC_QA, 'output.png'))
    const rows = await page.evaluate(
      async (url) => {
        const img = new Image()
        img.src = url
        await img.decode()
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth
        canvas.height = img.naturalHeight
        const c = canvas.getContext('2d')
        c.drawImage(img, 0, 0)
        const data = c.getImageData(0, 0, canvas.width, canvas.height).data
        let lines = 0,
          prev = false
        for (let y = 0; y < canvas.height; y++) {
          let ink = 0
          for (let x = 0; x < canvas.width; x++) {
            if (data[4 * (y * canvas.width + x)] < 120) ink++
          }
          if (ink > 10 && !prev) lines++
          prev = ink > 10
        }
        return lines
      },
      'data:image/png;base64,' + bytes.toString('base64')
    )
    assert.ok(rows >= 3, 'image must include the heading and both paragraphs')
    await page.evaluate(() => {
      // Don't send to a real printer. Read the isolated document at print time.
      const descriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')
      Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
        ...descriptor,
        get() {
          const w = descriptor.get.call(this)
          if (this.title === '문서 출력' && w)
            w.print = () => {
              window.printSample = w.document.body.innerText
              w.dispatchEvent(new Event('afterprint'))
            }
          return w
        }
      })
    })
    await menu()
    await btn('인쇄').click()
    await expect
      .poll(() => page.evaluate(() => window.printSample))
      .toMatch(/자료 전달[\s\S]*첫 번째 문단[\s\S]*두 번째 문단/)
    assert.doesNotMatch(
      await page.evaluate(() => window.printSample),
      /아이보|아마데우스|문서함|소스 코드|캐릭터제작소/
    )
    await expect(page.locator('iframe[title="문서 출력"]')).toHaveCount(0)
    await btn('캔버스 보기').click()
    await expect(doc.locator('affine-edgeless-note').first()).toBeVisible()
    await menu()
    await expect(btn('PNG 다운로드')).toHaveCount(0)
    await expect(btn('인쇄')).toHaveCount(0)
    await expect(editor.locator('.dp-pop')).toBeVisible()
  })
})

test('제목이 충돌해도 새로고침으로 덮어쓰지 않고 원래 작성자가 결정한다', async (t) => {
  const { page, headline, editor, btn, api, folder, open, saved, failure, shot } = await mounted(t)
  await failure('conflict', async () => {
    const id = await open()
    const path = folder + '/' + id
    const target = '**' + path
    await headline.fill('편집 회의')
    const base = await saved(id)
    const pause = (r) => (r.request().method() === 'PUT' ? r.abort('failed') : r.continue())
    await page.route(target, pause)
    await headline.fill('교정 회의')
    await api(path, { revision: base.revision, title: '편집 회의록' }, 'PUT')
    const status = editor.locator('.dp-saved')
    await expect(status).toHaveText('제목 확인')
    await page.unroute(target, pause)
    await headline.fill('최종 교정 회의')
    page.once('dialog', (d) => d.accept())
    await page.reload()
    await expect(status).toHaveText('제목 확인', { timeout: 15000 })
    await expect(headline).toHaveValue('최종 교정 회의')
    assert.equal((await api(path)).title, '편집 회의록')
    await shot('title-conflict')
    await btn('‘편집 회의록’ 사용').click()
    await expect(status).toHaveText('저장됨')
    await expect(headline).toHaveValue('편집 회의록')
    assert.equal((await api(path)).title, '편집 회의록')
  })
})
test('첨부 실패 후 취소한 파일은 저장·재접속 시에도 전송하지 않고 재시도한 파일만 한 번 올린다', async (t) => {
  const { page, editor, doc, btn, open, saved, shot, failure } = await mounted(t)
  await failure('retry', async () => {
    const id = await open()
    const posts = []
    await page.route('**/files?documentAsset=*', (r) => {
      posts.push(new URL(r.request().url()).searchParams.get('documentAsset'))
      return posts.length <= 2 ? r.abort('failed') : r.continue()
    })
    const attach = async (name) => {
      await doc.locator('affine-paragraph').first().click()
      const chooser = page.waitForEvent('filechooser')
      await btn('파일 첨부').click()
      await (await chooser).setFiles({ name, buffer: Buffer.from(name), mimeType: 'text/plain' })
      await expect(btn('다시 시도')).toHaveCount(1)
      await expect(btn('취소')).toBeVisible()
    }
    await attach('취소한 원고.txt')
    await shot('retry')
    await btn('취소').click()
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(btn('다시 시도')).toHaveCount(0)
    assert.doesNotMatch((await saved(id)).plainText, /취소한 원고/)
    assert.equal(posts.length, 1)
    await attach('추가한 원고.txt')
    await btn('다시 시도').click()
    const block = doc.locator('affine-attachment')
    await expect(block).toHaveCount(1)
    await expect(block).toContainText('추가한 원고.txt')
    // The successful command must leave the returned empty line editable.
    await page.keyboard.type('draft')
    await expect(doc.locator('affine-paragraph').first()).toContainText('draft')
    await expect.poll(async () => (await saved(id)).plainText).toContain('추가한 원고.txt')
    assert.equal(posts.length, 3)
    assert.notEqual(posts[0], posts[1])
    assert.equal(posts[1], posts[2])
    await expect(btn('다시 시도')).toHaveCount(0)
  })
})

test('긴 원고의 선택 영역과 세로 위치를 전역 화면, 프로젝트, 캔버스를 오간 뒤에도 복원한다', async (t) => {
  const { page, folder, api, root, btn, editor, project, failure, headline, shot } = await mounted(t)
  await failure('reading-progress', async () => {
    const lines = Array.from({ length: 110 }, (_, i) => '위치 ' + i + ' 문서 안에서 내용을 확인합니다.')
    const data = await api(folder, { title: '긴 원고', initialText: lines.join('\n') })
    const url = new URL(page.url())
    url.search = new URLSearchParams({
      workspace: root.split('/')[3],
      project: root.split('/')[5],
      document: data.id,
      mode: 'page'
    })
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto(url.href)
    await expect(headline).toHaveValue('긴 원고', { timeout: 15000 })
    const line = editor.locator('affine-paragraph').nth(77)
    await line.click()
    await page.keyboard.press('End')
    await page.keyboard.press('Shift+Home')
    const position = () =>
      editor.locator('.affine-page-viewport').evaluate((el) => ({
        scroll: Math.round(el.scrollTop),
        selection: window.getSelection()?.toString()
      }))
    await expect.poll(async () => (await position()).selection).toBe(lines[77])
    const initial = await position()
    assert(initial.scroll > 1800)
    const restored = async () => {
      await expect(headline).toHaveValue('긴 원고')
      await expect.poll(position).toEqual(initial)
      await expect(line).toBeInViewport()
    }
    await page.getByTestId('nav-issues').click()
    await page.keyboard.press('Escape')
    await restored()
    await project('녹음실', 'REC')
    await expect(editor).toHaveCount(0)
    await page.locator('.d-rail').getByTitle('기록실', { exact: true }).click()
    await restored()
    await btn('캔버스 보기').click()
    await editor.locator('affine-edgeless-note').first().waitFor()
    await btn('페이지 보기').click()
    await restored()
    await shot('reading-progress')
  })
})

test('AF-31 · 실제 원고를 포함하고 양방향으로 수정한 뒤 카드로 접어도 원문과 참조만 남는다', async (t) => {
  const { page, folder, api, btn, open, headline, saved, shot, failure, editor } = await mounted(t)
  await failure('include', async () => {
    const target = await api(folder, { title: '음향 원본', initialText: '해변 장면' })
    const id = await open()
    await headline.fill('편집 일지')
    await headline.press('Enter')
    await page.keyboard.insertText('다음 편 준비')
    await saved(id)
    await editor.getByTitle('연결된 문서').click()
    await btn('문서 카드 넣기').click()
    const search = editor.getByLabel('연결할 문서 찾기')
    await expect(search).toBeFocused()
    await search.fill('음향')
    await search.press('Enter')
    const card = editor.locator('aibo-page-card[data-block-id]').first()
    await expect(card).toContainText('음향 원본')
    await card.getByRole('button', { name: '포함하여 편집' }).click()
    const included = card.locator('[data-aibo-embedded] affine-paragraph').first()
    await expect(included).toContainText('해변 장면', { timeout: 12000 })
    await included.click()
    await page.keyboard.press('End')
    await page.keyboard.insertText(' · 파도')
    const childPath = folder + '/' + target.id
    await expect.poll(async () => (await api(childPath)).plainText).toContain('해변 장면 · 파도')
    const parent = await saved(id)
    assert(!parent.plainText.includes('해변 장면'))
    assert(parent.plainText.includes('다음 편 준비'))
    assert.deepEqual(parent.references, [target.id])
    const incoming = await api(childPath + '/backlinks')
    assert.equal(incoming.items[0].id, id)
    assert.equal(incoming.items[0].locations.length, 1)
    await shot('included-editor')
    const peer = await page.context().newPage()
    peer.on('pageerror', (e) => assert.fail(e.message))
    const destination = new URL(page.url())
    destination.searchParams.set('document', target.id)
    await peer.goto(destination.href)
    const original = peer.locator('.dp-page:visible affine-paragraph').first()
    await expect(original).toContainText('해변 장면 · 파도', { timeout: 15000 })
    await original.click()
    await peer.keyboard.press('End')
    await peer.keyboard.insertText('와 바람')
    await expect(included).toContainText('파도와 바람', { timeout: 12000 })
    await peer.close()
    await page.reload()
    await expect(included).toContainText('해변 장면 · 파도와 바람', { timeout: 15000 })
    await included.click()
    await page.keyboard.press('End')
    await page.keyboard.insertText(' 소리')
    await card.getByRole('button', { name: '카드로 보기' }).click()
    await expect(included).toHaveCount(0)
    await expect.poll(async () => (await api(childPath)).plainText).toContain('파도와 바람 소리')
    await expect(card.getByRole('button', { name: '포함하여 편집' })).toBeVisible()
    await shot('linked-card')
    await expect.poll(async () => (await saved(id)).references).toEqual([target.id])
    await page.reload()
    await expect(card.getByRole('button', { name: '포함하여 편집' })).toBeVisible({ timeout: 15000 })
    await expect(included).toHaveCount(0)
    await card.locator('.aibo-card-title').click()
    await expect(headline).toHaveValue('음향 원본')
    await expect(editor.locator('affine-paragraph').first()).toContainText(
      '해변 장면 · 파도와 바람 소리'
    )
  })
})

test('AF-30 · 표의 항목과 속성으로 인용 위치를 찾고 원본 행으로 돌아간다', async (t) => {
  const { page, folder, api, headline, open, saved, editor, shot, failure } = await mounted(t)
  await failure('linked-row', async () => {
    const target = await api(folder, { title: '공개 일정', initialText: '콘텐츠 일정' })
    const docId = await open()
    await headline.fill('원고 검토표')
    await headline.press('Enter')
    await page.keyboard.type('/database', { delay: 65 })
    await page.locator('affine-slash-menu').waitFor({ state: 'attached' })
    await page.keyboard.press('Enter')
    const table = editor.locator('affine-database')
    await table.locator('data-view-table-row').first().waitFor()
    // The package suite covers typing, adding tags, and changing views. Seed
    // this specific row in the live BlockSuite store to test Core round trips.
    const rowId = await table.evaluate((el, id) => {
      const first = el.model.children[0]
      first.text.insert('공개할 원고 ', 0)
      first.text.insert(' ', first.text.length, { reference: { pageId: id, type: 'LinkedPage' } })
      const src = el.dataSource.value
      const column = src.propertyAdd('end', { type: 'multi-select', name: '진행 상태' })
      src.propertyDataSet(column, {
        options: [{ id: 'edit', value: '검토 중', color: 'var(--affine-tag-blue)' }]
      })
      src.cellValueChange(first.id, column, ['edit'])
      return first.id
    }, target.id)
    await expect.poll(async () => (await saved(docId)).references).toEqual([target.id])
    const source = folder + '/' + target.id + '/backlinks'
    await expect
      .poll(async () => (await api(source)).items[0]?.locations[0]?.properties?.[0]?.value)
      .toBe('검토 중')
    const dest = new URL(page.url())
    dest.searchParams.set('document', target.id)
    await page.goto(dest.href)
    await expect(headline).toHaveValue('공개 일정', { timeout: 15000 })
    await editor.getByTitle('연결된 문서').click()
    const line = editor.locator('.dp-origin-line')
    await expect(line).toContainText('진행 상태')
    await expect(line).toContainText('검토 중')
    await shot('linked-row')
    await line.click()
    await expect(headline).toHaveValue('원고 검토표')
    await expect
      .poll(() => page.evaluate(() => document.getAnimations().some((v) => v.id === 'aibo-reference')))
      .toBe(true)
    assert.equal((await api(source)).items[0].locations[0].blockId, rowId)
    await shot('linked-row-active')
  })
})

test('AF-31 · 원문 저장 요청이 실패한 상태에서 카드를 접고 직접 열어도 마지막 글을 복구한다', async (t) => {
  const { page, folder, api, btn, open, headline, saved, failure, editor } = await mounted(t)
  await failure('included-recovery', async () => {
    const target = await api(folder, { title: '제목 교정', initialText: '현재 내용' })
    const id = await open()
    await headline.fill('회의록')
    await saved(id)
    await editor.getByTitle('연결된 문서').click()
    await btn('문서 카드 넣기').click()
    await btn('제목 교정').click()
    const card = editor.locator('aibo-page-card[data-block-id]').first()
    await card.getByRole('button', { name: '포함하여 편집' }).click()
    const line = card.locator('[data-aibo-embedded] affine-paragraph').first()
    await expect(line).toContainText('현재 내용', { timeout: 12000 })
    const child = folder + '/' + target.id
    await expect.poll(async () => (await api(child)).revision).toBeGreaterThan(1)
    const block = '**' + child
    const deny = (r) => (r.request().method() === 'PUT' ? r.abort() : r.continue())
    await page.route(block, deny)
    await line.click()
    await page.keyboard.press('End')
    await page.keyboard.insertText(' · 저장 전에 끊김')
    await expect(card.getByRole('button', { name: '다시 시도' })).toBeVisible()
    await card.getByRole('button', { name: '카드로 보기' }).click()
    await expect(line).toHaveCount(0)
    const drafts = () =>
      page.evaluate(
        () => Object.keys(sessionStorage).filter((key) => key.startsWith('aibo:included:')).length
      )
    await expect.poll(drafts).toBe(1)
    assert(!(await api(child)).plainText.includes('끊김'))
    await page.unroute(block, deny)
    await card.locator('.aibo-card-title').click()
    await expect(headline).toHaveValue('제목 교정')
    await expect(editor.locator('affine-paragraph').first()).toContainText('현재 내용 · 저장 전에 끊김')
    await expect.poll(async () => (await api(child)).plainText).toContain('현재 내용 · 저장 전에 끊김')
    await expect.poll(drafts).toBe(0)
  })
})

test('첨부가 끝날 때 다른 프로젝트나 이슈를 열어도 최초 문서에 한 번만 저장하고 보기 전환도 이어간다', async (t) => {
  const { page, editor, folder, api, btn, doc, project, open, saved, failure, headline } =
    await mounted(t)
  await failure('attachment-background', async () => {
    const id = await open()
    await headline.fill('취재 메모')
    await headline.press('Enter')
    await page.keyboard.insertText('현장 기록')
    await saved(id)
    let posts = 0
    async function startUpload(name, picture = false) {
      const release = Promise.withResolvers()
      const waiting = Promise.withResolvers()
      t.after(() => {
        release.resolve()
      })
      const action = picture ? '이미지' : '파일 첨부'
      const buffer = picture ? imageFixture : Buffer.from('승인되지 않은 송출 없음')
      const mimeType = picture ? 'image/png' : 'text/plain'
      await page.route(
        '**/files?documentAsset=*',
        async (route) => {
          posts++
          waiting.resolve()
          await release.promise
          await route.continue()
        },
        { times: 1 }
      )
      await doc.locator('affine-paragraph').filter({ hasText: '현장 기록' }).first().click()
      const chooser = page.waitForEvent('filechooser')
      await btn(action).click()
      await (await chooser).setFiles({ name, mimeType, buffer })
      await Promise.race([
        waiting.promise,
        page.waitForTimeout(5000).then(() => {
          throw Error('첨부 시작 시간 초과')
        })
      ])
      await expect(editor.locator('.dp-saved')).not.toHaveText('저장됨')
      return () => release.resolve()
    }
    const back = await startUpload('일정.txt')
    await page.getByTestId('nav-issues').click()
    await expect(editor).toHaveCount(0)
    back()
    const read = () => api(folder + '/' + id)
    await expect.poll(async () => (await read()).plainText).toContain('일정.txt')
    await page.keyboard.press('Escape')
    await expect(doc.locator('affine-attachment')).toHaveCount(1)
    const revision = (await read()).revision
    const resume = await startUpload('현장.png', true)
    await project('별도 기록', 'OUT')
    await expect(editor).toHaveCount(0)
    resume()
    await expect.poll(async () => (await read()).revision).toBeGreaterThan(revision)
    await expect(editor).toHaveCount(0)
    await page.locator('.d-rail').getByTitle('기록실', { exact: true }).click()
    await expect(doc.locator('affine-image img').first()).toBeVisible()
    const done = await startUpload('확인 사항.txt')
    await btn('캔버스 보기').click()
    done()
    await expect(doc.locator('affine-edgeless-note').first()).toBeVisible()
    await btn('페이지 보기').click()
    await expect(doc.locator('affine-attachment')).toHaveCount(2)
    await page.reload()
    await expect(headline).toHaveValue('취재 메모')
    await expect(doc.locator('affine-attachment')).toHaveCount(2)
    await expect(doc.locator('affine-image img').first()).toBeVisible()
    assert.match((await saved(id)).plainText, /현장 기록/)
    assert.equal(posts, 3)
  })
})

async function includeInNewPage({ page, editor, headline, open, btn, saved }, title) {
  const id = await open()
  await headline.fill('편집 기록')
  await headline.press('Enter')
  await page.keyboard.insertText('공유할 문장')
  await saved(id)
  await editor.getByTitle('연결된 문서').click()
  await btn('문서 카드 넣기').click()
  const search = editor.getByLabel('연결할 문서 찾기')
  await search.fill(title)
  await search.press('Enter')
  const card = editor.locator('aibo-page-card[data-block-id]').first()
  await card.getByRole('button', { name: '포함하여 편집' }).press('Enter')
  const child = card.locator('[data-aibo-embedded]')
  await expect(child.locator('affine-paragraph').first()).toBeVisible({ timeout: 15000 })
  return { card, child, parentId: id }
}

test('AF-31 · 포함된 원고 안의 @참조에 원격 제목 변경과 휴지통 이동 및 복원을 반영한다', async (t) => {
  const host = await mounted(t)
  const { page, api, folder, headline, open, failure } = host
  await failure('nested-reference', async () => {
    const target = await api(folder, { title: '인용 자료' })
    const path = folder + '/' + target.id
    const update = async (change) =>
      api(path, { revision: (await api(path)).revision, ...change }, 'PUT')
    const source = folder + '/' + (await open())
    await headline.fill('참조 원고')
    await headline.press('Enter')
    await page.keyboard.insertText('인용')
    await page.keyboard.type(' @', { delay: 75 })
    await page
      .locator('affine-linked-doc-popover')
      .getByText('인용 자료', { exact: true })
      .first()
      .waitFor()
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await api(source)).references).toEqual([target.id])

    const { child } = await includeInNewPage(host, '참조 원고')
    const ref = child.locator('.affine-reference-title')
    await expect(ref).toHaveText('인용 자료')
    const mountedChild = await child.elementHandle()
    await update({ title: '수정된 자료' })
    await expect(ref).toHaveText('수정된 자료')
    await update({ archived: true })
    await expect(ref).toHaveText('접근할 수 없는 문서')
    assert.deepEqual((await api(source)).references, [])
    await update({ archived: false })
    await expect(ref).toHaveText('수정된 자료')
    assert.deepEqual((await api(source)).references, [target.id])
    assert.ok(await mountedChild.evaluate((el) => el.isConnected))
  })
})

test('AF-31/43 · 인쇄와 PNG에는 연결된 원고 제목만 남기고 포함한 본문은 제외한다', async (t) => {
  const host = await mounted(t)
  const { page, api, folder, btn, failure } = host
  await failure('export-included', async () => {
    const target = await api(folder, { title: '작업 원본', initialText: '별도 원고의 문장' })
    const path = folder + '/' + target.id
    const { card, child } = await includeInNewPage(host, target.title)
    await expect(child).toContainText('별도 원고의 문장')
    const share = async (action) => {
      await btn('공유 및 내보내기').click()
      await btn(action).click()
    }
    const png = async () => {
      const file = page.waitForEvent('download', { timeout: 15000 })
      await share('PNG 다운로드')
      const bytes = await readFile(await (await file).path())
      assert.equal(bytes.readUInt32BE(0), 0x89504e47)
      return bytes
    }
    const before = await png()
    await api(path, { revision: (await api(path)).revision, title: '최종 원본' }, 'PUT')
    await expect(card.locator('.aibo-card-title')).toHaveText('최종 원본')
    const after = await png()
    assert.ok(!before.equals(after), 'renaming the linked document must change its rendered title')

    await expect(child).toHaveAccessibleName('포함된 문서 · 최종 원본')
    await page.evaluate(() => {
      // Capture the sanitized output at print time without opening an OS print dialog.
      const descriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')
      Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
        ...descriptor,
        get() {
          const view = descriptor.get.call(this)
          if (this.title === '문서 출력' && view)
            view.print = () => {
              window.printSample = view.document.body.innerText
              view.dispatchEvent(new Event('afterprint'))
            }
          return view
        }
      })
    })
    await share('인쇄')
    await expect
      .poll(() => page.evaluate(() => window.printSample))
      .toMatch(/공유할 문장[\s\S]*최종 원본/)
    assert.doesNotMatch(
      await page.evaluate(() => window.printSample),
      /작업 원본|별도 원고의 문장|카드로 보기/
    )
    await card.getByRole('button', { name: '카드로 보기' }).click()
    await expect(child).toHaveCount(0)
    assert.ok(after.equals(await png()), 'expanding the child must not add its body to the image')
    await api(path, { revision: (await api(path)).revision, archived: true }, 'PUT')
    await expect(card.locator('.aibo-card-title')).toHaveText('접근할 수 없는 문서')
    await share('인쇄')
    await expect.poll(() => page.evaluate(() => window.printSample)).toContain('접근할 수 없는 문서')
    assert.doesNotMatch(await page.evaluate(() => window.printSample), /최종 원본|별도 원고의 문장/)
  })
})

test('AF-31 · 전역 화면과 다른 프로젝트에서 돌아오면 부모 선택 대신 포함된 원고의 커서로 입력한다', async (t) => {
  const { page, api, folder, open, headline, editor, btn, saved, project, failure } = await mounted(t)
  await failure('included-caret', async () => {
    const target = await api(folder, { title: '독립 원고', initialText: '원본 문장.' })
    const childPath = folder + '/' + target.id
    const id = await open()
    await headline.fill('자료 검토')
    await headline.press('Enter')
    const parentText = '지우면 안 될 문장'
    const key = page.keyboard
    await key.insertText(parentText)
    await saved(id)
    await editor.getByTitle('연결된 문서').click()
    await btn('문서 카드 넣기').click()
    const search = editor.getByLabel('연결할 문서 찾기')
    await search.fill(target.title)
    await search.press('Enter')
    const card = editor.locator('aibo-page-card[data-block-id]').first()
    await card.getByRole('button', { name: '포함하여 편집' }).click()
    const child = card.locator('[data-aibo-embedded] affine-paragraph').first()
    await expect(child).toContainText('원본 문장.', { timeout: 12000 })
    const parent = editor.locator('affine-paragraph').first()
    await expect(parent).toContainText(parentText)
    const before = await saved(id)
    await parent.click()
    await key.press('End')
    await key.press('Shift+Home')
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe(parentText)
    await child.click()
    await key.press('End')
    await key.press('ArrowLeft')
    await key.insertText(' 수정 중')
    const childText = async () => (await api(childPath)).plainText
    await expect.poll(childText).toBe('원본 문장 수정 중.')

    const resume = async (input, expected) => {
      await expect(card.locator('[data-aibo-embedded] affine-page-root')).toBeFocused()
      await expect
        .poll(() =>
          child.evaluate((el) => {
            const selection = getSelection()
            return selection?.isCollapsed && el.contains(selection.focusNode)
          })
        )
        .toBe(true)
      await key.type(input)
      await expect.poll(childText).toBe(expected)
      assert.equal((await api(folder + '/' + id)).plainText, before.plainText)
    }
    await page.getByTestId('nav-issues').click()
    await expect(page.locator('.d-global')).toBeVisible()
    await key.press('Escape')
    await resume('NEW', '원본 문장 수정 중NEW.')
    await project('녹음실', 'REC')
    await page.locator('.d-rail').getByTitle('기록실', { exact: true }).click()
    await resume('NEXT', '원본 문장 수정 중NEWNEXT.')
    await page.reload()
    await expect(child).toContainText('원본 문장 수정 중NEWNEXT.', { timeout: 15000 })
    await expect(parent).toContainText(parentText)
    assert.equal((await api(folder + '/' + id)).plainText, before.plainText)
  })
})

async function chooseAttachment(page, scope, name) {
  const add = scope.getByRole('button', { name: '파일 첨부', exact: true })
  if (!(await add.isVisible()))
    await scope.getByRole('button', { name: '편집 도구 더 보기', exact: true }).click()
  const request = page.waitForEvent('filechooser')
  await add.click()
  await (await request).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(name) })
}

test('포함 문서의 첨부 재시도 중에도 글은 저장되고 카드를 다시 열 수 있다', async (t) => {
  const host = await mounted(t)
  const { page, api, folder, btn, editor, failure } = host
  await failure('retry-embedded', async () => {
    const original = await api(folder, { title: '시안', initialText: '교정 전' })
    const { child, card } = await includeInNewPage(host, '시안')
    const line = child.locator('affine-paragraph').first()
    let posts = 0
    await page.route('**/files?documentAsset=*', (r) => {
      posts++
      return r.abort('failed')
    })
    for (const [i, fold] of [true, false].entries()) {
      await page.setViewportSize({ width: fold ? 1366 : 390, height: 800 })
      await line.click()
      await chooseAttachment(page, child, '거절.txt')
      await expect(child.getByRole('button', { name: '다시 시도', exact: true })).toBeVisible()
      await line.click()
      await page.keyboard.press('End')
      await page.keyboard.insertText(' 확인' + i)
      await page.keyboard.press('Control+s')
      const read = async () => (await api(folder + '/' + original.id)).plainText
      await expect.poll(read).toContain('확인' + i)
      // The original has saved while this attachment still needs a choice.
      // Neither the status nor the error can cover the nested editor tools.
      // On a wide screen every tool has its place and nothing is folded away.
      const more = child.getByRole('button', { name: '편집 도구 더 보기', exact: true })
      if (!fold) {
        await more.click()
        await expect(more).toHaveAttribute('aria-expanded', 'true')
        await page.keyboard.press('Escape')
        await expect(more).toHaveAttribute('aria-expanded', 'false')
      } else await expect(more).toBeHidden()
      const importer = child.getByRole('button', { name: '가져오기', exact: true })
      if (await importer.isVisible()) await importer.click({ trial: true })
      await child.getByRole('button', { name: '다시 시도', exact: true }).click({ trial: true })
      await page.setViewportSize({ width: 1366, height: 800 })
      if (fold) {
        await card.getByRole('button', { name: '카드로 보기' }).click()
        await expect(child).toHaveCount(0)
        await card.getByRole('button', { name: '포함하여 편집' }).click()
      } else {
        await page.getByTestId('nav-issues').click()
        await expect(editor).toHaveCount(0)
        await page.keyboard.press('Escape')
      }
      await expect(line).toContainText('확인' + i, { timeout: 10000 })
      assert.doesNotMatch(await read(), /거절\.txt/)
      assert.equal(posts, i + 1)
    }
    await btn('캔버스 보기').click()
    await expect(editor.locator('affine-edgeless-note').first()).toBeVisible()
    await host.open()
  })
})

test('포함 문서의 첨부 오류 직후 재시도와 취소가 첫 클릭에 동작한다', async (t) => {
  const host = await mounted(t)
  const { page, api, folder, failure } = host
  await failure('immediate-attachment', async () => {
    const original = await api(folder, { title: '녹음 원고', initialText: '본문' })
    const { child } = await includeInNewPage(host, '녹음 원고')
    const line = child.locator('affine-paragraph').first()
    const posts = []
    await page.route('**/files?documentAsset=*', (r) => {
      posts.push(new URL(r.request().url()).searchParams.get('documentAsset'))
      return posts.length === 2 ? r.continue() : r.abort('failed')
    })
    await page.setViewportSize({ width: 390, height: 800 })
    const read = async () => (await api(folder + '/' + original.id)).plainText
    const row = child.locator('.aibo-uploads [role=group]')
    const clickOnce = async (name) => {
      const button = row.getByRole('button', { name, exact: true })
      await expect(button).toBeVisible()
      await expect(page.locator('.d-toast')).toHaveCount(0)
      const { x, y, width, height } = await button.boundingBox()
      // A locator click could silently wait until an overlapping toast expired.
      assert.equal(
        await page.evaluate(
          ([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.textContent,
          [x + width / 2, y + height / 2]
        ),
        name
      )
      await page.mouse.click(x + width / 2, y + height / 2)
      await expect(row).toHaveCount(0)
    }
    await line.click()
    await chooseAttachment(page, child, '회의 녹음 수정사항 최종 원고.txt')
    await expect(row).toContainText('저장 실패')
    await line.click()
    await page.keyboard.press('End')
    await page.keyboard.insertText(' 검토함')
    await page.keyboard.press('Control+s')
    await expect.poll(read).toContain('검토함')
    await clickOnce('다시 시도')
    await expect.poll(read).toContain('최종 원고.txt')
    await expect(page.locator('.d-toast')).toHaveCount(0)
    await line.click()
    await chooseAttachment(page, child, '취소할 파일.txt')
    await clickOnce('취소')
    assert.equal(posts.length, 3)
    assert.equal(posts[0], posts[1])
    assert.notEqual(posts[1], posts[2])
    assert.doesNotMatch(await read(), /취소할 파일/)
    await expect(child.locator('affine-attachment')).toHaveCount(1)
  })
})

for (const width of [390, 1366]) {
  for (const nested of [false, true]) {
    test(`첨부 오류에서 바로 이어 쓰기 · ${nested ? '포함 문서' : '페이지'} ${width}×800`, async (t) => {
      const host = await mounted(t)
      const { page, editor, api, open, headline, folder, saved, failure } = host
      await failure(`attachment-focus-${width}-${nested}`, async () => {
        const key = page.keyboard
        const title = '수정 원고'
        let id, scope, parent
        if (nested) {
          id = (await api(folder, { title, initialText: '첫 줄\nabXY.' })).id
          const { child, parentId } = await includeInNewPage(host, title)
          scope = child
          parent = parentId
          await saved(parent)
        } else {
          id = await open()
          await headline.fill(title)
          await headline.press('Enter')
          await key.type('first')
          await key.press('Enter')
          await key.type('abXY.')
          await saved(id)
          scope = editor
        }
        await page.setViewportSize({ width, height: 800 })
        const read = async (target = id) => (await api(folder + '/' + target)).plainText
        const before = parent && (await read(parent))
        const line = scope.locator('affine-paragraph').nth(1)
        const row = scope.locator('.aibo-uploads [role=group]')
        const retry = row.getByRole('button', { name: '다시 시도' })
        const cancel = row.getByRole('button', { name: '취소' })
        const posts = []
        let accept = false
        await page.route('**/files?documentAsset=*', (route) => {
          posts.push(new URL(route.request().url()).searchParams.get('documentAsset'))
          return accept ? route.continue() : route.abort('failed')
        })
        const act = async (keyboard, button, action = 'Enter') => {
          if (keyboard) {
            for (const step of ['Alt+F10', 'End', 'Tab']) await key.press(step)
            if (button === cancel) await key.press('Tab')
            await expect(button).toBeFocused()
            await key.press(action)
          } else {
            const { x, y, width, height } = await button.boundingBox()
            await page.mouse.click(x + width / 2, y + height / 2)
          }
        }
        let text = 'ab'
        const type = async (input) => {
          await key.type(input)
          text += input
          await expect(line).toContainText(text + '.')
          await expect.poll(async () => (await read()).split('\n')[1]).toBe(text + '.')
          if (parent) assert.equal(await read(parent), before)
        }
        await line.click()
        await key.press('End')
        for (const keyboard of [false, true]) {
          const name = keyboard ? '다음.txt' : '처음.txt'
          await chooseAttachment(page, scope, name)
          await expect(row).toContainText(name)
          // Change the selection after the failure, before entering the row.
          if (keyboard) {
            text = text.slice(0, -1)
          } else {
            await key.press('ArrowLeft')
            await key.press('Shift+ArrowLeft')
          }
          await key.press('Shift+ArrowLeft')
          await expect
            .poll(() => page.evaluate(() => getSelection().toString()))
            .toBe(keyboard ? 'c' : 'XY')
          const count = posts.length
          await act(keyboard, retry)
          await expect.poll(() => posts.length).toBe(count + 1)
          await expect(row).toContainText(name)
          await type('r')
          accept = true
          await act(keyboard, retry)
          await expect.poll(read).toContain(name)
          await type('s')
          assert.equal(posts[count], posts[count - 1])
          assert.equal(posts[count + 1], posts[count - 1])
          accept = false
          await chooseAttachment(page, scope, '취소.txt')
          await expect(row).toContainText('취소.txt')
          await act(keyboard, cancel, 'Space')
          await type('c')
        }
        await chooseAttachment(page, scope, '닫기.txt')
        await expect(row).toContainText('닫기.txt')
        await act(true, retry, 'Escape')
        await type('e')
        await expect(row).toHaveCount(0)
        assert.equal(posts.length, 9)
        assert.doesNotMatch(await read(), /취소\.txt|닫기\.txt/)
        await page.reload()
        await expect(line).toContainText(text + '.', { timeout: 15000 })
        await expect(scope.locator('affine-attachment')).toHaveCount(2)
        if (parent) assert.equal(await read(parent), before)
      })
    })
  }
}

test('포함 문서 첨부 재시도가 끝나도 부모 입력과 전역 화면을 가로채지 않는다', async (t) => {
  const host = await mounted(t)
  const { page, editor, folder, api, failure } = host
  await failure('attachment-focus-away', async () => {
    const original = await api(folder, { title: '원고', initialText: '원본' })
    const { child, parentId: parent } = await includeInNewPage(host, original.title)
    const read = async (id) => (await api(folder + '/' + id)).plainText
    const line = child.locator('affine-paragraph').first()
    const key = page.keyboard
    await page.setViewportSize({ width: 1366, height: 800 })
    for (const navigate of [false, true]) {
      const release = Promise.withResolvers()
      t.after(() => release.resolve())
      let posts = 0
      await page.route(
        '**/files?documentAsset=*',
        async (route) => {
          if (++posts === 1) return route.abort('failed')
          await release.promise
          await route.continue()
        },
        { times: 2 }
      )
      const name = navigate ? '이동.txt' : '작성.txt'
      await line.click()
      await key.press('End')
      await chooseAttachment(page, child, name)
      await child.locator('.aibo-uploads').getByRole('button', { name: '다시 시도' }).click()
      await key.type('x')
      await expect.poll(() => posts).toBe(2)
      await expect(line).toContainText(navigate ? '원본xx' : '원본x')
      if (navigate) {
        await page.getByTestId('nav-issues').click()
        await expect(editor).toHaveCount(0)
      } else {
        await editor.locator('affine-paragraph').first().click()
        await key.press('End')
        await key.type('a')
      }
      release.resolve()
      await expect.poll(() => read(original.id)).toContain(name)
      if (navigate) {
        await expect(page.locator('.d-global')).toBeVisible()
        await expect(editor).toHaveCount(0)
        await key.press('Escape')
        await expect(line).toContainText('원본xx', { timeout: 15000 })
      } else {
        await key.type('b')
        await expect.poll(() => read(parent)).toContain('공유할 문장ab')
      }
      assert.equal(posts, 2)
    }
    assert.equal((await read(original.id)).split('\n')[0], '원본xx')
    assert.doesNotMatch(await read(parent), /원본|이동\.txt|작성\.txt/)
    await expect(child.locator('.aibo-uploads [role=group]')).toHaveCount(0)
  })
})

test('첨부하던 문단을 지워도 같은 문서의 원래 위치에 파일을 한 번 남긴다', async (t) => {
  const { page, editor, doc, headline, open, saved, failure } = await mounted(t)
  await failure('gone-paragraph', async () => {
    const id = await open()
    await headline.fill('인터뷰 일정')
    await headline.press('Enter')
    await page.keyboard.insertText('첫 줄')
    await page.keyboard.press('Enter')
    await page.keyboard.insertText('삭제할 문장')
    await saved(id)
    const anchor = doc.locator('affine-paragraph').filter({ hasText: '삭제할 문장' }).first()
    await anchor.click()
    const block = await anchor.getAttribute('data-block-id')
    assert.ok(block)
    let posts = 0
    const hold = Promise.withResolvers()
    t.after(() => {
      hold.resolve()
    })
    await page.route('**/files?documentAsset=*', async (r) => {
      posts++
      await hold.promise
      await r.continue()
    })
    await chooseAttachment(page, editor, '회의.txt')
    await expect.poll(() => posts).toBe(1)
    await anchor.click()
    await page.keyboard.press('End')
    await page.keyboard.press('Shift+Home')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
    await expect(doc.locator('[data-block-id="' + block + '"]')).toHaveCount(0)
    hold.resolve()
    const file = doc.locator('affine-attachment')
    await expect(file).toHaveCount(1)
    await expect(file).toContainText('회의.txt')
    await expect(page.getByText(/첨부할 문단이 사라져/)).toBeVisible()
    const written = await saved(id)
    assert.ok(written.plainText.includes('첫 줄'))
    assert.ok(!written.plainText.includes('삭제할 문장'))
    await page.reload()
    await expect(headline).toHaveValue('인터뷰 일정')
    await expect(file).toHaveCount(1)
    await expect(file).toContainText('회의.txt')
    assert.equal(posts, 1)
  })
})
