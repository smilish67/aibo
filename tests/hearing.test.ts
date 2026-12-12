import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, rm, readFile, writeFile, chmod } from 'node:fs/promises'
import { createServer, type RequestListener } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Hearing } from '../src/main/hearing'
import { download } from '../src/main/providers/download'
import { unpack } from '../src/main/hearing/install'
import { serverEndpoint, wav } from '../src/main/hearing/recognize'
import {
  FRAME_SIZE,
  SpeechFrames,
  type HearingFile,
  type HearingStatus
} from '../src/shared/hearing'

function tone(amp: number): Float32Array {
  return Float32Array.from(
    { length: FRAME_SIZE },
    (_, i) => amp * Math.sin((2 * Math.PI * i * 5) / FRAME_SIZE)
  )
}

function phrase(): Uint8Array {
  const detector = new SpeechFrames()
  for (let i = 0; i < 25; i++) detector.push(tone(0))
  for (let i = 0; i < 25; i++) detector.push(tone(i % 2 ? 0.18 : 0.05))
  for (let i = 0; i < 41; i++) detector.push(tone(0))
  const pcm = detector.finish()
  assert.ok(pcm)
  return pcm
}

async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'aibo-hearing-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

async function server(t: TestContext, fn: RequestListener) {
  const http = createServer(fn)
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    http.closeAllConnections()
    return new Promise<void>((resolve) => http.close(() => resolve()))
  })
  const address = http.address()
  assert.ok(address && typeof address !== 'string')
  return 'http://127.0.0.1:' + address.port
}

const settings = { mode: 'server', model: 'whisper-demo', language: 'ko', approved: true }
async function begin(h: Hearing) {
  const id = randomUUID()
  await h.invoke('hearing:start', { id })
  return id
}

test('speech onset keeps the first syllable, joins a pause, and waits for enough silence', () => {
  const detector = new SpeechFrames()
  for (let i = 0; i < 100; i++) assert.equal(detector.push(tone(0)), 'quiet')
  const onset = tone(0.002)
  onset[10] = 0.004
  detector.push(onset)
  for (let i = 0; i < 12; i++) detector.push(tone(0.12))
  for (let i = 0; i < 25; i++) assert.equal(detector.push(tone(0)), 'voice')
  for (let i = 0; i < 12; i++) assert.equal(detector.push(tone(0.04)), 'voice')
  let state = ''
  for (let i = 0; i < 43; i++) state = detector.push(tone(0))
  assert.equal(state, 'ready')
  const pcm = detector.finish()
  assert.ok(pcm)
  const samples = new Int16Array(pcm.buffer)
  assert.ok(samples.includes(Math.round(0.004 * 32767)))
  assert.ok(pcm.length > 1.4 * 16000 * 2)
  const packet = wav(pcm)!
  assert.equal(packet.toString('ascii', 0, 4), 'RIFF')
  assert.equal(packet.readUInt32LE(24), 16000)
  assert.equal(packet.readUInt16LE(22), 1)
  assert.equal(packet.readUInt16LE(34), 16)
  assert.equal(packet.readUInt32LE(40), pcm.length)
})

test('silence, clicks, DC, constant tones and an uninterrupted overlong segment cannot commit', () => {
  for (const kind of ['silence', 'click', 'steady', 'constant', 'long']) {
    const detector = new SpeechFrames()
    let state = ''
    for (let i = 0; i < 1550; i++) {
      const frame =
        kind === 'steady' && i < 40
          ? tone(0.12)
          : kind === 'constant'
            ? new Float32Array(FRAME_SIZE).fill(0.2)
            : kind === 'long'
              ? tone(i % 2 ? 0.2 : 0.04)
              : tone(0)
      if (kind === 'click' && i === 10) frame[20] = 1
      state = detector.push(frame)
    }
    assert.equal(detector.finish()?.length ?? 0, 0, kind)
    if (kind === 'long') assert.equal(state, 'limit')
  }
  assert.equal(wav(new Uint8Array(32000)), null)
  assert.throws(() => wav(new Uint8Array(16123)))
  assert.throws(() => wav(new Uint8Array(16000 * 2 * 31)))
})

