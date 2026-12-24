import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { createAnchor } from '../../../apps/core/src/desk/tabs.ts'
import { membership } from '../../../apps/core/src/security/identity.ts'
import { desktop } from './fixture.mjs'

test('Aibo · create with a name, keep chat and tabs separate, share project home and restore the last area', async (t) => {
  const {
    page,
    root,
    button,
    field,
    dialog,
    active,
    tab,
    api,
    ws,
    response,
    ctx,
    id: doc1
  } = await desktop(t)
  await page.locator('.d-rail').getByTitle('프로젝트 만들기').click()
  await field('프로젝트 이름').fill('주간 기획')
  await expect(field('이슈 키')).toHaveCount(0)
  const res = await response(ws + '/projects', () => field('프로젝트 이름').press('Enter'))
  const project = await res.json()
  assert.match(project.keyPrefix, /^[A-Z][A-Z0-9]{0,9}$/)
  await expect(active).toHaveAttribute('data-project', project.id)
  await page.getByTestId('project-switch-doc').click()
  await expect(active).toHaveAttribute('data-area', 'main')
  const doc = await response(root + '/documents', () => button('새 문서').click())
  const { id } = await doc.json()
  await field('문서 제목').fill('공통 자료')
  await page.keyboard.press('Control+s')
  await expect.poll(async () => (await api(root + '/documents/' + id)).title).toEqual('공통 자료')
  await field('아이보에게 질문').fill('이어 쓸 대화')
  await active.getByTitle('새 탭').click()
  await expect(dialog.getByText(/공통 자료|자료 추가|파일 \/ 미디어/)).toHaveCount(0)
  await response(root + '/tabs', () => button('웹 브라우저').click(), 'PUT')
  await field('웹 주소').fill('탭의 초안')
  await button('작업공간 추가').click()
  await field('작업공간 이름').fill('연구')
  const added = await response(root + '/areas', () =>
    dialog.getByRole('button', { name: '추가', exact: true }).click()
  )
  const area = await added.json()
  await expect(active).toHaveAttribute('data-area', area.id)
  await expect(tab('웹 브라우저')).toHaveCount(0)
  await expect(field('아이보에게 질문')).toHaveValue('')
  await expect(active.locator('[data-card-id="' + id + '"]').first()).toContainText('공통 자료')
  // A session card as an earlier version left it in this work area.
  const actor = await membership(ctx.db, await api('/api/auth/me'), ws.split('/').at(-1), true, doc1)
  const { id: anchorId } = await createAnchor(ctx, { ...actor, areaId: area.id }, doc1, {
    title: '문서 검토',
    goalPrompt: '문서 검토'
  })
  await expect(active.locator('article[data-anchor="' + anchorId + '"]')).toBeVisible()
  await active.locator('article[data-anchor="' + anchorId + '"] [data-action=open]').click()
  await response(root + '/tabs?area=' + area.id, () => button('웹 브라우저').click(), 'PUT')
  await expect(button('제어권 인수')).toBeVisible()
  await button('기본 작업공간').click()
  await expect(active).toHaveAttribute('data-area', 'main')
  await expect(field('웹 주소')).toHaveValue('탭의 초안')
  await expect(field('아이보에게 질문')).toHaveValue('이어 쓸 대화')
  await expect(button('제어권 인수')).toHaveCount(0)
  await button('연구 작업공간').click()
  await page.reload()
  await expect(active).toHaveAttribute('data-area', area.id)
  await expect(tab('웹 브라우저')).toHaveAttribute('aria-selected', 'true')
  await expect(button('제어권 인수')).toBeVisible()
  await page.setViewportSize({ width: 600, height: 400 })
  // The settings stay in reach when the projects are more than the window has room for.
  const [rail, foot] = [page.locator('.d-rail'), page.locator('.d-rail-foot button').last()]
  await expect.poll(async () => (await foot.boundingBox()).y).toBeLessThan(370)
  assert(
    await rail.evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollWidth === el.clientWidth)
  )
  await button('기본 작업공간').click()
  await expect(active).toHaveAttribute('data-area', 'main')
  await active.getByTitle('새 탭').click()
  await expect(dialog.getByRole('button', { name: '터미널', exact: true })).toBeVisible()
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
})

/** Holds what is sent to a path until it is let go. */
async function deferPost(t, page, path) {
  const queued = Promise.withResolvers(),
    release = Promise.withResolvers()
  t.after(() => release.resolve())
  await page.route(
    (url) => url.pathname === path,
    async (r) => {
      if (r.request().method() !== 'POST') return r.continue()
      queued.resolve()
      await release.promise
      await r.continue()
    }
  )
  return { sent: queued.promise, release: release.resolve }
}

const written = [
  { calls: [{ name: 'write_document', args: { title: '검색 결과 정리', text: '첫 줄' } }] },
  { text: '문서를 만들었어요.' }
]

