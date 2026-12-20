import assert from 'node:assert/strict'
import childProcess, { type ExecFileOptionsWithBufferEncoding } from 'node:child_process'
import { PassThrough } from 'node:stream'
import { test, type TestContext } from 'node:test'
import { voiceStream } from '../src/characters/stream.ts'
import { pcmVoiceResponse, systemSpeak, systemVoices } from '../src/characters/system-voice.ts'

const input = {
  sessionId: 'preview-1',
  emotion: 'happy' as const,
  name: '테스트 음성',
  speed: 1.25,
  pitch: -12,
  text: '한👩‍💻글'
}
const signal = new AbortController().signal
const unavailable = { statusCode: 503, code: 'voice_unavailable' }

test('one WAV preserves samples and drives ordered 40 ms frames including a partial window', async () => {
  const hop = 882 * 2
  const pcm = Buffer.alloc(2 * hop + 4)
  for (let i = hop; i < 2 * hop; i += 2) pcm.writeInt16LE(i % 4 ? -4096 : 4096, i)
  pcm.writeInt16LE(-32768, 2 * hop)
  const response = pcmVoiceResponse(pcm, input)
  assert.equal(response.headers.get('content-type'), 'application/x-ndjson')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const rows = []
  for await (const line of voiceStream(response, input.sessionId)) rows.push(JSON.parse(line.toString()))
  const [audio, ...frames] = rows
  assert.equal(audio.type, 'voice:audio')
  assert.equal(audio.seq, 0)
  assert.equal(audio.format, 'wav')
  const wav = Buffer.from(audio.data, 'base64')
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.readUInt32LE(4), wav.length - 8)
  assert.equal(wav.toString('ascii', 8, 16), 'WAVEfmt ')
  assert.equal(wav.readUInt32LE(16), 16)
  assert.equal(wav.readUInt16LE(20), 1)
  assert.equal(wav.readUInt16LE(22), 1)
  assert.equal(wav.readUInt32LE(24), 22050)
  assert.equal(wav.readUInt32LE(28), 44100)
  assert.equal(wav.readUInt16LE(32), 2)
  assert.equal(wav.readUInt16LE(34), 16)
  assert.equal(wav.toString('ascii', 36, 40), 'data')
  assert.equal(wav.readUInt32LE(40), pcm.length)
  assert.deepEqual(wav.subarray(44), pcm)
  assert.deepEqual(
    frames.map((f) => [f.seq, f.tsMs, f.rms, f.viseme, f.emotion, f.captionDelta]),
    [
      [0, 0, 0, 'SIL', 'happy', '한'],
      [1, 40, 0.4, 'AA', 'happy', '👩‍💻'],
      [2, 80, 1, 'AA', 'happy', '글']
    ]
  )
})

test('rejects missing, truncated or excessive PCM and invalid stream metadata', () => {
  for (const pcm of [Buffer.alloc(0), Buffer.alloc(3), Buffer.alloc(5292002)])
    assert.throws(() => pcmVoiceResponse(pcm, input), unavailable)
  assert.throws(() => pcmVoiceResponse(Buffer.alloc(2), { ...input, sessionId: 'bad/id' }), {
    statusCode: 400
  })
})

// The unit tests never start PowerShell, including on a Windows development machine.
function platform(t: TestContext, value: NodeJS.Platform, root = 'C:\\Windows') {
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
  const env = process.env
  t.after(() => {
    Object.defineProperty(process, 'platform', descriptor)
    process.env = env
  })
  process.env = { ...env, SystemRoot: root, AIBO_MODEL_KEY: 'private-test-value' }
  Object.defineProperty(process, 'platform', { value })
}

test('unsupported platforms, invalid inputs and pre-aborted requests do not launch a process', async (t) => {
  const exec = t.mock.method(childProcess, 'execFile', () => {
    throw Error('unexpected launch')
  })
  platform(t, 'linux')
  assert.deepEqual(await systemVoices(), [])
  await assert.rejects(systemSpeak(input, signal), unavailable)
  Object.defineProperty(process, 'platform', { value: 'win32' })
  for (const patch of [
    { text: '   ' },
    { text: '\u0000' },
    { text: '\ud800' },
    { text: '가'.repeat(2049) },
    { name: '' },
    { name: '..\\other' },
    { name: 'x; cmd' },
    { name: 'a'.repeat(201) },
    { sessionId: 'bad id' },
    { emotion: 'other' },
    { pitch: 25 },
    { pitch: NaN },
    { speed: 0.1 },
    { speed: Infinity },
    { speed: 5 },
    { executable: 'other' }
  ])
    await assert.rejects(systemSpeak({ ...input, ...patch } as typeof input, signal), {
      statusCode: 400
    })
  const cancelled = AbortSignal.abort()
  await assert.rejects(systemVoices(cancelled), { name: 'AbortError' })
  await assert.rejects(systemSpeak(input, cancelled), { name: 'AbortError' })
  for (const root of ['', '..\\Windows', '\\\\host\\Windows', 'C:\\Windows\\..\\temp']) {
    process.env.SystemRoot = root
    await assert.rejects(systemVoices(), unavailable)
  }
  assert.equal(exec.mock.callCount(), 0)
})