test('loopback-only recognition has a single active lease, explicit approval, standard WAV multipart, and no stored audio', async (t) => {
  const root = await setup(t)
  const h = new Hearing(root)
  const requests: { path: string; data: Buffer }[] = []
  const base = await server(t, (req, res) => {
    const parts: Buffer[] = []
    req
      .on('data', (d) => parts.push(d))
      .on('end', () => {
        requests.push({ path: req.url!, data: Buffer.concat(parts) })
        res.end(JSON.stringify({ text: '  테스트  음성입니다.\n' }))
      })
  })
  await assert.rejects(begin(h), /먼저 연결/)
  await assert.rejects(
    h.invoke('hearing:save', { ...settings, endpoint: base + '/inference', approved: false })
  )
  await assert.rejects(
    h.invoke('hearing:save', { ...settings, endpoint: base + '/inference', token: 'fake' })
  )
  for (const path of ['/inference', '/v1/audio/transcriptions']) {
    await h.invoke('hearing:save', { ...settings, endpoint: base + path })
    const id = await begin(h)
    await assert.rejects(begin(h), /사용 중/)
    await assert.rejects(h.invoke('hearing:transcribe', { id: randomUUID(), pcm: phrase() }))
    const text = await h.invoke('hearing:transcribe', { id, pcm: phrase() })
    assert.equal(text, '테스트 음성입니다.')
    await assert.rejects(h.invoke('hearing:transcribe', { id, pcm: phrase() }))
    const last = requests.at(-1)!
    assert.equal(last.path, path)
    assert.ok(last.data.includes('audio/wav'))
    assert.ok(last.data.includes('name="language"\r\n\r\nko'))
    assert.equal(last.data.includes('name="model"'), path.includes('/v1/'))
    assert.ok(last.data.includes(wav(phrase())!))
  }
  const id = await begin(h)
  assert.equal(await h.invoke('hearing:transcribe', { id, pcm: new Uint8Array(16000 * 2) }), '')
  assert.equal(requests.length, 2)
  h.close()
  const persisted = await readFile(join(root, 'hearing', 'settings.json'), 'utf8')
  assert.ok(!persisted.includes('테스트') && !persisted.includes('pcm'))
  const second = new Hearing(root)
  assert.equal(((await second.invoke('hearing:status')) as HearingStatus).mode, 'server')
  await second.invoke('hearing:save', { mode: 'off' })
  await assert.rejects(begin(second))
  second.close()
})

test('unexpected routes, alternate host spellings, redirects and untrusted error text never receive or expose a transcript', async (t) => {
  for (const endpoint of [
    'http://example.invalid:8080/inference',
    'http://127.1:8080/inference',
    'http://user:pass@localhost:8080/inference',
    'http://localhost:8080/inference?token',
    'http://127.0.0.1:8080/health',
    'http://localhost:8080/inference/../inference',
    'http://localhost:65536/inference'
  ]) {
    assert.throws(() => serverEndpoint(endpoint))
  }
  assert.equal(serverEndpoint('http://localhost:8080/inference'), 'http://127.0.0.1:8080/inference')
  let mode = 'redirect'
  let escaped = false
  const base = await server(t, (req, res) => {
    if (req.url === '/leak') {
      escaped = true
      res.end('{"text":"unsafe"}')
      return
    }
    switch (mode) {
      case 'redirect':
        res.writeHead(307, { Location: '/leak' })
        res.end()
        break
      case 'server':
        res.writeHead(400)
        res.end('synthetic-sensitive')
        break
      case 'oversize':
        res.end('x'.repeat(600000))
        break
      case 'blank':
        res.end('{"text":"[BLANK_AUDIO]"}')
        break
      default:
        res.end('synthetic-sensitive')
    }
  })
  const h = new Hearing(await setup(t))
  await h.invoke('hearing:save', { ...settings, endpoint: base + '/inference' })
  for (mode of ['redirect', 'server', 'oversize', 'invalid']) {
    await assert.rejects(
      h.invoke('hearing:transcribe', { id: await begin(h), pcm: phrase() }),
      (e) => {
        assert.doesNotMatch(String(e), /synthetic-sensitive/)
        return true
      }
    )
  }
  mode = 'blank'
  assert.equal(await h.invoke('hearing:transcribe', { id: await begin(h), pcm: phrase() }), '')
  assert.equal(escaped, false)
  h.close()
})

