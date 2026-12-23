import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { desktop } from './fixture.mjs'

const startWork = async () => ({ name: 'work', args: { action: 'start' } })
function workDesktop(t, decide = startWork) {
  return desktop(t, undefined, { companion: assistant({}, async () => null, decide) })
}

test('Aibo · create with a name, keep chat and tabs separate, share project home and restore the last area', async (t) => {
  const { page, root, button, field, dialog, active, tab, api, ws, response } = await workDesktop(t)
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
  await field('아이보에게 질문').fill('문서 검토 작업을 시작해 줘')
  const started = await response(root + '/instructions?area=' + area.id, () =>
    field('아이보에게 질문').press('Enter')
  )
  const { anchorId } = await started.json()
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
  await button('기본 작업공간').click()
  await expect(active).toHaveAttribute('data-area', 'main')
  await active.getByTitle('새 탭').click()
  await expect(dialog.getByRole('button', { name: '터미널', exact: true })).toBeVisible()
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
})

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

test('A late reply points to its own working folder without stealing the active desk', async (t) => {
  const { page, button, field, dialog, active, root, response, frame, tab } = await workDesktop(t)
  const delayed = await deferPost(t, page, root + '/instructions')
  await field('아이보에게 질문').fill('검색 결과 정리 작업을 시작해 줘')
  await field('아이보에게 질문').press('Enter')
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
  await response(root + '/tabs?area=' + extra.id, () => page.keyboard.press('Control+w'), 'PUT')
  await expect(button('실행 취소')).toBeVisible()
  await field('아이보에게 질문').fill('현재 쓰는 중')
  const insert = frame('aibo:insert_card'),
    spotlight = frame('aibo:spotlight')
  delayed.release()
  const card = await insert
  assert.equal(card.areaId, 'main')
  assert.equal((await spotlight).areaId, 'main')
  await expect(button('작업공간 열기')).toBeVisible()
  await expect(button('실행 취소')).toBeVisible()
  await response(root + '/tabs?area=' + extra.id, () => button('실행 취소').click(), 'PUT')
  await expect(tab('웹 브라우저')).toBeVisible()
  await expect(active).toHaveAttribute('data-area', extra.id)
  await expect(active.getByText(/검색 결과 정리/)).toHaveCount(0)
  await expect(field('아이보에게 질문')).toHaveValue('현재 쓰는 중')
  await button('작업공간 열기').click()
  await expect(active).toHaveAttribute('data-area', 'main')
  await expect(active.locator('[data-spotlight]')).toHaveAttribute('data-card-id', card.payload.blockId)
  await button('초안 작업공간').click()
  await expect(active.locator('article[data-anchor]')).toHaveCount(0)
  await expect(field('아이보에게 질문')).toHaveValue('현재 쓰는 중')
})

for (const kind of ['board', 'issues']) {
  test('A delayed ' + kind + ' reply waits for a click after a project switch', async (t) => {
    let issue
    const inspect = async () => ({
      name: 'inspect',
      args: { target: issue.issueKey, fields: ['state'] }
    })
    const { page, field, button, active, root, api, id, project, frame } = await workDesktop(
      t,
      kind === 'issues' ? inspect : startWork
    )
    if (kind === 'issues') issue = await api(root + '/issues', { title: '제안서 검토' })
    const delayed = await deferPost(t, page, root + '/instructions')
    const chat = field('아이보에게 질문')
    await chat.fill(issue ? issue.issueKey + ' 진행 상황' : '제안서 검토 작업을 시작해 줘')
    await chat.press('Enter')
    await delayed.sent
    const other = await project('음성 모델 검수', 'VOICE')
    await chat.fill('새 프로젝트 초안')
    const event = frame('aibo:spotlight')
    delayed.release()
    const target = await event
    assert.equal(target.tabId, kind)
    assert.equal(target.projectId, id)
    await expect(button('작업공간 열기')).toBeVisible()
    await expect(active).toHaveAttribute('data-project', other)
    await expect(chat).toHaveValue('새 프로젝트 초안')
    await button('작업공간 열기').click()
    if (issue) {
      await expect(page.locator('h3.aw-focus')).toContainText(issue.title)
      await page.getByTestId('project-switch-doc').click()
    } else {
      await expect(active.locator('[data-spotlight]')).toHaveAttribute('data-card-id', target.blockId)
    }
    await expect(active).toHaveAttribute('data-project', id)
    await page.getByTestId('project-switch-voice').click()
    await expect(chat).toHaveValue('새 프로젝트 초안')
  })
}

for (const next of ['board', 'channel']) {
  test('Mention waits for a click after leaving the conversation for another ' + next, async (t) => {
    let issue
    let step = 0
    const companion = assistant(
      {},
      async (_actor, { references }) => {
        if (step++ === 0) {
          assert.equal(references.length, 0)
          return JSON.stringify({ scope: 'issues', key: issue.issueKey })
        }
        const { issues } = JSON.parse(references[0])
        assert.equal(issues.length, 1)
        assert.equal(issues[0].key, issue.issueKey)
        return issues[0].title + ' · ' + issues[0].state
      },
      async () => assert.fail('A mention cannot invoke tools')
    )
    const { page, title, field, button, active, root, api, id, ws, frame } = await desktop(
      t,
      undefined,
      { companion }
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
    assert.equal(step, 2)
  })
}