test('fixed hidden PowerShell commands keep Unicode text on stdin and reject process failures', async (t) => {
  platform(t, 'win32')
  const commands: string[] = []
  const requests: string[] = []
  const list = [{ name: input.name, culture: 'ko-KR' }]
  let output = Buffer.from(JSON.stringify(list))
  let failure: Error | null = null
  const exits = process.listenerCount('exit')
  t.mock.method(
    childProcess,
    'execFile',
    (
      path: string,
      args: string[],
      options: ExecFileOptionsWithBufferEncoding,
      done: (err: Error | null, data: Buffer) => void
    ) => {
      assert.equal(path, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
      assert.deepEqual(args.slice(0, -1), [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand'
      ])
      assert.equal(options.windowsHide, true)
      assert.equal(options.shell, false)
      assert.equal(options.signal, signal)
      assert.deepEqual(Object.keys(options.env!).sort(), ['PSModulePath', 'SystemRoot', 'WINDIR'])
      assert.ok(options.timeout && options.timeout <= 20000)
      assert.ok(options.maxBuffer && options.maxBuffer <= 5292000)
      commands.push(Buffer.from(args.at(-1)!, 'base64').toString('utf16le'))
      const stdin = new PassThrough()
      stdin.once('finish', () => {
        requests.push(stdin.read()?.toString('utf8') ?? '')
        done(failure, output)
      })
      return { stdin, kill() {} }
    }
  )
  assert.deepEqual(await systemVoices(signal), list)
  const duplicate = { name: 'Duplicate', culture: 'en-US' }
  output = Buffer.from(JSON.stringify([...list, duplicate, duplicate, { ...duplicate, name: 'x; cmd' }]))
  assert.deepEqual(await systemVoices(signal), list)
  output = Buffer.from('[]')
  assert.deepEqual(await systemVoices(signal), [])
  output = Buffer.alloc(2)
  const text = '안녕 <audio/> & $(exit)\n💬'
  await systemSpeak({ ...input, text }, signal)
  await systemSpeak(input, signal)
  assert.equal(commands[0], commands[1])
  assert.equal(commands[3], commands[4])
  assert.ok(!commands[3].includes(input.name) && !commands[3].includes('안녕'))
  assert.deepEqual(JSON.parse(requests[3]), { name: input.name, text, rate: 125, pitch: '-50' })
  failure = Error(text)
  await assert.rejects(systemSpeak(input, signal), { ...unavailable, message: 'voice_unavailable' })
  assert.equal(process.listenerCount('exit'), exits)
})

test('cancellation releases both process slots and removes shutdown handlers', async (t) => {
  platform(t, 'win32')
  const exits = process.listenerCount('exit')
  const exec = t.mock.method(
    childProcess,
    'execFile',
    (
      _path: string,
      _args: string[],
      options: ExecFileOptionsWithBufferEncoding,
      done: (err: Error) => void
    ) => {
      options.signal!.addEventListener('abort', () => done(Error('cancelled')), { once: true })
      return { stdin: new PassThrough(), kill() {} }
    }
  )
  const controller = new AbortController()
  const first = systemVoices(controller.signal)
  const second = systemSpeak(input, controller.signal)
  await assert.rejects(systemSpeak(input, signal), unavailable)
  assert.equal(exec.mock.callCount(), 2)
  assert.equal(process.listenerCount('exit'), exits + 2)
  controller.abort()
  await assert.rejects(first, { name: 'AbortError' })
  await assert.rejects(second, { name: 'AbortError' })
  assert.equal(process.listenerCount('exit'), exits)
  const retry = new AbortController()
  const next = systemVoices(retry.signal)
  retry.abort()
  await assert.rejects(next, { name: 'AbortError' })
  assert.equal(exec.mock.callCount(), 3)
})
