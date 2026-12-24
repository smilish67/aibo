// Linux: run node test/local-sessions.mjs in apps/desktop/native after the desktop Vite build.
import assert from 'node:assert/strict'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { alone, install, isolate, isolated, open, stage } from './local-app.mjs'

if (!isolated) await isolate('local-sessions')
else
  test(
    'local desktop · agents go on without a tab, say when they need someone and come back',
    { timeout: 90000 },
    async (t) => {
      alone()
      const bundle = await stage()
      await t.test('kept, named, ended and resumed', (t) => journey(t, bundle))
      await t.test('given away by Aibo, which speaks up when it is done', (t) => errand(t, bundle))
    }
  )

const home = (name) => join(process.env.HOME, name)

async function journey(t, bundle) {
  await install('claude', 'test/stand-in-agent.cjs')
  let { host, page } = await open(bundle)
  t.after(() => host.close().catch(() => {}))
  const button = (name, parent = page) => parent.getByRole('button', { name, exact: true })
  const bar = () => page.getByTestId('project-tab-bar')
  const tab = (name) => bar().getByRole('tab', { name })
  const rows = () => page.locator('.d-local-terminal:visible .xterm-rows')
  const session = (name) => page.getByTestId('session').filter({ hasText: name })
  const plus = async (name) => {
    await page.getByTitle('새 탭', { exact: true }).click()
    await button(name, page.getByRole('dialog', { name: '새 탭' })).click()
  }

  // It needs its person before anything else, and says so where the project is.
  await plus('Claude Code')
  await expect(rows()).toContainText('이 폴더를 믿나요?')
  await expect(session('Claude Code')).toContainText('확인 필요')
  await page.keyboard.press('Enter')
  await expect(rows()).toContainText('>')
  await expect(session('Claude Code')).not.toContainText('확인 필요')

  // Its own words name it. Closing the tab lets it work on.
  await writeFile(home('hold'), '')
  await page.keyboard.type('로그인 화면 고치기')
  await page.keyboard.press('Enter')
  const login = () => session('로그인 화면 고치기')
  await expect(login()).toHaveAttribute('data-state', 'working')
  await expect(tab('로그인 화면 고치기')).toBeVisible()
  await tab('로그인 화면 고치기').press('Control+w')
  await expect(tab('로그인 화면 고치기')).toHaveCount(0)
  await expect(login()).toHaveAttribute('data-state', 'working')
  await rm(home('hold'))
  await expect(login()).toHaveAttribute('data-state', 'done')
  // Opening it shows what happened meanwhile, and that is what makes it old news.
  await login().getByRole('button').first().click()
  await expect(tab('로그인 화면 고치기')).toHaveAttribute('aria-selected', 'true')
  await expect(rows()).toContainText('끝났어요.')
  await expect(login()).toHaveAttribute('data-state', 'idle')

  // The person's own name for it stays, in the list and on the tab.
  await login().click({ button: 'right' })
  await page.getByRole('menuitem', { name: '이름 바꾸기' }).click()
  await page.getByLabel('세션 이름').fill('로그인')
  await page.keyboard.press('Enter')
  await expect(tab('로그인')).toBeVisible()
  await expect(session('로그인')).toHaveCount(1)

  // Ending it is a click in the list. It waits among the past ones, and Undo brings it back.
  const end = () => button('로그인 세션 끝내기')
  await session('로그인').hover()
  await end().click()
  await expect(tab('로그인')).toHaveCount(0)
  await expect(session('로그인')).toHaveCount(0)
  await button('실행 취소', page.locator('.d-toast')).click()
  await expect(rows()).toContainText('지난 대화')
  await expect(tab('로그인')).toHaveAttribute('aria-selected', 'true')
  const history = JSON.parse((await readFile(home('.claude/history.jsonl'), 'utf8')).split('\n')[0])
  await expect(rows()).toContainText(history.sessionId)
  t.diagnostic('A session is named by its agent, goes on without a tab and resumes its conversation')

  // A window that is closed ends nothing. The next one finds the agent at work.
  await writeFile(home('hold'), '')
  await page.locator('.d-local-terminal:visible .xterm-screen').click()
  await page.keyboard.type('시험 돌리기')
  await page.keyboard.press('Enter')
  await expect(session('로그인')).toHaveAttribute('data-state', 'working')
  const [second] = await Promise.all([host.waitForEvent('window'), page.keyboard.press('Control+n')])
  second.setDefaultTimeout(8000)
  await second.locator('.d-network.online').waitFor()
  await page.close()
  page = second
  await expect(session('로그인')).toHaveAttribute('data-state', 'working')
  await rm(home('hold'))

  // The app starts again. Nothing runs, and a click continues the same conversation.
  await expect(session('로그인')).toHaveAttribute('data-state', /done|idle/)
  await tab('보드').click()
  await host.close()
  ;({ host, page } = await open(bundle))
  await tab('로그인').click()
  await expect(rows()).toContainText('지난 대화 ' + history.sessionId)
  assert.equal((await readFile(home('.claude/history.jsonl'), 'utf8')).trim().split('\n').length, 2)
  t.diagnostic('Windows come and go, a cold start continues the same conversation')
}

async function errand(t, bundle) {
  // Aibo itself is a stand-in too. What it does is written in the words of the user.
  await install('agy', '../../core/test/stand-in-aibo.cjs')
  const { host, page } = await open(bundle, { XDG_CONFIG_HOME: home('second') })
  t.after(() => host.close().catch(() => {}))
  const session = page.getByTestId('session').filter({ hasText: '시험 고치기' })
  const said = page.locator('.st-subtitle')
  const ask = async (...steps) => {
    await page.getByLabel('아이보에게 질문', { exact: true }).fill(JSON.stringify(steps))
    await page.keyboard.press('Enter')
  }
  await writeFile(home('hold'), '')
  await ask([
    'start_session',
    { title: '시험 고치기', task: '실패하는 시험을 고쳐 줘.', agent: 'claude' }
  ])
  await expect(session).toHaveAttribute('data-state', 'working')
  // It works without a tab. Aibo opens one when asked to show it.
  await expect(page.getByRole('tab', { name: '시험 고치기' })).toHaveCount(0)
  const { id } = await page.evaluate(async () => {
    const [w] = await (await fetch('/api/workspaces')).json()
    const [s] = await (await fetch('/api/workspaces/' + w.id + '/sessions')).json()
    return s
  })
  await ask(['quiet', ['open', { thing: id }]], ['say', '열었어요.'])
  await expect(page.locator('.d-local-terminal:visible .xterm-rows')).toContainText('실패하는 시험을')
  await page.getByRole('tab', { name: '보드' }).click()

  // Closing the last window would stop it, so the app asks. The answer here is to cancel.
  await host.evaluate(({ dialog }) => {
    globalThis.questions = []
    dialog.showMessageBox = async (_win, { message }) => {
      globalThis.questions.push(message)
      return { response: 2 }
    }
  })
  const closing = () => host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await closing()
  assert.deepEqual(await host.evaluate(() => globalThis.questions), ['‘시험 고치기’ 일을 하고 있어요'])

  await rm(home('hold'))
  // It waits until the line before it has been read.
  await expect(said).toContainText('소식을 들었어요.', { timeout: 15000 })
  await expect(session).toHaveAttribute('data-state', 'done')
  await host.evaluate(() => (globalThis.questions = []))
  const gone = host.waitForEvent('close')
  await closing().catch(() => {})
  await gone
  t.diagnostic('Aibo gave work away, showed it, was asked before closing and spoke up at the end')
}
