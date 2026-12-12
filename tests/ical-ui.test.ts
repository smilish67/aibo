import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { setup, calendar, timed, event, allDay } from './ical-fixture'

test(
  'a desktop calendar opens a native-file preview, checks conflicts and repetition, and commits only selected events',
  { timeout: 40000 },
  async (t) => {
    const a = await setup(t)
    const original = a.existing({ title: '기존 선택지', time: '11:30' })
    const data = calendar(
      timed(
        'a',
        '자료 검토',
        '090000',
        'PT30M',
        'DESCRIPTION:<img src="https://example.invalid/test">\\n검토 메모',
        'LOCATION:서재'
      ),
      allDay('b', '가상 기념일', '20260510', 'RRULE:FREQ=YEARLY;COUNT=2'),
      timed('c', '기존 일정과 겹침', '110000'),
      event('d', 'UTC 일정', 'DTSTART:20260508T060000Z', 'DURATION:PT30M'),
      timed('e', '자료 검토', '090000', 'PT30M'),
      timed('f', '취소한 일정', '210000', 'PT90M', 'STATUS:CANCELLED')
    )
    await a.write(data)
    const assets = await build({
      bundle: true,
      write: false,
      outdir: 'virtual',
      format: 'iife',
      jsx: 'automatic',
      plugins: [
        {
          name: 'no-live-models',
          setup(b) {
            b.onResolve({ filter: /^\.\/(Live|Vrm)$/ }, (args) => ({
              path: args.path,
              namespace: 'unused'
            }))
            b.onLoad({ filter: /.*/, namespace: 'unused' }, () => ({
              contents: 'export const Live=()=>null,Vrm=Live'
            }))
          }
        }
      ],
      define: { 'process.env.NODE_ENV': '"production"' },
      stdin: {
        loader: 'tsx',
        resolveDir: process.cwd(),
        contents: [
          "import React from 'react'",
          "import {createRoot} from 'react-dom/client'",
          "import './src/renderer/src/base.css'",
          "import {Context} from './src/renderer/src/app'",
          "import Calendar from './src/renderer/src/calendar/Calendar'",
          'const state=window.fixtureData',
          "const ctx={state,route:{view:'calendar',day:'2026-05-08'},now:Date.parse('2026-05-08'),who:state.profiles[0],notify:(...n)=>window.notices.push(n),go:(...target)=>window.moves.push(target)}",
          "createRoot(document.querySelector('#root')).render(<Context.Provider value={ctx}><Calendar/></Context.Provider>)"
        ].join('\n')
      }
    })
    const browser = await chromium
      .launch({ headless: true, args: ['--disable-background-networking'] })
      .catch((e) => {
        if (!String(e).includes("Executable doesn't exist")) throw e
        t.skip('Install the optional Chromium shell to exercise the import dialog.')
        return null
      })
    if (!browser) return
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport: { width: 1110, height: 800 } })
    const errors: string[] = [],
      calls: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(4000)
    await page.route('**/*', (r) => r.abort())
    await page.exposeFunction('fixture', (op: string, data: unknown) => {
      calls.push(op)
      return a.imports.invoke(op, data)
    })
    await page.setContent('<!doctype html><meta charset=utf-8><div id=root></div>')
    await page.evaluate(
      (s) => {
        ;(window as any).fixtureData = s
      },
      { settings: a.store.settings, profiles: [a.store.profile(a.owner)], schedule: [original] }
    )
    await page.addScriptTag({
      content:
        "let uuid=0;crypto.randomUUID??=()=> '21a4c013-140d-4be1-91a1-53208ad4010'+(++uuid);window.notices=[];window.moves=[];window.aibo={invoke:(op,data)=>window.fixture(op,data)}"
    })
    await page.addStyleTag({
      content: assets.outputFiles.find((f) => f.path.endsWith('.css'))!.text
    })
    await page.addScriptTag({
      content: assets.outputFiles.find((f) => f.path.endsWith('.js'))!.text
    })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const dialog = page.getByRole('dialog', { name: '가져올 일정 확인' })
    const save = button('선택한 일정 저장')
    const fit = async (width: number, height = 725) => {
      await page.setViewportSize({ width, height })
      const bad = await dialog
        .locator('.modal-body,.ics-items,.ics-confirm,.ics-event,.ics-choice,.ics-summary,footer')
        .evaluateAll((nodes) =>
          nodes
            .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
            .map((el) => [el.className, el.clientWidth, el.scrollWidth])
        )
      assert.deepEqual(bad, [], 'overflow at ' + width + ': ' + JSON.stringify(bad))
      const bounds = await dialog.boundingBox()
      assert(
        bounds &&
          bounds.x >= 0 &&
          bounds.y >= 0 &&
          bounds.width + bounds.x <= width + 1 &&
          bounds.y + bounds.height <= height + 1
      )
    }
    await button('일정 가져오기').waitFor()
    assert.deepEqual(calls, [])
    await button('일정 가져오기').click()
    await dialog.waitFor()
    assert(await save.isDisabled())
    assert.equal(await dialog.getByRole('listitem').count(), 6)
    assert.equal(await dialog.locator('img').count(), 0)
    assert.equal(a.store.list('events').length, 1)
    assert.equal(await dialog.locator('input:checked').count(), 0)
    await button('표시된 일정 중 겹침 없는 3건 선택').click()
    assert(await save.isDisabled())
    await page.getByLabel('기존 일정과 겹침 선택').check()
    assert(await save.isDisabled())
    await page.getByLabel(/시간대와 반복 조건/).check()
    assert(await save.isDisabled())
    await page.getByLabel(/시간이 겹치는 일정도/).check()
    assert(await save.isEnabled())
    for (const w of [1110, 720, 460, 326]) await fit(w)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(a.store.list('events').length, 1)
    await page.setViewportSize({ width: 1060, height: 740 })
    await button('일정 가져오기').click()
    await dialog.waitFor()
    await page.getByLabel('일정 파일 필터').selectOption('excluded')
    assert.equal(await dialog.getByRole('listitem').count(), 2)
    assert.equal(await dialog.locator('input[type=checkbox]').count(), 0)
    await page.getByLabel('일정 파일 필터').selectOption('all')
    await page.getByLabel('일정 파일에서 찾기').fill('UTC')
    await page.getByLabel('UTC 일정 선택').check()
    await page.getByLabel(/시간대와 반복 조건/).check()
    await page.getByLabel('일정 파일에서 찾기').fill('자료')
    await page.getByLabel('자료 검토 선택').check()
    assert(await save.isDisabled())
    await page.getByLabel(/시간대와 반복 조건/).check()
    await page.getByLabel(/장소와 설명도 저장/).check()
    await save.click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(calls.filter((x) => x === 'ical:commit').length, 1)
    const stored = a.store.list('events')
    assert.equal(stored.length, 3)
    assert(stored.some((e) => e.title === 'UTC 일정' && e.zone === 'UTC'))
    assert(stored.find((e) => e.title === '자료 검토')?.notes.includes('검토 메모'))
    assert.deepEqual(await page.evaluate('window.moves'), [['calendar', { day: '2026-05-08' }]])
    assert.deepEqual(errors, [])
  }
)
