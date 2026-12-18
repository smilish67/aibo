import { strict as assert } from 'node:assert'
import type { TestContext } from 'node:test'
import { VoiceFrame } from '@aibo/protocol'
import { fixture } from '../../apps/core/test/fixture.ts'
import { installCharacters } from '../../apps/core/src/characters/index.ts'
import { voiceRecord } from '../../apps/core/src/characters/stream.ts'

const { app, base } = await fixture(
  { after: () => {} } as unknown as TestContext,
  [installCharacters],
  '/data'
)
const handle = process.env.TEST_CHARACTER ?? 'amadeus'
const msg = '안녕하세요. 오늘 회의 일정을 확인합니다.'
try {
  const registered = await app.inject({ method: 'POST', url: base + '/characters', payload: { handle } })
  assert.equal(registered.statusCode, 200)
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const endpoint = address + base + '/voice'
  const health = await (await fetch(endpoint + '/health')).json()
  assert(health.ready)
  const start = performance.now()
  const res = await fetch(endpoint + '/speak', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      handle,
      sessionId: 'testKo',
      text: msg,
      emotion: 'thinking',
      voice: registered.json().manifest.voice
    })
  })
  assert(res.ok, 'TTS failed: ' + res.status)
  const records = (await res.text())
    .trim()
    .split('\n')
    .map((line) => voiceRecord.parse(JSON.parse(line)))
  const frames = records.filter((rec) => rec.type === 'voice:frame')
  const audio = records
    .filter((rec) => rec.type === 'voice:audio')
    .map((r) => Buffer.from(r.data, 'base64'))
  assert(frames.length > 15 && audio.length > 0)
  assert(frames.some((rec) => rec.rms > 0.05))
  assert.equal(frames.map((rec) => VoiceFrame.parse(rec).captionDelta).join(''), msg)
  assert(frames.every((frame, i) => frame.seq === i && frame.emotion === 'thinking'))
  for (const buf of audio) assert.equal(buf.toString('ascii', 36, 40), 'data')
  const wav = Buffer.concat([audio[0]!.subarray(0, 44), ...audio.map((chunk) => chunk.subarray(44))])
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.writeUInt32LE(wav.length - 44, 40)
  const form = new FormData()
  form.set('file', new Blob([Uint8Array.from(wav)], { type: 'audio/wav' }), 'probe.wav')
  const transcript = await fetch(endpoint + '/transcribe', { method: 'POST', body: form })
  assert(transcript.ok, 'STT failed: ' + transcript.status)
  const { text } = await transcript.json()
  console.log({
    chunks: audio.length,
    frames: frames.length,
    peakRms: Math.max(...frames.map((f) => f.rms)),
    elapsedMs: Math.round(performance.now() - start),
    recognized: text
  })
  assert.match(text, /(일정|확인|회의)/)
} finally {
  await app.close()
}
