import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
const vite = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
let browser
try {
  await vite.listen()
  browser = await chromium.launch({
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required']
  })
  const page = await browser.newPage()
  await page.goto(vite.resolvedUrls.local[0] + 'packages/client/package.json')
  const results = await page.evaluate(async () => {
    const { microphoneWav } = await import('/packages/client/src/speech.ts')
    const context = new AudioContext()
    await context.resume()
    const osc = context.createOscillator(),
      gain = context.createGain()
    gain.gain.value = 0.25
    const sink = context.createMediaStreamDestination()
    osc.connect(gain).connect(sink)
    osc.start()
    const results = []
    try {
      for (const type of ['audio/webm;codecs=opus', 'audio/mp4']) {
        if (!MediaRecorder.isTypeSupported(type)) continue
        const recorder = new MediaRecorder(sink.stream, { mimeType: type })
        const chunks = []
        recorder.ondataavailable = (e) => chunks.push(e.data)
        const stopped = new Promise((resolve) => (recorder.onstop = resolve))
        recorder.start()
        await new Promise((resolve) => setTimeout(resolve, 550))
        recorder.stop()
        await stopped
        const blob = await microphoneWav(new Blob(chunks, { type }))
        const view = new DataView(await blob.arrayBuffer())
        let max = 0
        for (let i = 44; i < view.byteLength; i += 2)
          max = Math.max(max, Math.abs(view.getInt16(i, true)))
        results.push({
          type,
          format: blob.type,
          rate: view.getUint32(24, true),
          channels: view.getUint16(22, true),
          max,
          seconds: (view.byteLength - 44) / 32000
        })
      }
      return results
    } finally {
      osc.stop()
      await context.close()
    }
  })
  assert.ok(results.length >= 1)
  for (const result of results) {
    assert.equal(result.format, 'audio/wav')
    assert.equal(result.rate, 16000)
    assert.equal(result.channels, 1)
    assert.ok(result.seconds > 0.2 && result.seconds < 1.5)
    assert.ok(result.max > 500)
  }
  console.log(JSON.stringify(results))
} finally {
  await browser?.close()
  await vite.close()
}
