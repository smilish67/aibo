import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { expected } from '../characters/voices.ts'
import { fail, type Context } from '../contract.ts'
import { cleanEnv, embedded, HostId, machines, operator, run, worktreeDestination, wsl } from './host.ts'

// An Amadeus installation already on this PC brings its own voice models and
// speech recognition. Aibo borrows them: the folder is only read, the process
// starts with the first word and ends with the app.
const Engine = z.strictObject({ host: HostId, folder: z.string().max(4096).startsWith('/') })
type Engine = z.infer<typeof Engine>
type Running = { child: ChildProcess; url: string; token: string }
type Life = { started: Promise<Running>; running?: Running; loaded?: boolean }
const helper = fileURLToPath(new URL('./kurisu-voice.py', import.meta.url))
const marker = '/.models/voice/kurisu/config.json'
const idle = 30 * 60_000

const command = (host: string, file: string, args: string[]) =>
  host === 'local'
    ? { file, args, cwd: homedir() }
    : {
        file: wsl(),
        args: ['--distribution', host.slice(4), '--cd', '~', '--exec', file, ...args],
        cwd: homedir()
      }

async function find(): Promise<Engine | undefined> {
  for (const { id } of await machines()) {
    if (id === 'local' && process.platform === 'win32') continue
    const home = await run(command(id, '/bin/sh', ['-c', 'printf %s "$HOME"']), 5000).catch(() => '')
    if (!home) continue
    const args = [
      home,
      '-maxdepth',
      '9',
      '(',
      '-name',
      'node_modules',
      '-o',
      '-name',
      '.venv',
      '-o',
      '-name',
      '.cache',
      ')',
      '-prune',
      '-o',
      '-path',
      '*' + marker,
      '-print',
      '-quit'
    ]
    // find also exits with an error after an unreadable folder it did not need.
    const found = await run(
      command(id, '/bin/sh', ['-c', 'find "$@" 2>/dev/null; exit 0', 'find', ...args]),
      20000
    ).catch(() => '')
    const file = found.split('\n')[0]?.trim()
    if (file?.endsWith(marker)) return { host: id, folder: file.slice(0, -marker.length) }
  }
}

export type VoiceEngine = ReturnType<typeof voiceEngine>
const engines = new WeakMap<Context, VoiceEngine>()
export const engineOf = (ctx: Context) => engines.get(ctx)

function voiceEngine(ctx: Context) {
  const file = join(ctx.dataRoot, 'voice-engine.json')
  let life: Life | undefined
  let warming: Promise<void> | undefined
  let failedAt = 0
  let timer: NodeJS.Timeout | undefined
  const load = async () =>
    Engine.safeParse(
      await readFile(file, 'utf8')
        .then(JSON.parse)
        .catch(() => null)
    ).data
  function stop() {
    clearTimeout(timer)
    const previous = life
    life = undefined
    void previous?.started.then(
      (r) => r.child.stdin?.end(),
      () => {}
    )
  }
  function begin(engine: Engine) {
    const over = () => {
      if (life === mine) life = undefined
    }
    const mine: Life = { started: start(engine, over).then((r) => (mine.running = r)) }
    mine.started.catch(over)
    return (life = mine)
  }
  async function start({ host, folder }: Engine, over: () => void): Promise<Running> {
    const token = randomBytes(32).toString('base64url')
    const script = await worktreeDestination(host, helper)
    const { file, args, cwd } = command(host, posix.join(folder, '.venv/bin/python'), [
      '-B',
      script,
      '--engine',
      folder
    ])
    const child = spawn(file, args, {
      cwd,
      env: cleanEnv(),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore']
    })
    child.stdin.on('error', () => {})
    child.stdin.write(token + '\n')
    const port = await new Promise<number>((resolve, reject) => {
      const deadline = setTimeout(() => reject(Error('voice_unavailable')), 60_000)
      createInterface({ input: child.stdout }).once('line', (line) => {
        clearTimeout(deadline)
        try {
          resolve(z.object({ port: z.int().min(1024).max(65535) }).parse(JSON.parse(line)).port)
        } catch {
          reject(Error('voice_unavailable'))
        }
      })
      child.once('error', reject)
      child.once('exit', () => reject(Error('voice_unavailable')))
    }).catch((error) => {
      child.kill()
      throw error
    })
    child.once('exit', over)
    return { child, token, url: 'http://127.0.0.1:' + port }
  }
  /** Starts the engine when needed. Undefined means this PC has none. */
  async function request(path: string, init: RequestInit = {}) {
    const engine = await load()
    if (!engine) return
    const { url, token } = await (life ?? begin(engine)).started
    clearTimeout(timer)
    timer = setTimeout(stop, idle)
    timer.unref()
    return fetch(url + path, {
      ...init,
      redirect: 'error',
      headers: { ...(init.headers as Record<string, string>), Authorization: 'Bearer ' + token }
    })
  }
  /** Loads the models. That takes about half a minute the first time. */
  function warm() {
    return (warming ??= request('/prepare', {
      method: 'POST',
      body: JSON.stringify({ speech: true, language: expected() }),
      signal: AbortSignal.timeout(180_000)
    })
      .then((res) => {
        if (!res?.ok) throw Error('voice_unavailable')
        failedAt = 0
      })
      .catch((error) => {
        failedAt = Date.now()
        throw error
      })
      .finally(() => (warming = undefined)))
  }
  /** Whether it could speak this moment. Asking wakes it, so that it can a little later. */
  async function awake(): Promise<'yes' | 'soon' | 'no'> {
    if (!(await load())) return 'no'
    // While it loads for the first time it is too busy to answer.
    const now = life
    if (now?.running && (now.loaded || !warming)) {
      const health = await request('/health', { signal: AbortSignal.timeout(2000) })
        .then((res) => res?.json())
        .catch(() => undefined)
      if ((now.loaded = !!health?.tts?.loaded)) return 'yes'
    }
    if (Date.now() - failedAt < 60_000) return 'no'
    void warm().catch(() => {})
    return 'soon'
  }
  ctx.app.addHook('preClose', async () => stop())
  return {
    request,
    warm,
    awake,
    connected: async () => !!(await load()),
    async connect() {
      const engine = (await load()) ?? (await find())
      if (!engine) return false
      await writeFile(file + '.tmp', JSON.stringify(engine), { mode: 0o600 })
      await rename(file + '.tmp', file)
      return true
    },
    async forget() {
      stop()
      await rm(file, { force: true })
    }
  }
}
export function installVoiceEngine(ctx: Context) {
  if (!embedded()) return
  const engine = voiceEngine(ctx)
  engines.set(ctx, engine)
  ctx.app.post('/api/workspaces/:workspaceId/voice/engine', async (req) => {
    const { workspaceId } = z.object({ workspaceId: Id }).parse(req.params)
    const actor = await ctx.security.actor(req, workspaceId, true)
    if (!(await operator(ctx.db, actor))) fail(403, 'operator_only')
    const { action } = z
      .strictObject({ action: z.enum(['connect', 'prepare', 'forget']) })
      .parse(req.body)
    if (action === 'forget') await engine.forget()
    else if (action === 'connect') return { connected: await engine.connect() }
    else if (await engine.connected()) {
      await engine.warm().catch(() => fail(503, 'voice_unavailable'))
      return { connected: true, ready: true }
    }
    return { connected: await engine.connected() }
  })
}