test(
  'cancelling an in-flight request cannot affect a new capture or return late text',
  { timeout: 5000 },
  async (t) => {
    let received!: () => void
    const waiting = new Promise<void>((resolve) => {
      received = resolve
    })
    const base = await server(t, (_req, res) => {
      received()
      setTimeout(() => res.end('{"text":"late"}'), 100)
    })
    const h = new Hearing(await setup(t))
    await h.invoke('hearing:save', { ...settings, endpoint: base + '/inference' })
    const id = await begin(h)
    const pending = h.invoke('hearing:transcribe', { id, pcm: phrase() })
    await waiting
    await h.invoke('hearing:cancel', { id })
    const next = await begin(h)
    await assert.rejects(pending, /취소/)
    await h.invoke('hearing:cancel', { id })
    await assert.rejects(begin(h))
    await h.invoke('hearing:cancel', { id: next })
    await begin(h)
    h.close()
    await assert.rejects(begin(h))
  }
)

test('the pinned installer rejects an untrusted redirect, wrong bytes, oversize output and fake archives', async (t) => {
  const root = await setup(t)
  const bytes = Buffer.from('synthetic payload')
  const source = {
    url: 'https://github.com/fixture',
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex')
  }
  const signal = new AbortController().signal
  let transferred = 0
  const path = join(root, 'asset')
  await download(
    source,
    path,
    signal,
    (b) => {
      transferred += b
    },
    async () => new Response(bytes)
  )
  assert.deepEqual(await readFile(path), bytes)
  assert.equal(transferred, bytes.length)
  let visits = 0
  await assert.rejects(
    download(
      source,
      path + '-redirect',
      signal,
      () => {},
      async () => {
        visits++
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://untrusted.invalid' }
        })
      }
    )
  )
  assert.equal(visits, 1)
  await assert.rejects(
    download(
      source,
      path + '-wrong',
      signal,
      () => {},
      async () => new Response(Buffer.alloc(bytes.length))
    )
  )
  await assert.rejects(
    download(
      source,
      path + '-over',
      signal,
      () => {},
      async () => new Response(Buffer.alloc(bytes.length + 1))
    )
  )
  await assert.rejects(unpack(bytes, root))
})

test(
  'native picker tickets are bound to one file type and re-check the chosen binary before execution',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = await setup(t)
    const binary = join(root, 'whisper-cli')
    const model = join(root, 'ggml-test.bin')
    await writeFile(
      binary,
      '#!' +
        process.execPath +
        '\n' +
        'const chunks=[];process.stdin.on("data",chunk=>chunks.push(chunk)).on("end",()=>{' +
        'if(!Buffer.concat(chunks).toString("ascii",0,4).startsWith("RIFF"))process.exit(1);' +
        'if(!process.argv.includes("-ng") || !process.argv.includes("-oj"))process.exit(1);' +
        'process.stdout.write(JSON.stringify({transcription:[{text:"모의"},{text:"응답"}]}))})'
    )
    await chmod(binary, 0o700)
    await writeFile(model, 'lmggsynthetic weights')
    const h = new Hearing(root, async (role) => (role === 'program' ? binary : model))
    const program = ((await h.invoke('hearing:choose', { part: 'program' })) as HearingFile).ticket
    const picked = ((await h.invoke('hearing:choose', { part: 'model' })) as HearingFile).ticket
    const config = { mode: 'cli', program, model: picked, approved: true, language: 'ko' }
    await assert.rejects(h.invoke('hearing:save', { ...config, program: binary }))
    await assert.rejects(h.invoke('hearing:save', { ...config, program: picked }))
    await h.invoke('hearing:save', config)
    assert.equal(
      await h.invoke('hearing:transcribe', { id: await begin(h), pcm: phrase() }),
      '모의 응답'
    )
    await writeFile(binary, 'replacement')
    await assert.rejects(
      h.invoke('hearing:transcribe', { id: await begin(h), pcm: phrase() }),
      /변경/
    )
    h.close()
  }
)

test('Offline hearing installer refuses renderer paths and unapproved selections', async (t) => {
  const root = await setup(t)
  const h = new Hearing(root)
  t.after(() => h.close())
  const draft = { language: 'ko', kit: 'small', cache: true, approved: true }
  for (const input of [
    { ...draft, cache: root },
    { ...draft, path: root },
    { ...draft, approved: false }
  ]) {
    await assert.rejects(h.invoke('hearing:install', input), /동의/)
  }
  assert.equal(((await h.invoke('hearing:status')) as HearingStatus).mode, 'off')
})
