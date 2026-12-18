// Browser checks over the files extracted from the Windows archive.
import assert from 'node:assert/strict'
import { join } from 'node:path'

export async function workspaceJourney(page) {
  // Interact with shipped code and the actual private SQLite Core without a staging seed.
  await page.setViewportSize({ width: 1440, height: 920 })
  const button = (name, p = page) => p.getByRole('button', { name, exact: true })
  const field = (name, p = page) => p.getByLabel(name, { exact: true }).filter({ visible: true })
  const globalView = (name, p = page) => p.getByTitle(name, { exact: true }).click()
  const shot = async (name, p = page) => {
    if (process.env.AIBO_PACKAGE_SHOTS)
      await p.screenshot({
        path: join(process.env.AIBO_PACKAGE_SHOTS, name + '.png'),
        animations: 'disabled'
      })
  }
  const expectSaved = async () =>
    page
      .locator('.dp-page:visible .dp-saved')
      .getByText('저장됨', { exact: true })
      .or(page.locator('.dp-page:visible .dp-saved').filter({ hasText: '저장됨' }))
      .first()
      .waitFor()
  await button('새 문서').click()
  const title = field('문서 제목')
  await title.fill('기획 인터뷰')
  await title.press('Enter')
  await page.keyboard.insertText('다음 주에 다시 만나기로 했다.')
  await page.keyboard.press('Control+s')
  await expectSaved()
  const saved = new URL(page.url())
  assert.ok(saved.searchParams.has('document'))
  await button('캔버스 보기').click()
  await page.locator('affine-edgeless-note').first().waitFor()
  await button('페이지 보기').click()
  const body = page.locator('.dp-page:visible affine-paragraph').first()
  await body
    .getByText(/다음 주에/)
    .first()
    .waitFor()
  assert.equal(await page.locator('.d-toast').filter({ hasText: '문서 만들기' }).count(), 0)
  await shot('page')
  await globalView('채널')
  await page.locator('.bz-sidebar').getByRole('button', { name: '새 대화', exact: true }).click()
  await field('대화 이름').fill('편집회의')
  await button('대화 만들기').click()
  const input = field('메시지')
  await input.fill('인터뷰 인용문 교정')
  await input.press('Enter')
  const msg = page.locator('article[data-delivery=sent]').filter({ hasText: '인터뷰 인용문 교정' })
  await msg.click({ button: 'right' })
  await button('이슈로 만들기').click()
  const pane = page.getByRole('complementary', { name: '이슈 상세' })
  await pane.getByRole('heading', { name: '인터뷰 인용문 교정' }).waitFor()
  await pane.getByRole('button', { name: /편집회의.*원문 보기/ }).waitFor()
  const source = new URL(page.url())
  assert.ok(source.searchParams.has('issue'))
  await field('댓글').fill('인용 범위를 확인했다.')
  await button('댓글 등록').click()
  await pane.locator('article').getByText('인용 범위를 확인했다.', { exact: true }).waitFor()
  await pane
    .locator('article')
    .getByText('인용 범위를 확인했다.', { exact: true })
    .scrollIntoViewIfNeeded()
  await shot('issue')
  await button('DOC-1 더 보기', pane).click()
  await button('삭제').click()
  await button('실행 취소').waitFor()
  await button('휴지통').click()
  const trash = page.getByRole('dialog', { name: '휴지통' })
  await button('복원', trash).waitFor()
  await shot('trash')
  await button('복원', trash).click()
  await button('복원', trash).waitFor({ state: 'detached' })
  if (await trash.isVisible()) await page.keyboard.press('Escape')
  await page.locator('.aw-open').filter({ hasText: '인터뷰 인용문 교정' }).click()
  await pane.locator('article').getByText('인용 범위를 확인했다.', { exact: true }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('issue'), source.searchParams.get('issue'))
  await pane.getByRole('button', { name: /편집회의.*원문 보기/ }).click()
  await page.locator('.aw-thread').getByText('인터뷰 인용문 교정', { exact: true }).waitFor()
  await shot('thread')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await title.waitFor()
  assert.equal(await title.inputValue(), '기획 인터뷰')
  await button('보드로 돌아가기').click()
  await page.locator('.d-desk:visible .dp-page:visible').waitFor({ state: 'detached' })
  return async (reopened) => {
    await reopened.setViewportSize({ width: 1366, height: 768 })
    await reopened.goto(saved.href)
    assert.equal(await field('문서 제목', reopened).inputValue(), '기획 인터뷰')
    assert.match(
      await reopened.locator('.dp-page:visible affine-paragraph').first().innerText(),
      /다음 주에 다시 만나기로 했다/
    )
    await reopened.goto(source.href)
    const restored = reopened.getByRole('complementary', { name: '이슈 상세' })
    await restored.locator('article').getByText('인용 범위를 확인했다.', { exact: true }).waitFor()
    await restored.getByRole('button', { name: /편집회의.*원문 보기/ }).click()
    await reopened.locator('.aw-thread').getByText('인터뷰 인용문 교정', { exact: true }).waitFor()
  }
}
