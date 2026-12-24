import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { expect } from 'playwright/test'
import { build } from 'vite'

// Test-only adapter. Capture the last parameter values consumed by a canvas
// draw, and fail if the model is updated twice, or outside the render loop. Count every moment in
// which a canvas that changed its size would be shown without its picture.
function syntheticRuntime() {
  const state = (window.rig = {
    frames: 0,
    models: 0,
    disposed: 0,
    listeners: 0,
    draws: 0,
    sizes: 0,
    empty: 0,
    slow: 0
  })
  async function from(url, options) {
    if (options.autoUpdate || options.autoInteract) throw Error('unexpected ticker')
    const { ids } = await (await fetch(url)).json()
    state.models++
    const values = {}
    let update, dt
    return {
      internalModel: {
        width: 400,
        height: 1000,
        on(name, cb) {
          if (name !== 'beforeModelUpdate') throw Error('wrong hook')
          update = cb
          state.listeners++
        },
        off(name, cb) {
          if (name !== 'beforeModelUpdate' || cb !== update) throw Error('wrong cleanup')
          update = null
          state.listeners--
        },
        coreModel: {
          _model: { parameters: { ids } },
          setParameterValueByIndex(i, n) {
            if (!ids[i] || !Number.isFinite(n)) throw Error('bad parameter')
            values[ids[i]] = n
          }
        }
      },
      anchor: {
        set(x, y) {
          state.anchor = [x, y]
        }
      },
      position: {
        set(x, y) {
          state.position = [x, y]
        }
      },
      scale: {
        set(n) {
          state.scale = n
        }
      },
      update(ms) {
        if (dt || !(ms > 0 && ms <= 90)) throw Error('bad delta')
        dt = ms
      },
      draw(context) {
        if (!dt || state.fail) throw Error('render failed')
        dt = 0
        for (const until = performance.now() + state.slow; performance.now() < until;);
        update()
        context.clearRect(0, 0, 4, 4)
        context.fillRect(1 + values.ParamEyeBallX, 1 - values.ParamEyeBallY, 1, 1 + values.Jaw)
        state.pose = values
        state.draws++
      },
      destroy() {
        state.disposed++
      }
    }
  }
  class Application {
    constructor({ view, resolution }) {
      const ctx = view.getContext('2d')
      this.stage = {
        addChild: (model) => {
          this.model = model
        }
      }
      this.renderer = {
        resolution,
        resize(w, h) {
          view.width = w
          view.height = h
          state.sizes++
          const drawn = state.draws
          queueMicrotask(() => {
            if (state.draws === drawn) state.empty++
          })
        }
      }
      this.render = () => {
        state.frames++
        this.model.draw(ctx)
      }
    }
    destroy() {
      this.model.destroy()
    }
  }
  window.PIXI = { Application, ShaderSystem: class {}, live2d: { Live2DModel: { from } } }
  window.Live2DCubismCore = {}
}

const origin = 'http://127.0.0.1:45678'
const assets = '/api/workspaces/test/characters/'

/** The fixture page with the runtime files still missing, until `files.arrive()`. */
async function fixture(t) {
  const built = await build({
    configFile: false,
    logLevel: 'error',
    build: { write: false, rollupOptions: { input: join(import.meta.dirname, 'portrait-fixture.tsx') } }
  })
  const browser = await chromium.launch({
    headless: true,
    args: ['--disable-gpu'],
    executablePath: process.env.CHROMIUM_PATH
  })
  t.after(() => browser.close())
  const page = await browser.newPage({
    viewport: { width: 320, height: 568 },
    deviceScaleFactor: 2,
    serviceWorkers: 'block'
  })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const ids = [
    'ParamAngleX',
    'ParamEyeBallX',
    'ParamEyeBallY',
    'ParamBodyAngleX',
    'ParamBodyAngleZ',
    'Jaw',
    'Smile'
  ]
  let release
  const delay = new Promise((resolve) => {
    release = resolve
  })
  let offline = true
  const files = {
    arrive: () => {
      offline = false
    }
  }
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: '<style>body{margin:0}.portrait{height:140px}</style><div id="root"></div><button>안내</button><script type="module" src="/entry.js"></script>'
      })
    if (url.pathname === '/entry.js')
      return route.fulfill({ contentType: 'text/javascript', body: built.output[0].code })
    if (url.pathname === assets + 'runtime/assets/pixi.min.js') {
      if (offline) return route.abort()
      return route.fulfill({
        contentType: 'text/javascript',
        body: '(' + syntheticRuntime.toString() + ')()'
      })
    }
    if (url.pathname === assets + 'late/assets/model.json') await delay
    else if (url.pathname !== assets + 'one/assets/model.json') return route.abort()
    return route.fulfill({ json: { ids } })
  })
  await page.goto(origin)
  const show = (handle, props) => page.evaluate(([h, p]) => window.show(h, p), [handle, props])
  const stage = page.locator('.portrait')
  return { page, show, stage, files, errors, release }
}

