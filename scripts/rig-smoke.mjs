/** With user-supplied test assets, exercise import, CSP and WebGL without saving frames. */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { _electron as electron } from 'playwright-core'

const require = createRequire(import.meta.url)
const checks = [
  ['live2d', process.env.AIBO_TEST_LIVE2D],
  ['vrm', process.env.AIBO_TEST_VRM]
].filter(([, file]) => file)
assert.ok(checks.length, 'Set AIBO_TEST_VRM or AIBO_TEST_LIVE2D to local files you own.')
const profile = await mkdtemp(path.join(tmpdir(), 'aibo-render-'))
let app
try {
  const executablePath = process.env.AIBO_EXECUTABLE || require('electron')
  const args = process.env.AIBO_EXECUTABLE ? [] : ['.']
  if (process.platform === 'linux')
    args.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader')
  app = await electron.launch({
    executablePath,
    args,
    env: {
      ...process.env,
      ORCA_BACKGROUND_LAUNCH: '1',
      AIBO_TEST: '1',
      AIBO_PAINT: '1',
      AIBO_PROFILE: profile
    }
  })
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 180))
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push('Unexpected network request')
  })
  await page.locator('.greeting').waitFor()
  const ipc = (op, args) => page.evaluate(([k, d]) => window.aibo.invoke(k, d), [op, args])
  const init = await ipc('app:state')
  await ipc('settings:save', { ...init.settings, motion: 'reduced' })
  const choose = async (paths) =>
    app.evaluate(({ dialog }, filePaths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths })
    }, paths)
  await page.evaluate(() => {
    const counters = new WeakMap()
    window.draws = (canvas) => counters.get(canvas) || 0
    for (const type of [WebGLRenderingContext, WebGL2RenderingContext]) {
      for (const name of [
        'drawElements',
        'drawArrays',
        'drawElementsInstanced',
        'drawArraysInstanced'
      ]) {
        const draw = type.prototype[name]
        if (!draw) continue
        type.prototype[name] = function (...args) {
          const result = draw.apply(this, args)
          const canvas = this.canvas
          counters.set(canvas, window.draws(canvas) + 1)
          return result
        }
      }
    }
  })
  let failed = false
  for (const [kind, file] of checks) {
    if (kind === 'live2d') {
      const runtime = [process.env.AIBO_TEST_CORE, process.env.AIBO_TEST_ADAPTER]
      assert.ok(
        runtime.every(Boolean),
        'Set AIBO_TEST_CORE and AIBO_TEST_ADAPTER to the authorized local runtime pair.'
      )
      await choose(runtime)
      assert.equal(await ipc('asset:runtime'), true)
    }
    await choose([file])
    const result = await ipc('asset:import')
    assert.equal(result.asset.kind, kind)
    const before = await ipc('app:state')
    const original = before.profiles[0]
    await ipc('character:save', {
      id: original.id,
      rev: original.rev,
      profile: { ...original, assetId: result.asset.id }
    })
    await page
      .waitForFunction(
        (kind) => {
          const canvas = document.querySelector('.side .actor canvas')
          return (
            document.querySelector('.side .rig-status') ||
            (canvas?.getAttribute('aria-label')?.toLowerCase().includes(kind) &&
              window.draws(canvas) > 0)
          )
        },
        kind,
        { timeout: 25000 }
      )
      .catch(() => {})
    const state = await page.evaluate(() => {
      const canvas = document.querySelector('.side .actor canvas')
      return {
        reason: document.querySelector('.side .rig-status')?.textContent,
        draws: window.draws(canvas),
        width: canvas?.width,
        height: canvas?.height
      }
    })
    console.log(kind, state)
    if (!state.draws || state.reason) failed = true
    const after = await ipc('app:state')
    const current = after.profiles[0]
    await ipc('character:save', {
      id: current.id,
      rev: current.rev,
      profile: { ...current, assetId: null }
    })
    await page.locator('.side .actor.custom').waitFor({ state: 'detached' })
    await ipc('asset:remove', { id: result.asset.id })
  }
  assert.deepEqual(errors, [])
  assert.ok(!failed, 'A 3D or Live2D model failed to draw')
} finally {
  if (app) await app.close().catch(() => {})
  await rm(profile, { recursive: true, force: true, maxRetries: 4 })
}
