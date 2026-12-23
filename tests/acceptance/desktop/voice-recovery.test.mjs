import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import { expect } from 'playwright/test'
import { desktop, transcript } from './fixture.mjs'

transcript.open = true

// Core checks the fixture session and forwards the synthetic microphone's real
// multipart upload. No model, mic, playback device or saved audio is required.
async function voiceDesk(t, sentences) {
  delete process.env.AIBO_DESKTOP_TOKEN
  const voice = Fastify({ logger: false })
  await voice.register(multipart)
  const worker = { ready: true, uploads: 0, fail: false, gate: undefined, text: '받아쓴 문장' }
  voice.get('/health', () => ({
    ready: worker.ready,
    stt: { ready: worker.ready },
    tts: { ready: false },
    voices: []
  }))
  voice.post('/transcribe', async (request, reply) => {
    const file = await request.file()
    const data = await file.toBuffer()
    if (file.mimetype !== 'audio/wav' || data.toString('ascii', 0, 4) !== 'RIFF' || data.length <= 44)
      return reply.code(400).send()
    worker.uploads++
    await worker.gate
    if (worker.fail) return reply.code(503).send()
    return { text: worker.text }
  })
  process.env.VOICE_URL = await voice.listen({ host: '127.0.0.1', port: 0 })
  t.after(async () => {
    delete process.env.VOICE_URL
    await voice.close()
  })
  // What Aibo was told, sentence by sentence.
  const heard = []
  const aibo = Array(sentences).fill(({ messages }) => {
    const told = messages.findLast((message) => message.role === 'user').content
    heard.push(told.split('User: ').at(-1))
    return { text: '들었어요.' }
  })
  const env = await desktop(t, undefined, { aibo })
  const { page, field, button } = env
  await page.evaluate(() => {
    const media = (window.media = { calls: 0, tracks: [], deny: false })
    navigator.mediaDevices.getUserMedia = async () => {
      media.calls++
      if (media.deny) throw new DOMException('denied', 'NotAllowedError')
      if (media.permission) await media.permission.promise
      const ctx = new AudioContext()
      const tone = ctx.createOscillator()
      const volume = ctx.createGain()
      const target = ctx.createMediaStreamDestination()
      volume.gain.value = 0
      tone.connect(volume).connect(target)
      tone.start()
      // One spoken sentence: sound, then the silence that ends it.
      media.say = (ms = 700) => {
        volume.gain.value = 0.5
        setTimeout(() => (volume.gain.value = 0), ms)
      }
      media.tracks.push(...target.stream.getTracks())
      return target.stream
    }
  })
  const bar = page.locator('.st-bar')
  return {
    ...env,
    worker,
    heard,
    bar,
    mic: button('음성 입력'),
    off: button('마이크 끄기'),
    draft: field('아이보에게 질문'),
    say: (ms) => page.evaluate((ms) => window.media.say(ms), ms),
    tracks: () => page.evaluate(() => window.media.tracks.map((v) => v.readyState)),
    calls: () => page.evaluate(() => window.media.calls)
  }
}

test('One press opens a conversation. Each finished sentence goes out and the mic stays on', async (t) => {
  const { page, worker, heard, mic, off, bar, say, tracks, draft } = await voiceDesk(t, 2)
  await mic.click()
  await expect(off).toHaveAttribute('aria-pressed', 'true')
  await say()
  await expect(bar).toHaveAttribute('data-ears', 'hearing')
  await expect(page.locator('.d-message:not(.d-mine)')).toHaveCount(1)
  await say()
  await expect(page.locator('.d-message:not(.d-mine)')).toHaveCount(2)
  assert.deepEqual(heard, ['받아쓴 문장', '받아쓴 문장'])
  assert.equal(worker.uploads, 2)
  // A cough is not a sentence.
  await say(60)
  await page.waitForTimeout(1500)
  assert.equal(worker.uploads, 2)
  assert.deepEqual(await tracks(), ['live'])
  await expect(draft).toHaveValue('')
  await off.press('Enter')
  await expect(mic).toHaveAttribute('aria-pressed', 'false')
  assert.deepEqual(await tracks(), ['ended'])
})

test('A refused permission and a failed sentence say so and send nothing', async (t) => {
  const { page, worker, heard, mic, off, say, calls, draft } = await voiceDesk(t, 1)
  await draft.fill('쓰던 글')
  await page.evaluate(() => {
    window.media.deny = true
  })
  await mic.click()
  await expect(page.getByRole('alert')).toContainText('권한')
  await expect(mic).toBeEnabled()
  assert.equal(await calls(), 1)
  await page.evaluate(() => {
    window.media.deny = false
  })
  worker.fail = true
  await mic.click()
  await expect(off).toBeVisible()
  await say()
  await expect(page.getByRole('alert')).toContainText('받아쓰지 못했어요')
  await expect(off).toBeVisible()
  worker.fail = false
  await say()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.locator('.d-message:not(.d-mine)')).toHaveCount(1)
  assert.equal(heard.length, 1)
  await expect(draft).toHaveValue('쓰던 글')
})

test('Words stay with the project they were said in. A hidden window releases the mic', async (t) => {
  const { page, worker, heard, project, mic, off, say, tracks, draft } = await voiceDesk(t, 0)
  await project('두 번째', 'TWO')
  await mic.click()
  await expect(off).toBeVisible()
  const gate = Promise.withResolvers()
  worker.gate = gate.promise
  await say()
  await expect.poll(() => worker.uploads).toBe(1)
  await page.getByTestId('project-switch-doc').click()
  gate.resolve()
  await expect(draft).toHaveValue('받아쓴 문장')
  assert.deepEqual(heard, [])
  await expect(page.locator('.d-message')).toHaveCount(0)

  const visible = (hidden) =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  await visible(true)
  await expect.poll(tracks).toEqual(['ended'])
  await visible(false)
  await expect(off).toBeVisible()
  await expect.poll(tracks).toEqual(['ended', 'live'])
  // A permission granted after the window was hidden again is thrown away.
  await page.evaluate(() => {
    window.media.permission = Promise.withResolvers()
  })
  await off.click()
  await mic.click()
  await page.waitForFunction(() => window.media.calls === 3)
  await visible(true)
  await page.evaluate(() => window.media.permission.resolve())
  await expect.poll(tracks).toEqual(['ended', 'ended', 'ended'])
  await visible(false)
  await page.evaluate(() => window.media.tracks.at(-1).dispatchEvent(new Event('ended')))
  await page.getByTitle('계정 및 워크스페이스').click()
  await page.getByRole('button', { name: '로그아웃', exact: true }).click()
  await page.locator('input[name=email]').waitFor()
  await expect.poll(async () => (await tracks()).every((v) => v === 'ended')).toBe(true)
  assert.equal(worker.uploads, 1)
})
