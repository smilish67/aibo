import { test } from 'node:test'
import { expect } from 'playwright/test'
import { openProduct } from './fixture.ts'

// The four mandatory assertions below come verbatim from docs/UX-RULES.md.
// Establish visible controls on both shells first so missing pages cannot pass.
test('아이보 데스크톱과 모바일에서 지켜야 하는 UX 규칙', async (t) => {
  const { page, mobilePage, projects } = await openProduct(t)
  const tabs = page.getByTestId('project-tab-bar')
  const board = page.getByRole('tab', { name: '보드', exact: true })
  const panel = page.getByTestId('right-amadeus-panel')
  const authoring = page.locator('.d-board:visible')
  await expect(board).toBeVisible()
  await expect(tabs.getByRole('tab').first()).toHaveText('보드')
  await expect(tabs.getByTitle('보드 닫기')).toHaveCount(0)
  await expect(page.getByTestId('tab-item-from-project-a')).toHaveCount(1)
  await expect(authoring.getByRole('button', { name: /산출물|세션 앵커/ })).toHaveCount(0)
  await expect(authoring.getByRole('checkbox')).toHaveCount(0)
  await expect(panel).toBeVisible()
  await expect(mobilePage.getByRole('button', { name: '아이보', exact: true })).toHaveAttribute('aria-current', 'page')
  await mobilePage.getByRole('button', { name: '프로젝트', exact: true }).tap()
  await expect(mobilePage.getByText(/읽기 전용/)).toBeVisible()
  await expect(mobilePage.getByRole('button', { name: /아이보에게 수정 요청/ })).toHaveCount(1)
  await expect(mobilePage.locator('.board [contenteditable="true"],.board [role=toolbar]')).toHaveCount(0)

// 1. 캔버스 툴바에 Agent-Emitted 수동 생성 버튼이 존재하지 않음
await expect(page.getByRole('button', { name: /산출물 만들기|새 세션/ })).toHaveCount(0);

// 2. 전역 뷰(이슈/채널) 진입 시 모달이 아닌 100% 중앙 전환 + 우측 아마데우스 패널 유지
await page.getByTestId('nav-issues').click();
await expect(page.getByTestId('right-amadeus-panel')).toBeVisible();
await page.keyboard.press('Escape');
await expect(page.getByTestId('project-tab-bar')).toBeVisible();

// 3. 프로젝트 전환 시 탭 바 완전 격리 확인
await page.getByTestId('project-switch-b').click();
await expect(page.getByTestId('tab-item-from-project-a')).toHaveCount(0);

// 4. 모바일 보드는 읽기 전용이며 편집 툴바·카드 꽂기 버튼이 없음
await expect(mobilePage.getByRole('button', { name: /카드 꽂기|보드 편집/ })).toHaveCount(0);

  await expect(page.getByTestId('tab-item-from-project-b')).toHaveCount(1)
  await expect(page.getByTestId('project-switch-b')).toHaveAttribute('aria-current', 'true')
  await page.getByTitle('새 탭', { exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '웹 브라우저', exact: true }).click()
  const web = tabs.getByRole('tab', { name: '웹 브라우저', exact: true })
  await expect(web).toHaveAttribute('aria-selected', 'true')
  await expect(tabs.getByRole('tab', { name: /diff|비교|변경점/i })).toHaveCount(0)
  await page.getByTestId('project-switch-a').click()
  await expect(page.getByTestId('tab-item-from-project-b')).toHaveCount(0)
  await expect(tabs.getByRole('tab')).toHaveCount(1)
  await page.getByTestId('project-switch-b').click()
  await expect(web).toHaveAttribute('aria-selected', 'true')
  for (const section of ['issues', 'channels', 'arcadia', 'apps', 'studio']) {
    await page.getByTestId('nav-' + section).click()
    await expect(page.locator('.d-global')).toBeVisible()
    await expect(panel).toBeVisible()
    await expect(tabs).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const scene = await page.locator('.d-global').boundingBox()
    const stage = await page.locator('.d-stage').boundingBox()
    const assistant = await panel.boundingBox()
    expect(scene && stage && assistant && Math.abs(scene.width - stage.width) < 2 &&
      Math.abs(scene.height - stage.height) < 2 && scene.x + scene.width <= assistant.x + 1).toBeTruthy()
    await expect(page.locator('.d-global')).not.toContainText(/API 비용 워치독|릴리즈 QA 게이트|드래곤|DR-24|예고편_v3\.srt/)
    await page.keyboard.press('Escape')
    await expect(web).toHaveAttribute('aria-selected', 'true')
  }
  const memberships = await (await page.request.get(projects)).json()
  for (const project of memberships) {
    const items = await page.request.get(projects + '/' + project.id + '/board')
    expect(items.ok()).toBeTruthy()
    expect(await items.json()).toEqual([])
  }
})