test('mounted Portrait follows input, resizes, recovers and releases a late model', async (t) => {
  const { page, show, stage, files, errors, release } = await fixture(t)
  await expect(stage).toContainText('동료를 선택')
  await show('one')
  await expect(stage).toHaveAttribute('data-stage', 'failed')
  await expect(stage).toContainText('캐릭터를 보여 주지 못했어요. 캐릭터 제작소에서 확인해 주세요.')
  await show(null)
  await expect(stage).toHaveAttribute('data-stage', 'idle')
  files.arrive()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(stage).toHaveAttribute('data-stage', 'ready')
  await page.waitForFunction(() => rig.pose.ParamBodyAngleX < -7 && rig.pose.ParamEyeBallY > 0.8)
  const first = await page.evaluate(() => rig)
  assert.deepEqual(first.anchor, [0.5, 0])
  assert.deepEqual(first.position, [160, 0])
  assert.equal(first.scale, 140 / 540)
  assert.equal(first.frames, first.draws)
  // Simulate a background transition without moving desktop focus.
  const paused = await page.evaluate(async () => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    const start = rig.frames
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const count = rig.frames - start
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
    return count
  })
  assert.equal(paused, 0)
  await show('one', { crop: 'full' })
  await page.mouse.move(305, 135)
  await page.waitForFunction(() => rig.pose.ParamEyeBallY < -0.7 && rig.pose.ParamAngleX > 10)
  assert.equal(await page.evaluate(() => rig.scale), 140 / 960)
  await page.mouse.move(0, 250)
  await page.setViewportSize({ width: 390, height: 620 })
  await page.waitForFunction(() => rig.position[0] === 195 && Math.abs(rig.pose.ParamEyeBallY) < 0.1)
  // A device that is too slow for her gets a coarser picture, and still never an empty one.
  const sizes = await page.evaluate(() => {
    rig.slow = 30
    return rig.sizes
  })
  await page.waitForFunction((before) => rig.sizes > before, sizes)
  await page.evaluate(() => {
    rig.slow = 0
  })
  assert.equal(await page.evaluate(() => rig.empty), 0)
  await show('one', { activity: 'listening' })
  await page.waitForFunction(() => rig.pose.ParamBodyAngleZ > 3)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await show('one', { activity: 'thinking', frame: { rms: 0.35, emotion: 'happy', seq: 1 } })
  await page.waitForFunction(
    () => rig.pose.Jaw > 0.8 && rig.pose.Smile > 0.7 && rig.pose.ParamBodyAngleZ === 0
  )
  await page.waitForFunction(() => JSON.parse(document.body.dataset.stats ?? '{}').mouth > 0.8)
  const stats = await page.evaluate(() => JSON.parse(document.body.dataset.stats))
  assert.equal(stats.emotion, 'happy')
  t.diagnostic('Synthetic canvas sample ' + JSON.stringify(stats))
  assert.deepEqual(await page.evaluate(() => [rig.models, rig.listeners, document.body.dataset.ready]), [
    1,
    1,
    '1'
  ])
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(() => {
    rig.fail = true
  })
  await expect(stage).toHaveAttribute('data-stage', 'failed')
  assert.deepEqual(await page.evaluate(() => [rig.listeners, rig.disposed]), [0, 1])
  await page.evaluate(() => {
    rig.fail = false
  })
  const request = page.waitForRequest(origin + assets + 'late/assets/model.json')
  await show('late')
  await request
  await show('one')
  await expect(stage).toHaveAttribute('data-stage', 'ready')
  release()
  await page.waitForFunction(() => rig.disposed === 2)
  assert.deepEqual(await page.evaluate(() => [rig.listeners, rig.models, document.body.dataset.ready]), [
    1,
    3,
    '2'
  ])
  await show(null)
  await expect(stage).toContainText('동료를 선택')
  await page.waitForFunction(() => !rig.listeners && rig.disposed === 3)
  await show('one', { studioPreview: true, activity: 'thinking' })
  await expect(stage).toHaveAttribute('data-stage', 'ready')
  await page.waitForFunction(
    () => document.querySelector('iframe').contentWindow.rig.pose.ParamEyeBallY < -0.4
  )
  assert.equal(await page.evaluate(() => rig.listeners), 0)
  await show(null)
  await expect(stage.locator('iframe')).toHaveCount(0)
  assert.deepEqual(errors, [])
})

test('a portrait that could not be shown tries again by itself when something may have changed', async (t) => {
  const { page, show, stage, files, errors } = await fixture(t)
  const tell = (name) => page.evaluate((event) => window.dispatchEvent(new Event(event)), name)
  await show('one')
  await expect(stage).toHaveAttribute('data-stage', 'failed')
  files.arrive()
  // The studio says so when it has taken the files in.
  await tell('aibo-runtime')
  await expect(stage).toHaveAttribute('data-stage', 'ready')
  await page.evaluate(() => {
    rig.fail = true
  })
  await expect(stage).toHaveAttribute('data-stage', 'failed')
  await page.evaluate(() => {
    rig.fail = false
  })
  // Somebody may have put something right elsewhere and come back.
  await tell('focus')
  await expect(stage).toHaveAttribute('data-stage', 'ready')
  assert.deepEqual(errors, [])
})
