// Linux, built desktop and native npm ci + npm run runtime. Run under xvfb-run -a:
// node --import tsx tests/stage/agent-terminal.mjs --generate
// --generate-linked checks this worker's Orca worktree, reports, then opens one empty shell there.
// --preflight checks native startup manually. --check-orca only inspects this QA checkout.
// The board should gain one selected shell, with a spoken update and no terminal input.
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { cp, mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { _electron } from 'playwright'
import { live } from '../../apps/core/test/live.ts'
import { installDesk } from '../../apps/core/src/desk/index.ts'
import { installDesktop } from '../../apps/core/src/desktop/index.ts'
import { installRelay } from '../../apps/core/src/relay/server.ts'
import { planner } from '../../apps/core/src/assistant/brain-tools.ts'
import { assistant } from '../../apps/core/src/assistant/index.ts'
import { installArcadia } from '../../apps/core/src/arcadia/index.ts'
import { installCharacters } from '../../apps/core/src/characters/index.ts'
import { installWork } from '../../apps/core/src/work/index.ts'
import { installApps } from '../../apps/core/src/apps/index.ts'
import { serveShell } from '../../apps/core/src/shell.ts'
import { instruction } from '../../apps/desktop/native/test/instruction.mjs'

const mode = process.argv[2]
const linked = mode === '--generate-linked'
assert.ok(
  process.argv.length === 3 && (linked || ['--generate', '--preflight', '--check-orca'].includes(mode))
)
const root = fileURLToPath(new URL('../..', import.meta.url))
const native = join(root, 'apps/desktop/native')
const metrics = {}
for (const key of Object.keys(process.env))
  if (/^(AIBO_|VOICE_|GOOGLE_|CHARACTER_DIR|DATABASE_URL|PUBLIC_ORIGIN)/.test(key))
    delete process.env[key]
process.env.AIBO_DESKTOP_TOKEN = randomBytes(32).toString('hex')
process.env.TMPDIR = '/tmp'
process.env.SHELL = '/bin/bash'

async function registerCheckout(owner, project) {
  assert.ok(process.env.ORCA_CLI_COMMAND)
  const path = await realpath(root)
  if (linked) {
    assert.ok(process.env.ORCA_WORKTREE_ID?.endsWith('::' + path))
    assert.ok((await stat(join(path, '.git'))).isFile())
  }
  const signature = createHmac('sha256', process.env.AIBO_DESKTOP_TOKEN)
    .update('folder\0' + path)
    .digest('hex')
  const area = await owner.api(project + '/areas', 'POST', {
    name: '검수',
    directory: { path, signature }
  })
  assert.ok(
    area.id !== 'main' && area.kind === 'folder' && area.host === 'local' && area.folder === path
  )
  return area
}

// Separate DB and no assistant or window. Only the production metadata reader sees the checkout.
async function checkOrca(t) {
  let tools
  const { owner, w, p, project } = await live(t, [
    installDesk,
    installDesktop,
    async (ctx) => {
      tools = await installRelay(ctx)
    }
  ])
  const area = await registerCheckout(owner, project)
  const actor = {
    user: (await owner.api('/api/auth/me')).user,
    deviceId: owner.deviceId,
    role: 'owner',
    workspaceId: w,
    areaId: area.id
  }
  const start = Date.now()
  const { facts } = await tools.orca(actor, p, { action: 'list' })
  metrics.cliMs = Date.now() - start
  metrics.cliVerified = facts?.orcaVerified === true
  metrics.cliCount = facts?.terminalCount
  assert.ok(metrics.cliVerified && facts.source === 'local' && Number.isInteger(metrics.cliCount))
  assert.ok(
    Object.keys(facts).every((key) =>
      [
        'projectKey',
        'source',
        'orcaVerified',
        'mainWorktree',
        'terminalCount',
        'limited',
        'count',
        'terminals'
      ].includes(key)
    )
  )
  assert.equal(facts.terminals.length, 0)
}

// Check the entire model-facing result before returning it to the planner.
// Compare without printing the actual value, even if it contains unexpected private fields.
function checkLinkedResult(call, observed) {
  const data = { source: 'local' }
  let message
  if (call.name === 'orca') {
    const count = metrics.createdMs === undefined ? 0 : 1
    Object.assign(data, { projectKey: 'DR', orcaVerified: true, mainWorktree: false, count })
    message = 'DR · 이 PC의 오르카 작업공간을 확인했어요. 아이보 셸 탭 ' + count + '개'
    if (call.args.action === 'list') {
      const { terminalCount, limited } = observed.data ?? {}
      assert.ok(Number.isInteger(terminalCount) && terminalCount >= 0 && terminalCount <= 100)
      assert.ok(typeof limited === 'boolean')
      Object.assign(data, { terminalCount, limited, terminals: count ? [{ number: 1 }] : [] })
      message += ' · 오르카 터미널 ' + terminalCount + '개' + (limited ? ' 이상' : '')
    }
  } else {
    data.created = true
    message = '이 PC에 터미널 탭을 추가했어요.'
  }
  assert.ok(
    isDeepStrictEqual(observed, {
      status: 'result',
      message,
      data,
      evidence: undefined,
      items: undefined
    })
  )
}

async function localShell(ctx) {
  const dist = join(ctx.dataRoot, 'desktop/dist')
  const source = join(native, '../dist')
  await cp(join(source, 'assets'), join(dist, 'assets'), { recursive: true })
  const html = await readFile(join(source, 'index.html'), 'utf8')
  await writeFile(
    join(dist, 'index.html'),
    html.replace('<html lang="en">', '<html lang="en" data-aibo-edition="local">')
  )
  await serveShell(ctx.dataRoot)(ctx)
}

async function openWindow(t, { data, origin, owner }) {
  const home = join(data, 'profile')
  await mkdir(home)
  // Count ready IPC only. Never inspect screen text, scrollback or keystrokes.
  const preload = await readFile(join(native, 'terminal-preload.cjs'), 'utf8')
  await writeFile(
    join(home, 'preload.cjs'),
    preload +
      `
    ;(() => {
      const { ipcRenderer } = require('electron')
      ipcRenderer.on('aibo:terminal',(_, id, {type}) => {
        if(type === 'ready') ipcRenderer.send('qa:ready')
      })
    })()`
  )
  const host = await _electron.launch({
    executablePath: join(native, 'node_modules/electron/dist/electron'),
    args: ['--ozone-platform=x11', '--disable-gpu', join(native, 'test/assistant-pty.cjs')],
    chromiumSandbox: true,
    cwd: home,
    env: {
      HOME: home,
      TMPDIR: home,
      PATH: '/usr/bin:/bin',
      LANG: 'C.UTF-8',
      SHELL: '/bin/bash',
      HISTFILE: '/dev/null',
      DISPLAY: process.env.DISPLAY,
      XAUTHORITY: process.env.XAUTHORITY,
      TEST_ORIGIN: origin
    },
    timeout: 20000
  })
  t.after(() => host.close())
  const page = await host.firstWindow()
  page.setDefaultTimeout(12000)
  await page.waitForURL(origin + '/')
  const [name, value] = owner.cookie.split('=')
  await page.context().addCookies([{ name, value, url: origin, httpOnly: true, sameSite: 'Lax' }])
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  await page.getByRole('tab', { name: '보드', exact: true }).waitFor()
  assert.ok(await page.evaluate(() => !document.hidden && !!window.aiboTerminal))
  return { page, host }
}

async function journey(t) {
  assert.ok(process.env.DISPLAY && process.env.XAUTHORITY)
  const generate = linked || mode === '--generate'
  let start
  // Only the signed, linked area can use the installed CLI.
  const server = await live(t, [
    installDesktop,
    installDesk,
    installCharacters,
    installWork,
    installApps,
    installArcadia,
    localShell,
    async (ctx) => {
      if (!linked) process.env.ORCA_CLI_COMMAND = join(ctx.dataRoot, 'unavailable')
      const choose = planner(ctx)
      const observe = async (actor, turn) => {
        const decision = await choose(actor, {
          ...turn,
          diagnostic: (reason) => {
            metrics.diagnostic = reason
          },
          execute: async (call) => {
            if (linked) {
              assert.ok(actor.areaId === area.id && turn.projectId === p)
              assert.ok(['orca', 'speak', 'terminal', 'release'].includes(call.name))
            }
            const observed = await turn.execute(call)
            const ms = Date.now() - start
            if (linked && (call.name === 'orca' || call.name === 'terminal')) {
              metrics.checked = false
              checkLinkedResult(call, observed)
              metrics.checked = true
              if (call.name === 'orca') metrics.cliVerified = true
            }
            if (
              call.name === 'orca' &&
              observed.status === 'result' &&
              metrics.inspectedMs === undefined
            ) {
              metrics.inspectedMs = ms
              if (!linked)
                metrics.unverified =
                  observed.data?.source === 'local' &&
                  observed.data.orcaVerified === false &&
                  observed.data.count === 0
            }
            if (call.name === 'speak' && observed.status === 'playing') {
              metrics.speakMs ??= ms
              if (
                linked &&
                metrics.cliVerified &&
                metrics.createdMs === undefined &&
                call.args.text.trim()
              )
                metrics.reported = true
            }
            if (call.name === 'terminal' && observed.data?.created && observed.data.source === 'local')
              metrics.createdMs = ms
            return observed
          }
        })
        metrics.completed = !!decision
        return decision
      }
      observe.clear = choose.clear
      await assistant(await installRelay(ctx), undefined, observe)(ctx)
    }
  ])
  const { owner, base, project, p, data } = server
  const api = owner.api
  const [main] = await api(project + '/areas')
  assert.ok(main.folder === join(data, 'projects', owner.userId, p, 'main') && main.host === 'local')
  const mainTabs = await api(project + '/tabs')
  assert.equal(mainTabs.tabs.length, 1)
  const area = linked ? await registerCheckout(owner, project) : main
  const scoped = (part) => project + part + (linked ? '?area=' + area.id : '')
  const config = await api(base + '/desktop')
  const brain = generate
    ? { agent: 'agy', host: 'local', model: 'gemini-4-neon-high' }
    : { agent: 'off', host: 'local' }
  const saved = await api(base + '/desktop', 'PUT', {
    settings: { ...config.settings, brain, session: { agent: 'shell' } },
    character: config.character
  })
  assert.deepEqual(saved.settings.brain, brain)
  assert.equal((await api(scoped('/tabs'))).tabs.length, 1)
  const { page, host } = await openWindow(t, server)
  if (linked) {
    await page.getByRole('button', { name: area.name + ' 작업공간', exact: true }).click()
    await page.locator('.d-desk[data-area="' + area.id + '"]:visible').waitFor()
  }
  const input = page.getByLabel('아이보에게 질문', { exact: true }).filter({ visible: true })
  // Like native/test/local-tabs.mjs, observe Core's stream at fetch. Electron's
  // network interception can leave Playwright without a CDP response body.
  const capture = await page.evaluateHandle(() => {
    const body = Promise.withResolvers()
    const original = window.fetch
    window.fetch = async (...args) => {
      const response = await original(...args)
      if (response.url && new URL(response.url).pathname.endsWith('/instructions')) {
        window.fetch = original
        body.resolve(response.clone().text())
      }
      return response
    }
    return { body: body.promise }
  })
  await input.fill(
    linked
      ? '지금 이 작업공간이 오르카에 연결돼 있는지 확인하고 그 결과를 짧게 말해 줘. 그다음 같은 작업공간에 이 PC의 빈 셸 하나만 새로 열어 줘. 아무것도 입력하지 말고 내가 이어서 쓸게.'
      : '여기서 잠깐 손으로 작업할게. 지금 이 작업공간이 오르카랑 이어져 있는지 먼저 살펴보고, 확인한 걸 한마디로 알려 줘. 연결 여부와 관계없이 이 PC에서 쓸 새 셸 하나를 옆에 띄워 둬. 첫 입력은 내가 할게.'
  )
  start = Date.now()
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => new URL(r.url()).pathname === project + '/instructions' && r.request().method() === 'POST',
      { timeout: 280000 }
    ),
    input.press('Enter')
  ])
  if (linked) assert.ok(new URL(response.url()).searchParams.get('area') === area.id)
  const { progress, result } = await instruction(
    response,
    capture.evaluate(({ body }) => body)
  )
  await capture.dispose()
  metrics.receiptMs = Date.now() - start
  metrics.speech = progress.filter((f) => f.type === 'speak' && f.text.trim().length > 0).length
  metrics.feedbackBeforeTab =
    progress.findIndex((f) => f.type === 'speak') >= 0 &&
    progress.findIndex((f) => f.type === 'speak') < progress.findIndex((f) => f.type === 'tab')
  const tabs = progress.filter((f) => f.type === 'tab' && f.startShell)
  metrics.launchFrames = tabs.length
  const target = tabs[0]?.tabId
  metrics.turnSaved = (await api(scoped('/conversation'))).some((turn) => turn.id === result.id)
  if (!generate) {
    assert.ok(!metrics.completed && metrics.turnSaved && !metrics.launchFrames)
    await page.getByTitle('새 탭', { exact: true }).click()
    start = Date.now()
    await page.getByRole('dialog').getByRole('button', { name: '터미널', exact: true }).click()
    await page.locator('.d-local-terminal:visible').waitFor()
  }
  const space = await api(scoped('/tabs'))
  const tab = space.tabs[1]
  metrics.tabs = space.tabs.length
  assert.ok(
    space.tabs.length === 2 &&
      space.tabs[0].kind === 'board' &&
      tab.kind === 'terminal' &&
      space.activeTabId === tab.id &&
      !tab.resourceId &&
      !tab.anchorId
  )
  assert.deepEqual(tab.launch, { agent: 'shell' })
  const cmd = await api('/api/desktop/terminal/' + p + '/' + area.id + '/' + tab.id)
  metrics.descriptor =
    cmd.cwd === area.folder && cmd.file === (await realpath('/bin/bash')) && cmd.args.length === 0
  assert.ok(metrics.descriptor)
  const counts = await host.evaluate(async () => {
    for (let n = 0; n < 100 && !global.counts.ready; n++)
      await new Promise((resolve) => setTimeout(resolve, 50))
    return global.counts
  })
  if (counts.readyAt) metrics.readyMs = counts.readyAt - start
  metrics.opens = counts.opens
  metrics.writes = counts.writes
  metrics.ready = counts.ready
  assert.ok(counts.ready === 1 && counts.opens === 1 && counts.writes === 0)
  await page.locator('.d-local-terminal:visible .xterm').waitFor()
  assert.equal((await api(scoped('/board'))).length, 0)
  assert.equal((await api(base + '/approvals')).length, 0)
  await page.reload()
  await page
    .locator('.d-local-terminal:visible')
    .getByRole('button', { name: '실행', exact: true })
    .waitFor()
  metrics.dormant = await host.evaluate(() => global.counts.opens === 1 && global.counts.writes === 0)
  assert.ok(metrics.dormant)
  if (linked) {
    assert.ok(metrics.checked && metrics.cliVerified && metrics.reported)
    assert.ok(await host.evaluate(() => global.counts.ready === 1))
    assert.ok(isDeepStrictEqual(await api(scoped('/tabs')), space))
    assert.ok(isDeepStrictEqual(await api(project + '/tabs'), mainTabs))
    assert.equal((await api(project + '/conversation')).length, 0)
    assert.equal((await api(project + '/board')).length, 0)
    assert.ok(isDeepStrictEqual(await api(project + '/areas'), [main, area]))
  }
  if (generate) {
    assert.ok(
      metrics.completed &&
        (linked ? metrics.cliVerified : metrics.unverified) &&
        metrics.inspectedMs <= metrics.createdMs
    )
    assert.ok(metrics.launchFrames === 1 && target === tab.id && metrics.turnSaved)
    assert.ok(metrics.speech > 0 && metrics.feedbackBeforeTab && metrics.speakMs <= metrics.createdMs)
  }
}

test('Aibo local shell', { timeout: 360000 }, async (t) => {
  try {
    await (mode === '--check-orca' ? checkOrca : journey)(t)
  } finally {
    console.log(JSON.stringify(metrics))
  }
})
