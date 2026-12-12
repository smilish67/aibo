import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { mkdtemp, mkdir, writeFile, rm, readFile, symlink, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'
import { setImmediate as turn } from 'node:timers/promises'
import { test, type TestContext } from 'node:test'
import type { AmadeusLocation } from '../src/main/amadeus/location'
import type { StartSpeech } from '../src/main/amadeus/pipe'
import { AmadeusSpeech } from '../src/main/amadeus/speech'
import { voiceWorker } from '../src/main/amadeus/worker'
import { Hearing } from '../src/main/hearing'
import { wav } from '../src/main/hearing/recognize'
import { VoiceHost } from '../src/main/voice'
import { voiceSchema } from '../src/shared/domain'

const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const sample = new Uint8Array(
  Int16Array.from({ length: 9600 }, (_, i) => 3000 * Math.sin(i / 12)).buffer
)
const audio = wav(sample)!
const moduleNames = [
  'voice.py',
  'voice_asr.py',
  'voice_speaker.py',
  'secretary/__init__.py',
  'secretary/tools.py',
  '.venv/pyvenv.cfg'
]
const fixture = (path = '/home/demo/fixture'): AmadeusLocation => ({
  distribution: 'Demo-1',
  workspace: String.raw`\\wsl.localhost\Demo-1` + path.replaceAll('/', '\\'),
  linuxPath: path,
  fingerprint: digest('fixture'),
  interpreterHash: digest('interpreter'),
  moduleHashes: Object.fromEntries(moduleNames.map((name) => [name, digest(name)]))
})
const speaking = {
  voice: 'Amadeus · 일본어',
  language: 'ja-JP',
  engine: 'amadeus',
  enabled: true,
  rate: 1,
  pitch: 1,
  volume: 0.8,
  text: '準備ができました。'
}
const hearing = { mode: 'amadeus', language: 'ko', approved: true }
async function temporary(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'aibo-voice-fixture-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

type Message = Record<string, any>
function fake(handler: (value: Message) => Message | undefined) {
  const calls: Message[] = []
  let launches = 0,
    exits = 0
  const start: StartSpeech = () => {
    launches++
    const stdout = new PassThrough(),
      stdin = new PassThrough()
    const child = Object.assign(new EventEmitter(), {
      stdin,
      stdout,
      exitCode: null as number | null,
      signalCode: null,
      kill: () => true
    })
    stdin.on('data', (line: Buffer) => {
      const input = JSON.parse(line.toString('utf8'))
      calls.push(input)
      const response = handler(input)
      if (!response) return
      const output = JSON.stringify({ id: input.id, ...response }) + '\n'
      stdout.write(output.slice(0, 9))
      stdout.write(output.slice(9))
    })
    stdin.on('finish', () => {
      exits++
      child.exitCode = 0
      stdout.end()
      child.emit('close', 0)
    })
    return child as unknown as ReturnType<StartSpeech>
  }
  return { start, calls, launches: () => launches, exits: () => exits }
}

test('the adapter cannot launch before approval, with missing proof, or with a renderer path', async (t) => {
  const root = await temporary(t)
  let location: AmadeusLocation | null = null
  const runner = fake(() => assert.fail('not approved'))
  const speech = new AmadeusSpeech(async () => location, runner.start)
  const mic = new Hearing(root, undefined, speech)
  const host = new VoiceHost(speech)
  t.after(() => {
    mic.close()
    host.close()
    speech.close()
  })
  assert.equal(await speech.available(), false)
  assert.deepEqual(((await mic.invoke('hearing:status')) as Message).amadeus, undefined)
  if (process.platform !== 'win32') assert.deepEqual(await host.invoke('voice:list', {}), [])
  await assert.rejects(mic.invoke('hearing:save', hearing), /승인/)
  await assert.rejects(host.invoke('voice:read', speaking), /승인/)
  location = fixture()
  await assert.rejects(mic.invoke('hearing:save', { ...hearing, approved: false }), /동의/)
  await assert.rejects(mic.invoke('hearing:save', { ...hearing, path: '/any' }), /동의/)
  assert.equal(voiceSchema.parse(speaking).engine, 'amadeus')
  if (process.platform !== 'win32')
    assert.deepEqual(
      ((await host.invoke('voice:list', {})) as Message[]).map((v) => v.engine),
      ['amadeus', 'amadeus']
    )
  assert.equal(await speech.available(), true)
  for (const patch of [
    { fingerprint: 'changed' },
    { moduleHashes: undefined },
    { interpreterHash: undefined },
    { workspace: '\\\\other\\share\\app' },
    { linuxPath: '/home/other' },
    { distribution: '--exec' },
    { moduleHashes: { ...location.moduleHashes, 'voice_asr.py': '' } }
  ]) {
    location = { ...fixture(), ...patch }
    assert.equal(await speech.available(), false)
    await assert.rejects(host.invoke('voice:read', speaking), /승인/)
  }
  assert.equal(runner.launches(), 0)
})

test('only a verified pipe receives text or PCM, rejects unrelated languages and stops on revocation', async (t) => {
  const root = await temporary(t)
  let location: AmadeusLocation | null = fixture()
  const runner = fake((p) =>
    p.op === 'prepare'
      ? { ready: true }
      : p.op === 'hear'
        ? { text: '  합성\n 결과  ' }
        : { wav: audio.toString('base64') }
  )
  const speech = new AmadeusSpeech(async () => location, runner.start)
  const mic = new Hearing(root, undefined, speech)
  const host = new VoiceHost(speech)
  t.after(() => {
    mic.close()
    host.close()
    speech.close()
  })
  assert.equal(((await mic.invoke('hearing:save', hearing)) as Message).mode, 'amadeus')
  assert.deepEqual(JSON.parse(await readFile(join(root, 'hearing/settings.json'), 'utf8')), {
    mode: 'amadeus',
    language: 'ko'
  })
  await assert.rejects(
    host.invoke('voice:read', { ...speaking, text: '한국어 제안문입니다.' }),
    /건너뛰/
  )
  await assert.rejects(
    host.invoke('voice:read', { ...speaking, text: 'English instead.' }),
    /건너뛰/
  )
  assert.equal(runner.launches(), 0)
  const id = randomUUID()
  await mic.invoke('hearing:start', { id })
  assert.equal(runner.launches(), 0)
  assert.equal(await mic.invoke('hearing:transcribe', { id, pcm: sample }), '합성 결과')
  assert.deepEqual(Object.keys(runner.calls[0]).sort(), ['hashes', 'id', 'interpreter', 'op'])
  assert.equal(runner.calls[0].op, 'prepare')
  assert.equal(runner.calls[1].op, 'hear')
  assert.equal(runner.calls[1].language, 'ko')
  assert.equal(runner.calls[1].wav, audio.toString('base64'))
  assert.deepEqual(await host.invoke('voice:read', speaking), new Uint8Array(audio))
  assert.equal(runner.calls[2].language, 'ja')
  assert.deepEqual(
    await host.invoke('voice:read', {
      ...speaking,
      language: 'en-US',
      voice: 'Amadeus · 영어',
      text: 'Hello there.'
    }),
    new Uint8Array(audio)
  )
  assert.equal(runner.calls[3].language, 'en')
  assert.equal(runner.launches(), 1)
  await mic.invoke('hearing:start', { id })
  location = null
  await assert.rejects(mic.invoke('hearing:transcribe', { id, pcm: sample }), /승인/)
  assert.equal(runner.calls.length, 4)
  await turn()
  assert.equal(runner.exits(), 1)
  await assert.rejects(mic.invoke('hearing:start', { id }), /승인/)
  mic.disconnectAmadeus()
  assert.equal(((await mic.invoke('hearing:status')) as Message).mode, 'off')
  await mic.invoke('hearing:save', {
    mode: 'server',
    language: 'ko',
    endpoint: 'http://127.0.0.1:8080/inference',
    model: '',
    approved: true
  })
  mic.disconnectAmadeus()
  assert.equal(((await mic.invoke('hearing:status')) as Message).mode, 'server')
})

test('invalid worker readiness, crossed replies, malformed audio and stale approval fail closed', async () => {
  for (const response of [{ ready: false }, { id: 'wrong', ready: true }, { ready: true }]) {
    const runner = fake((p) => (p.op === 'prepare' ? response : { wav: 'aW52YWxpZA==' }))
    const speech = new AmadeusSpeech(async () => fixture(), runner.start)
    const host = new VoiceHost(speech)
    await assert.rejects(host.invoke('voice:read', speaking), /아마데우스/)
    assert.equal(runner.calls.length, response.id || !response.ready ? 1 : 2)
    host.close()
    speech.close()
  }
  let grant!: (value: AmadeusLocation) => void
  const runner = fake(() => assert.fail('late grant'))
  const speech = new AmadeusSpeech(
    () =>
      new Promise((r) => {
        grant = r
      }),
    runner.start
  )
  const host = new VoiceHost(speech)
  const delayed = host.invoke('voice:read', speaking)
  speech.release()
  grant(fixture())
  await assert.rejects(delayed, /중단/)
  speech.close()
  assert.equal(runner.launches(), 0)
})

test('the stop action tears down a blocked synthesis and late capture checks cannot restore a microphone', async (t) => {
  const root = await temporary(t)
  const runner = fake((p) => (p.op === 'prepare' ? { ready: true } : undefined))
  let grant: ((loc: AmadeusLocation) => void) | undefined
  let delay = false
  const speech = new AmadeusSpeech(
    async () => (delay ? new Promise((r) => (grant = r)) : fixture()),
    runner.start
  )
  const mic = new Hearing(root, undefined, speech)
  const host = new VoiceHost(speech)
  t.after(() => {
    mic.close()
    host.close()
    speech.close()
  })
  const pending = host.invoke('voice:read', speaking)
  await turn()
  assert.equal(runner.calls.at(-1)?.op, 'speak')
  await host.invoke('voice:stop', {})
  await assert.rejects(pending, /중단/)
  await turn()
  assert.equal(runner.exits(), 1)
  await mic.invoke('hearing:save', hearing)
  const id = randomUUID()
  delay = true
  const begin = mic.invoke('hearing:start', { id })
  await mic.invoke('hearing:cancel', { id })
  grant!(fixture())
  await assert.rejects(begin, /바뀌/)
  delay = false
  const next = randomUUID()
  await mic.invoke('hearing:start', { id: next })
  const recognition = mic.invoke('hearing:transcribe', { id: next, pcm: sample })
  await turn()
  assert.equal(runner.calls.at(-1)?.op, 'hear')
  await mic.invoke('hearing:cancel', { id: next })
  await assert.rejects(recognition, /취소/)
  await turn()
  assert.equal(runner.exits(), 2)
})

test(
  'the fixed bridge verifies a synthetic installation, keeps stdin private and reaps blocked native work on EOF',
  { skip: process.platform !== 'linux', timeout: 15000 },
  async (t) => {
    const root = await temporary(t)
    const binary = await readFile('/usr/bin/python3').catch(() => null)
    if (!binary) {
      t.skip('Optional Linux Python interpreter unavailable')
      return
    }
    const python = join(root, '.venv/bin/python')
    await mkdir(join(root, '.venv/bin'), { recursive: true })
    await mkdir(join(root, 'secretary'))
    await symlink('/usr/bin/python3', python)
    const sources: Record<string, string> = {
      '.venv/pyvenv.cfg': 'include-system-site-packages = false',
      'secretary/__init__.py': '# synthetic empty package',
      'secretary/tools.py': 'FLAG = 7',
      'voice_asr.py': 'CHECK = 5',
      'voice_speaker.py': 'RATE = 16000',
      'voice.py': `
import base64, os, sys, time
from pathlib import Path
from secretary.tools import FLAG
from voice_asr import CHECK
from voice_speaker import RATE
print("diagnostics are not protocol")
assert os.getenv("NO_FORWARD") is None
assert os.environ["HF_HUB_OFFLINE"] == "1"
assert os.environ["HOME"] == os.getcwd()
assert sys.flags.isolated and sys.flags.no_site and sys.dont_write_bytecode
assert FLAG + CHECK == 12 and RATE == 16000
def recognize(data, language, mode):
    assert data[:4] == b"RIFF" and language == "ko" and mode == "cpu"
    return "합성 입력입니다", "fixture"
def synthesize(text, lang):
    if text == "Please wait.":
        Path(__file__).with_name("waiting").touch()
        time.sleep(120)
    assert text == "準備ができました。" and lang == "ja"
    return base64.b64decode("${audio.toString('base64')}")
`
    }
    const location = fixture(root)
    location.moduleHashes = {}
    location.interpreterHash = digest(binary)
    for (const [name, data] of Object.entries(sources)) {
      await writeFile(join(root, name), data)
      location.moduleHashes[name] = digest(data)
    }
    const processes: ReturnType<StartSpeech>[] = []
    const closed: Promise<any[]>[] = []
    const runner: StartSpeech = () => {
      const p = spawn(python, ['-I', '-S', '-B', '-u', '-c', voiceWorker], {
        cwd: root,
        stdio: ['pipe', 'pipe', 'ignore'],
        shell: false,
        env: { NO_FORWARD: 'synthetic' }
      })
      processes.push(p)
      closed.push(once(p, 'close'))
      return p
    }
    const speech = new AmadeusSpeech(async () => location, runner)
    const host = new VoiceHost(speech)
    t.after(() => {
      host.close()
      speech.close()
    })
    assert.deepEqual(await host.invoke('voice:read', speaking), new Uint8Array(audio))
    const signal = AbortSignal.timeout(4_000)
    assert.equal(await speech.recognize(audio, 'ko', signal), '합성 입력입니다')
    assert.equal(processes.length, 1)
    const pending = host.invoke('voice:read', {
      ...speaking,
      language: 'en-US',
      voice: 'Amadeus · 영어',
      text: 'Please wait.'
    })
    const stopped = assert.rejects(pending, /중단/)
    for (let i = 0; i < 90 && !(await readdir(root)).includes('waiting'); i++) {
      await new Promise((r) => setTimeout(r, 12))
    }
    assert.ok((await readdir(root)).includes('waiting'))
    await host.invoke('voice:stop', {})
    await stopped
    assert.deepEqual(await closed[0], [0, null])
    assert.ok(!(await readdir(root)).includes('__pycache__'))
    assert.ok(!(await readdir(join(root, 'secretary'))).includes('__pycache__'))
    await writeFile(join(root, 'voice.py'), sources['voice.py'] + '\n# update\n')
    await assert.rejects(host.invoke('voice:read', speaking), /아마데우스/)
    await closed[1]
    await writeFile(join(root, 'voice.py'), sources['voice.py'])
    location.interpreterHash = digest('untrusted')
    await assert.rejects(host.invoke('voice:read', speaking), /아마데우스/)
    await closed[2]
    assert.equal(processes.length, 3)
  }
)

test('the Windows launch is fixed to the approved interpreter with no shell or inherited account environment', async () => {
  const bundle = await build({
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    entryPoints: ['src/main/amadeus/pipe.ts']
  })
  const requireNode = createRequire(import.meta.url)
  const mod = { exports: {} as any }
  let call: any
  runInNewContext(bundle.outputFiles[0].text, {
    module: mod,
    process: {
      platform: 'win32',
      env: { SystemRoot: 'C:\\Windows', PATH: 'untrusted', AIBO_PRIVATE: 'sensitive' }
    },
    require: (name: string) => {
      if (name === 'node:child_process')
        return {
          spawn: (cmd: string, args: string[], options: any) => {
            call = { cmd, args, options }
          }
        }
      if (name === 'node:path' || name === 'node:crypto') return requireNode(name)
      throw Error('unexpected import')
    }
  })
  const location = fixture('/home/demo/space name')
  mod.exports.startSpeech(location)
  assert.equal(call.cmd, 'C:\\Windows\\System32\\wsl.exe')
  assert.equal(call.options.shell, false)
  assert.equal(call.options.windowsHide, true)
  assert.deepEqual([...call.options.stdio], ['pipe', 'pipe', 'ignore'])
  assert.deepEqual(
    { ...call.options.env },
    { SystemRoot: 'C:\\Windows', PATH: 'C:\\Windows\\System32', WSLENV: '' }
  )
  assert.deepEqual(
    [...call.args],
    [
      '--distribution',
      'Demo-1',
      '--cd',
      '/',
      '--exec',
      location.linuxPath + '/.venv/bin/python',
      '-I',
      '-S',
      '-B',
      '-u',
      '-c',
      voiceWorker
    ]
  )
})