test('A late answer stays with the work area it was asked in and leaves the present one alone', async (t) => {
  const { page, button, field, dialog, active, root, response, tab } = await desktop(t, undefined, {
    aibo: [...written]
  })
  const delayed = await deferPost(t, page, root + '/instructions')
  const chat = field('아이보에게 질문')
  await chat.fill('검색 결과를 문서로 정리해 줘')
  await chat.press('Enter')
  await delayed.sent
  await button('작업공간 추가').click()
  await field('작업공간 이름').fill('초안')
  const extra = await (
    await response(root + '/areas', () =>
      dialog.getByRole('button', { name: '추가', exact: true }).click()
    )
  ).json()
  await expect(active).toHaveAttribute('data-area', extra.id)
  await response(root + '/tabs?area=' + extra.id, () => page.keyboard.press('Control+t'), 'PUT')
  await expect(tab('웹 브라우저')).toBeVisible()
  await chat.fill('현재 쓰는 중')
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname === root + '/instructions')
  delayed.release()
  await (await answered).finished()
  await expect(active).toHaveAttribute('data-area', extra.id)
  await expect(tab('웹 브라우저')).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('[data-active-document]')).toHaveCount(0)
  await expect(page.locator('[data-result=document]')).toHaveCount(0)
  await expect(chat).toHaveValue('현재 쓰는 중')
  await button('기본 작업공간').click()
  await expect(active).toHaveAttribute('data-area', 'main')
  await page.locator('[data-result=document]').click()
  await expect(active.locator('[data-active-document]')).toBeVisible()
  await button('초안 작업공간').click()
  await expect(chat).toHaveValue('현재 쓰는 중')
})

test('Somebody who went on to another project is told that an answer arrived and can go there', async (t) => {
  const { page, button, field, active, root, project, id } = await desktop(t, undefined, {
    aibo: [...written]
  })
  const delayed = await deferPost(t, page, root + '/instructions')
  const chat = field('아이보에게 질문')
  await chat.fill('검색 결과를 문서로 정리해 줘')
  await chat.press('Enter')
  await delayed.sent
  const other = await project('음성 모델 검수', 'VOICE')
  await chat.fill('새 프로젝트 초안')
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname === root + '/instructions')
  delayed.release()
  await (await answered).finished()
  await expect(active).toHaveAttribute('data-project', other)
  await expect(chat).toHaveValue('새 프로젝트 초안')
  const arrived = page.locator('.d-toast').filter({ hasText: '문서를 만들었어요.' })
  await expect(arrived.locator('small')).toHaveText('기록실')
  await button('결과 보기').click()
  await expect(active).toHaveAttribute('data-project', id)
  // What she wrote lies unfolded on the canvas.
  await expect(active.locator('article[data-card-id]').filter({ hasText: '첫 줄' })).toBeVisible()
})

for (const next of ['board', 'channel']) {
  test('Mention waits for a click after leaving the conversation for another ' + next, async (t) => {
    let issue
    const { page, title, field, button, active, root, api, id, ws, frame } = await desktop(
      t,
      undefined,
      {
        aibo: [
          () => ({ calls: [{ name: 'read', args: { things: [issue.issueKey] } }] }),
          () => ({ text: issue.title + ' · 할 일' })
        ]
      }
    )
    issue = await api(root + '/issues', { title: '문서 전달' })
    const room = await api(ws + '/channels', { kind: 'public', name: '확인', projectId: id })
    await title('채널').click()
    await page.locator('.bz-room').filter({ hasText: room.name }).click()
    await field('메시지').fill('@아')
    await page.getByRole('option', { name: '@아이보' }).click()
    await field('메시지').pressSequentially(issue.issueKey)
    const delayed = await deferPost(t, page, ws + '/channels/' + room.id + '/messages')
    await button('보내기').click()
    await delayed.sent
    if (next === 'channel') {
      await api(ws + '/channels', { kind: 'public', name: '기획', projectId: id })
      await page.locator('.bz-room').filter({ hasText: '기획' }).click()
      await field('메시지').fill('기획 채널 초안')
    } else {
      await page.keyboard.press('Escape')
      await field('아이보에게 질문').fill('정리 중')
    }
    const event = frame('aibo:spotlight')
    delayed.release()
    const spot = await event
    assert.equal(spot.tabId, 'channels')
    assert.equal(spot.channelId, room.id)
    await expect(button('답글 보기')).toBeVisible()
    if (next === 'channel') {
      await expect(field('메시지')).toHaveValue('기획 채널 초안')
      await expect(page.locator('.aw-thread')).toHaveCount(0)
    } else {
      await expect(active).toHaveAttribute('data-project', id)
      await expect(field('아이보에게 질문')).toHaveValue('정리 중')
    }
    await button('답글 보기').click()
    await expect(page.locator('.aw-thread article.aw-focus')).toContainText(issue.title)
  })
}
