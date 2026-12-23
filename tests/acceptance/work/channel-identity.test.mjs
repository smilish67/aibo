import test from 'node:test'
import assert from 'node:assert/strict'
import { expect } from 'playwright/test'
import { build } from 'vite'
import { desktop } from '../desktop/fixture.mjs'

// Supply only the changing host prop. Keep the real session, client, socket and SQLite Core.
async function mountChannels(page, projectId) {
  const entry = 'virtual:channel-identity'
  const { output } = await build({
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'channel-identity',
        resolveId: (id) => (id === entry ? id : null),
        load: (id) =>
          id === entry
            ? `
        import '@aibo/words/test/page'
        import { createElement } from 'react'
        import { createRoot } from 'react-dom/client'
        import { ChannelsView } from '@aibo/work-ui'
        import { WorkspaceClient, request } from '@aibo/client'
        async function start() {
          const { user } = await request('/api/auth/me')
          const [workspace] = await request('/api/workspaces')
          const client = new WorkspaceClient(workspace.id, user.id)
          client.start()
          const root = createRoot(document.getElementById('root'))
          window.showCompanion = companionName => root.render(createElement(ChannelsView, {
            workspaceId: workspace.id, userId: user.id, client, companionName,
            currentProjectId: ${JSON.stringify(projectId)}
          }))
          window.showCompanion()
        }
        void start()
      `
            : null
      }
    ],
    build: { write: false, rollupOptions: { input: entry } }
  })
  const script = await page.locator('script[type=module][src]').first().getAttribute('src')
  // The app's own entry loads its styles together with the rest of the app, so this one brings them.
  const look =
    output.find((x) => x.fileName.endsWith('.css')).source + 'body{margin:0}#root{height:100dvh}'
  const dress = `document.head.append(Object.assign(document.createElement('style'), { textContent: ${JSON.stringify(look)} }))\n`
  await page.route(new URL(script, page.url()).href, (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: dress + output.find((x) => x.isEntry).code
    })
  )
  await page.goto(new URL(page.url()).origin)
  return (name) => page.evaluate((value) => window.showCompanion(value), name)
}

test('T2.2 · live channel identity preserves the shared mention, human author and reply draft', async (t) => {
  const { page, api, ws, id, field, button, response } = await desktop(t)
  const room = await api(ws + '/channels', { name: '작업실', projectId: id })
  const path = ws + '/channels/' + room.id + '/messages'
  await page.setViewportSize({ width: 600, height: 400 })
  const show = await mountChannels(page, id)
  const input = field('메시지')
  await input.waitFor()
  await show('루나')
  await expect(page.locator('.bz-begin')).toContainText('@아이보로 부르면')
  await input.fill('@루나')
  await expect(page.getByRole('option', { name: '@아이보' })).toHaveCount(0)
  await input.fill('')
  await button('멘션').click()
  const option = page.getByRole('option', { name: '@아이보', exact: true })
  await expect(option).toContainText('루나')
  await expect(option).toHaveAccessibleDescription('루나')
  await input.press('Tab')
  await expect(input).toHaveValue('@아이보 ')
  await page.keyboard.insertText('남은 이슈')
  const source = await (await response(path, () => input.press('Enter'))).json()
  assert.equal(source.contentMd, '@아이보 남은 이슈')
  const row = page.locator('.aw-conversation article')
  await expect(row).toHaveCount(1)
  await expect(row.locator('.aw-meta strong')).toHaveText('검수자')
  await expect(row.locator('.bz-stack .aw-avatar')).toHaveAttribute('title', '루나')
  await row.locator('.aw-reply').click()
  const answer = page.locator('.aw-thread article').last()
  const author = answer.locator('.aw-meta strong')
  await expect(author).toHaveText('루나')
  await answer.press('t')
  const reply = field('스레드 답장')
  await reply.fill('이어서 확인')
  await show('  하늘  ')
  await expect(author).toHaveText('하늘')
  await expect(answer.locator('.aw-avatar')).toHaveAttribute('title', '하늘')
  await expect(page.locator('.aw-thread .aw-composer .bz-context')).toContainText('하늘 님에게 답글')
  await expect(reply).toBeFocused()
  await expect(reply).toHaveValue('이어서 확인')
  await show('  ')
  await expect(author).toHaveText('아이보')
  await show()
  await expect(author).toHaveText('아이보')
  await show('루나')
  await reply.press('Enter')
  await expect(page.locator('.aw-thread article .bz-context')).toContainText('루나 ·')
  await button('스레드 닫기').click()
  await input.fill('/agent')
  await expect(page.getByRole('option', { name: '/agent' })).toContainText('루나')
  await input.press('Enter')
  await expect(input).toHaveValue('@아이보 ')
  await input.fill('')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.locator('.bz-side-head').getByRole('button', { name: /활동/ }).click()
  await page.getByLabel('발신자').selectOption('agents')
  await expect(page.locator('.bz-event small')).toContainText('루나')
  await page.keyboard.press('Escape')
  await button('새 대화').click()
  await page.getByRole('dialog').getByRole('combobox', { name: '유형' }).selectOption('solo')
  await expect(page.getByRole('dialog')).toContainText('루나 님의 답글')
  await button('대화 만들기').click()
  await expect(input).toHaveAttribute('placeholder', '루나에게 요청하기')
  await show('하늘')
  await expect(page.locator('.bz-tray')).toContainText('아이보에게 보내기 · 하늘')
  await expect(page.locator('.bz-begin')).toContainText('나와 하늘')
})
