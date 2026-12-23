import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import { installCharacters } from '../src/characters/index.ts'
import { installStudio } from '../src/characters/studio.ts'
import { fixture } from './fixture.ts'

async function pack(data: string, handle: string) {
  const folder = join(data, 'characters', handle)
  await mkdir(folder)
  const pair = { expression: '기본', motion: '쉬기' }
  const m = {
    handle,
    displayName: handle,
    personaPrompt: '',
    live2d: {
      modelJsonPath: '/data/characters/' + handle + '/a.json',
      idleMotion: '쉬기',
      lipSyncParam: 'Mouth'
    },
    voice: { provider: 'none', voiceId: 'none', speed: 1, pitch: 0 },
    emotionMap: { neutral: pair, happy: pair, thinking: pair, alert: pair }
  }
  const model = JSON.stringify({
    Version: 3,
    FileReferences: { Moc: 'body.moc3', Textures: ['face.png'] }
  })
  for (const [name, text] of Object.entries({
    'manifest.json': JSON.stringify(m),
    'a.json': model,
    'b.json': model,
    'body.moc3': 'MOC3 marker',
    'face.png': 'marker'
  }))
    await writeFile(join(folder, name), text)
  return { m, folder }
}

test('only a valid external default starts active, and later reads preserve local edits', async (t) => {
  const previous = process.env.AIBO_DESKTOP_TOKEN
  process.env.AIBO_DESKTOP_TOKEN = 'a'.repeat(64)
  t.after(() => {
    if (previous === undefined) delete process.env.AIBO_DESKTOP_TOKEN
    else process.env.AIBO_DESKTOP_TOKEN = previous
  })
  const { app, base, data, actor } = await fixture(t, [installCharacters])
  const api = base + '/characters'
  const list = async () => (await app.inject(api)).json()
  assert.deepEqual(await list(), [])
  const { m, folder } = await pack(data, 'amadeus')
  await writeFile(join(folder, 'body.moc3'), 'incomplete')
  assert.deepEqual(await list(), [])
  await writeFile(join(folder, 'body.moc3'), 'MOC3 marker')
  actor.role = 'member'
  assert.deepEqual(await list(), [])
  actor.role = 'owner'
  const [first] = await list()
  assert.equal(first.active, true)
  assert.equal(first.manifest.handle, 'amadeus')
  const saved = await app.inject({
    method: 'PUT',
    url: api + '/amadeus',
    payload: { ...m, displayName: '내 동료' }
  })
  assert.equal(saved.statusCode, 200)
  assert.deepEqual(await list(), [saved.json()])
})

test('a changed pack cannot replace the active character or accept edits against the old model', async (t) => {
  const { app, base, data, events } = await fixture(t, [
    installCharacters,
    (ctx) => installStudio(ctx, async () => undefined)
  ])
  const api = base + '/characters'
  const register = async (handle: string) => {
    const result = await pack(data, handle)
    assert.equal((await app.inject({ method: 'POST', url: api, payload: { handle } })).statusCode, 200)
    return result
  }
  await register('one')
  const { m, folder } = await register('two')
  const activate = (handle: string) =>
    app.inject({ method: 'POST', url: api + '/' + handle + '/activate' })
  assert.equal((await activate('one')).statusCode, 200)
  const path = join(folder, 'manifest.json')
  await writeFile(
    path,
    JSON.stringify({ ...m, live2d: { ...m.live2d, modelJsonPath: '/data/characters/two/b.json' } })
  )
  assert.equal((await app.inject(api + '/two/studio')).statusCode, 422)
  assert.equal((await activate('two')).statusCode, 422)
  assert.equal(
    (await app.inject({ method: 'PUT', url: api + '/two', payload: { ...m, displayName: 'changed' } }))
      .statusCode,
    422
  )
  assert.equal((await app.inject(api)).json()[0].manifest.handle, 'one')
  assert.equal(events.length, 1)
  await writeFile(path, JSON.stringify(m))
  assert.equal((await activate('two')).statusCode, 200)
  assert.equal((await app.inject(api)).json()[0].manifest.displayName, 'two')
})

test('only usable synthesis voices are offered, with independent transcription and redirect failures', async (t) => {
  const service = Fastify({ logger: false })
  let redirect = true,
    tts = true,
    stt = false,
    followed = false
  service.get('/elsewhere', async () => {
    followed = true
    return {}
  })
  service.get('/health', async (_, reply) =>
    redirect
      ? reply.redirect('/elsewhere')
      : {
          ready: false,
          tts: { ready: tts },
          stt: { ready: stt },
          voices: ['reader', 'reader', 'Piper · unavailable', 'Windows · unavailable', '', '../invalid']
        }
  )
  const previous = process.env.VOICE_URL
  process.env.VOICE_URL = await service.listen({ host: '127.0.0.1', port: 0 })
  t.after(async () => {
    await service.close()
    if (previous === undefined) delete process.env.VOICE_URL
    else process.env.VOICE_URL = previous
  })
  const { app, base } = await fixture(t, [installCharacters])
  const health = async () => (await app.inject(base + '/voice/health')).json()
  assert.equal((await health()).ready, false)
  assert.equal(followed, false)
  redirect = false
  const status = await health()
  assert.equal(status.ready, true)
  assert.equal(status.workerReady, false)
  assert.deepEqual(status.voices, ['reader'])
  assert.equal(status.workerSttReady, false)
  tts = false
  assert.deepEqual((await health()).voices, [])
  stt = true
  const speechOnly = await health()
  assert.equal(speechOnly.workerSttReady, true)
  assert.equal(speechOnly.workerReady, false)
  assert.equal(speechOnly.workerTtsReady, false)
  assert.equal(speechOnly.ready, false)
  assert.deepEqual(speechOnly.voices, [])
})

test('cancelling dictation closes the upstream worker request too', async (t) => {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const previous = process.env.VOICE_URL
  process.env.VOICE_URL = 'http://127.0.0.1:' + address.port
  t.after(async () => {
    if (previous === undefined) delete process.env.VOICE_URL
    else process.env.VOICE_URL = previous
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  const { app, base } = await fixture(t, [installCharacters])
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const request = new AbortController()
  const body = new FormData()
  body.append('file', new Blob(['test'], { type: 'audio/wav' }), 'test.wav')
  const signal = AbortSignal.timeout(5000)
  const incoming = once(server, 'request', { signal })
  const posted = fetch(origin + base + '/voice/transcribe', {
    method: 'POST',
    body,
    signal: request.signal
  })
  try {
    const [req, res] = await incoming
    assert.equal(req.url, '/transcribe')
    req.resume()
    const disconnected = once(res, 'close', { signal })
    request.abort()
    await assert.rejects(posted, { name: 'AbortError' })
    await disconnected
    assert.equal(res.writableEnded, false)
  } finally {
    request.abort()
    await posted.catch(() => {})
  }
})
