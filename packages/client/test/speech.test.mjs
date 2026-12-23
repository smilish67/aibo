import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { build } from 'vite'

// Exercise the real hook and NDJSON reader with a controllable AudioContext.
function simulate() {
  const sources = []
  const receipts = []
  const jobs = []
  const clock = { currentTime: 10, state: 'running' }
  window.AudioContext = class {
    constructor() {
      return clock
    }
  }
  clock.decodeAudioData = async () => {
    if (clock.pause) {
      clock.decoding = true
      await clock.pause
    }
    return { duration: 1 }
  }
  clock.createBufferSource = () => ({
    connect() {},
    disconnect() {},
    start(at) {
      this.at = at
      this.lateEnd = this.onended
      sources.push(this)
    },
    stop() {
      this.stopped = true
    }
  })
  window.fetch = async (_, { body }) => {
    if (clock.fail) return new Response(null, { status: 503 })
    const { sessionId } = JSON.parse(body)
    return new Response(
      new ReadableStream({
        start(controller) {
          const send = (record) =>
            controller.enqueue(new TextEncoder().encode(JSON.stringify({ sessionId, ...record }) + '\n'))
          let seq = 0
          window.stream = {
            audio: () => send({ type: 'voice:audio', format: 'wav', data: 'AA==' }),
            frame: (tsMs, captionDelta) =>
              send({
                type: 'voice:frame',
                seq: seq++,
                tsMs,
                captionDelta,
                rms: 0.5,
                viseme: 'AA',
                emotion: 'neutral'
              }),
            close: () => controller.close()
          }
          window.stream.audio()
        }
      })
    )
  }
  function speak(text) {
    jobs.push(
      window.speech
        .speak({ text, emotion: 'neutral', handle: 'test' }, (receipt) => receipts.push(receipt))
        .then(
          () => 'ok',
          () => 'failed'
        )
    )
  }
  Object.assign(window, { sources, receipts, jobs, clock, speak })
}

test('streaming speech receipts use the audio clock and stay scoped to each utterance', async (t) => {
  const built = await build({
    configFile: false,
    logLevel: 'error',
    build: { write: false, rollupOptions: { input: join(import.meta.dirname, 'speech-fixture.tsx') } }
  })
  const browser = await chromium.launch({
    headless: true,
    args: ['--disable-gpu'],
    executablePath: process.env.CHROMIUM_PATH
  })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 320, height: 568 } })
  page.setDefaultTimeout(5000)
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<body></body>' }))
  await page.goto('http://127.0.0.1/')
  await page.evaluate(simulate)
  await page.addScriptTag({ type: 'module', content: built.output[0].code })
  await page.waitForFunction(() => window.speech)

  await t.test(
    'replacement before audible start, late end, then interruption during a stall',
    async () => {
      await page.evaluate(() => speak('previous'))
      await page.waitForFunction(() => sources.length === 1)
      assert.deepEqual(
        await page.evaluate(() => {
          clock.currentTime = 10.05
          const old = stream
          speak('첫 부분 다음')
          old.close()
          sources[0].lateEnd()
          return [sources[0].at, sources[0].stopped, receipts]
        }),
        [10.1, true, [{ state: 'interrupted', playedMs: 0 }]]
      )
      await page.waitForFunction(() => sources.length === 2)
      await page.evaluate(() => {
        stream.frame(0, '첫 ')
        stream.frame(500, '부분')
        stream.frame(1500, ' 다음')
        clock.currentTime = 16
        sources[1].lateEnd()
      })
      await page.waitForFunction(() => speech.caption === '첫 부분' && speech.frame.seq === 1)
      await page.getByRole('button').click()
      assert.deepEqual(
        await page.evaluate(() => {
          stream.close()
          return receipts[1]
        }),
        { state: 'interrupted', playedMs: 1000, heard: '첫 부분', estimated: true }
      )
    }
  )

  await t.test('underrun, queued audio and a delayed end event', async () => {
    await page.evaluate(() => speak('one two three'))
    await page.waitForFunction(() => sources.length === 3)
    await page.evaluate(() => {
      clock.currentTime = 20
      stream.audio()
      stream.audio()
      stream.close()
    })
    await page.waitForFunction(() => sources.length === 5)
    assert.deepEqual(
      await page.evaluate(() => {
        clock.currentTime = 20.5
        speech.stop()
        speech.stop()
        sources[2].lateEnd()
        return [sources.slice(2).map((s) => s.at), receipts[2]]
      }),
      [
        [16.1, 20, 21],
        {
          state: 'interrupted',
          playedMs: 1500,
          durationMs: 3000,
          heard: 'one',
          estimated: true
        }
      ]
    )
  })

  await t.test('natural end waits for output, while failures still reject', async () => {
    await page.evaluate(() => speak('complete'))
    await page.waitForFunction(() => sources.length === 6)
    await page.evaluate(() => stream.close())
    assert.equal(await page.evaluate(() => receipts.length), 3)
    await page.evaluate(() => {
      clock.currentTime = 22
      sources[5].lateEnd()
    })
    assert.deepEqual(
      await page.evaluate(async () => {
        await jobs[3]
        clock.fail = true
        speak('offline')
        return [await Promise.all(jobs), receipts.slice(3)]
      }),
      [
        ['ok', 'ok', 'ok', 'ok', 'failed'],
        [
          { state: 'ended', playedMs: 1000, durationMs: 1000 },
          { state: 'unavailable', playedMs: 0 }
        ]
      ]
    )
  })

  await t.test('keyboard stop rejects stale caption text and ignores a later source end', async () => {
    await page.evaluate(() => {
      clock.fail = false
      speak('only this utterance')
    })
    await page.waitForFunction(() => sources.length === 7)
    await page.evaluate(() => {
      stream.frame(0, 'previous')
      stream.close()
      clock.currentTime = 22.6
    })
    await page.getByRole('button').focus()
    await page.keyboard.press('Enter')
    assert.deepEqual(
      await page.evaluate(() => {
        sources[6].lateEnd()
        return receipts[5]
      }),
      { state: 'interrupted', playedMs: 500, durationMs: 1000 }
    )
  })

  await t.test('unmount interrupts immediately even with decoding pending', async () => {
    await page.evaluate(() => {
      clock.pause = new Promise((resolve) => {
        clock.resumeDecode = resolve
      })
      speak('pending')
    })
    await page.waitForFunction(() => clock.decoding)
    assert.deepEqual(
      await page.evaluate(async () => {
        dispose()
        const receipt = receipts[6]
        stream.close()
        clock.resumeDecode()
        await jobs[6]
        return [receipt, receipts.length, sources.length]
      }),
      [{ state: 'interrupted', playedMs: 0 }, 7, 7]
    )
  })
})
