import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { ServerEvent } from '@aibo/protocol'
import { voiceRecord } from '../../apps/core/src/characters/stream.ts'
import { checkStageModel, syntheticSelection } from './stage-model.ts'

assert.equal(process.env.AIBO_ISOLATED_LAB, '1', 'Use a disposable Core with an empty database')
const origin = new URL(process.env.AIBO_TEST_ORIGIN!)
assert.match(origin.hostname, /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/)
const handle = process.env.TEST_CHARACTER ?? 'amadeus'
let cookie = ''
async function call(path: string, payload?: object, accept = '*/*') {
  const headers = new Headers({ origin: origin.origin, cookie, accept })
  const body = payload instanceof FormData ? payload : payload ? JSON.stringify(payload) : undefined
  if (typeof body === 'string') headers.set('content-type', 'application/json')
  const res = await fetch(new URL(path, origin), {
    method: payload ? 'POST' : 'GET',
    headers,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(180000)
  })
  assert.equal(res.status, 200, path + ' ' + res.status)
  return res
}
const json = async (path: string, data?: object) => (await call(path, data)).json()
const login = await call('/api/auth/register', {
  name: '테스트',
  email: randomUUID() + '@example.invalid',
  password: randomBytes(32).toString('hex')
})
cookie = login.headers.get('set-cookie')!.split(';')[0]
const w = (await json('/api/workspaces'))[0].id
const base = '/api/workspaces/' + w
const url = new URL('/api/ws?workspaceId=' + w, origin)
url.protocol = origin.protocol === 'https:' ? 'wss:' : 'ws:'
const ws = new WebSocket(url, { headers: { cookie }, origin: origin.origin })
const events: ReturnType<typeof ServerEvent.parse>[] = []
ws.on('message', (m) => events.push(ServerEvent.parse(JSON.parse(m.toString()))))
try {
  await once(ws, 'message', { signal: AbortSignal.timeout(10000) })
  assert.equal(events[0]?.type, 'ws:ready')
  const registered = await json(base + '/characters', { handle })
  assert.equal(registered.manifest.handle, handle)
  await json(base + '/characters/' + handle + '/activate', {})
  assert.ok((await json(base + '/characters')).some((c: { active: boolean }) => c.active))
  assert.ok(events.some((e) => e.type === 'character:active' && e.handle === handle))
  assert.equal((await json(base + '/voice/health')).ready, true)
  async function speak(text: string, emotion: string) {
    const start = performance.now()
    const sessionId = randomUUID()
    const res = await call(base + '/voice/speak', { sessionId, handle, text, emotion })
    const chunks: Buffer[] = []
    let count = 0,
      caption = '',
      peak = 0,
      first = 0
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
    let pending = ''
    while (true) {
      const item = await reader.read()
      if (item.done && !pending.trim()) break
      const lines = (pending + (item.value ?? '')).split('\n')
      pending = item.done ? '' : lines.pop()!
      for (const line of lines) {
        if (!line.trim()) continue
        const r = voiceRecord.parse(JSON.parse(line))
        assert.equal(r.sessionId, sessionId)
        if (r.type === 'voice:audio') {
          if (!first) first = performance.now() - start
          const audio = Buffer.from(r.data, 'base64')
          assert.equal(audio.toString('ascii', 36, 40), 'data')
          chunks.push(audio)
        } else {
          assert.equal(r.seq, count++)
          assert.equal(r.emotion, emotion)
          peak = Math.max(peak, r.rms)
          caption += r.captionDelta
        }
      }
    }
    assert.ok(caption === text, 'Caption mismatch')
    assert(count > 10 && peak > 0.04 && chunks.length)
    console.log(
      JSON.stringify({
        emotion,
        captionMatches: true,
        chunks: chunks.length,
        frames: count,
        peak,
        firstAudioMs: Math.round(first),
        elapsedMs: Math.round(performance.now() - start)
      })
    )
    const wav = Buffer.concat([chunks[0].subarray(0, 44), ...chunks.map((b) => b.subarray(44))])
    wav.writeUInt32LE(wav.length - 8, 4)
    wav.writeUInt32LE(wav.length - 44, 40)
    return wav
  }
  console.log(
    'Synthetic selection rehearsal. A separate live model test is required for language validation.'
  )
  const file = await speak('안녕하세요. 오늘 회의 일정을 확인합니다.', 'thinking')
  const form = new FormData()
  form.set('file', new Blob([Uint8Array.from(file)], { type: 'audio/wav' }), 'probe.wav')
  const { text } = await json(base + '/voice/transcribe', form)
  assert.ok(/(일정|확인|회의)/.test(text), 'STT mismatch for test recording')
  const p = (await json(base + '/projects', { name: '공유 자료', keyPrefix: 'DR' })).id
  const route = base + '/projects/' + p
  const note = await json(route + '/board', {
    cardType: 'material',
    payload: { title: '회의 일정', text: '회의는 오후 세 시입니다.' }
  })
  checkStageModel((await json(base + '/assistant/read-access')).provider, 'selection')
  const id = randomUUID()
  const turn = await call(
    route + '/instructions',
    { id, prompt: text, projectId: p, blockIds: [note.id] },
    'application/x-ndjson'
  )
  const frames = (await turn.text())
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
  const response = frames.at(-1).result
  assert.equal(response.id, id)
  assert.ok(response.text === syntheticSelection, 'Expected the synthetic card reply from Core')
  assert.ok(frames.some((f) => f.type === 'show' && f.link.kind === 'board' && f.link.id === note.id))
  await speak(response.text, 'happy')
  console.log(
    'Private Tailscale round trip passed. Verified session, STT, synthetic reply playback and the selected card shown.'
  )
} finally {
  ws.terminate()
  await call('/api/auth/logout', {})
}
