import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, open, readFile, realpath, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join, resolve } from 'node:path'
import { z } from 'zod'
import { AgentChoice } from '@aibo/protocol'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor } from '../contract.ts'

// Only the private Electron utility process sets this in memory. Never inherit it
// in terminals, git or agents. The hosted server has no desktop capability.
export const embedded = () => process.env.AIBO_DESKTOP_TOKEN?.length === 64
export async function operator(db: Query, actor: Actor) {
  if (!embedded() || actor.role !== 'owner') return false
  return (await db.one(sql`SELECT id FROM users ORDER BY created_at,id LIMIT 1`))?.id === actor.user.id
}
export const HostId = z.string().regex(/^(local|wsl:[a-zA-Z0-9][. a-zA-Z0-9_-]{0,99})$/)
export const windows = process.platform === 'win32'
export type Launch = { file: string; args: string[]; cwd: string }
export const wsl = () => join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wsl.exe')
export const providers = ['agy', 'codex', 'gemini', 'opencode', 'copilot', 'claude'] as const
type Provider = (typeof providers)[number]
export type Machine = { id: string; name: string; agents: Provider[]; git: boolean }
type Tool = Provider | 'git' | 'pwsh' | 'powershell' | 'bash' | 'zsh' | 'sh' | 'node'
export function cleanEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([k, v]) =>
        v !== undefined &&
        !/^(AIBO_|DATABASE_URL$|PG|VOICE_|NODE_OPTIONS$|ELECTRON_|ORCA_|GIT_|HOST$|PORT$|DATA_ROOT$)/i.test(
          k
        )
    )
  ) as Record<string, string>
}
export function run(command: Launch, timeout = 10000, signal?: AbortSignal, room?: number) {
  return execute(command, cleanEnv(), timeout, signal, room)
}
function execute(
  { file, args, cwd }: Launch,
  env: NodeJS.ProcessEnv,
  timeout: number,
  signal?: AbortSignal,
  room = 512 * 1024
): Promise<string> {
  return new Promise((accept, reject) => {
    const child = spawn(file, args, {
      cwd,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      signal
    })
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('timed_out'))
    }, timeout)
    const data: Buffer[] = []
    let length = 0
    child.stdout.on('data', (chunk: Buffer) => {
      length += chunk.length
      if (length > room) child.kill()
      else data.push(chunk)
    })
    child.once('error', () => {
      clearTimeout(timer)
      reject(new Error('unavailable'))
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      if (code !== 0 || length > room) return reject(new Error('command_failed'))
      const bytes = Buffer.concat(data)
      accept(
        bytes
          .toString(bytes.includes(0) ? 'utf16le' : 'utf8')
          .replace(/^\uFEFF/, '')
          .trim()
      )
    })
  })
}
async function executable(file: string) {
  try {
    await access(file, constants.X_OK)
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}
async function native(tool: Tool) {
  const here = process.env.LOCALAPPDATA ?? ''
  const npm = join(process.env.APPDATA ?? '', 'npm', 'node_modules')
  // Do not scan the active project or honor relative PATH entries. Where an installer puts its
  // program is named here, because PATH is as old as this app: it was started before.
  const dirs = [
    ...(windows
      ? [
          join(here, 'agy', 'bin'),
          join(here, 'Programs', 'OpenAI', 'Codex', 'bin'),
          join(here, 'Microsoft', 'WinGet', 'Links'),
          ...(tool === 'opencode' ? [join(npm, '@opencode', 'cli', 'bin')] : []),
          ...(tool === 'codex' ? codexIn(npm, 'win32', 'pc-windows-msvc') : []),
          join(homedir(), '.local', 'bin'),
          join(homedir(), '.opencode', 'bin'),
          join(process.env.ProgramFiles ?? '', 'Git', 'cmd'),
          join(process.env.SystemRoot ?? '', 'System32', 'WindowsPowerShell', 'v1.0')
        ]
      : [join(homedir(), '.local', 'bin'), join(homedir(), '.opencode', 'bin')]),
    ...(process.env.PATH || '').split(delimiter)
  ]
  for (const dir of new Set(dirs)) {
    if (!isAbsolute(dir)) continue
    const path = join(dir, tool + (windows ? '.exe' : ''))
    if (await executable(path)) return path
  }
  return undefined
}
/** npm links to a script that needs Node. The program itself lies further inside. */
const codexIn = (modules: string, system: string, target: string) =>
  [
    ['x64', 'x86_64'],
    ['arm64', 'aarch64']
  ].map(([arch, name]) => {
    const inside = join('@openai', 'codex', 'node_modules', '@openai', `codex-${system}-${arch}`)
    return join(modules, inside, 'vendor', `${name}-${target}`, 'bin')
  })
// All script text is constant. Only known tool names are positional arguments. Whoever has Node from
// a version manager has Codex there too, and only their own shell has that on its PATH.
export const finder = [
  'export PATH="$HOME/.local/bin:$HOME/.opencode/bin:/usr/local/bin:/usr/bin:/bin:/home/linuxbrew/.linuxbrew/bin"',
  'packed() { for lib in "$HOME"/.nvm/versions/node/*/lib "$HOME"/.local/share/fnm/node-versions/*/installation/lib "$HOME/.volta/tools/image/packages/@openai/codex/lib" "$HOME/.npm-global/lib" "$HOME/.bun/install/global"',
  'do for file in "$lib"/node_modules/@openai/codex/node_modules/@openai/codex-linux-*/vendor/*/bin/codex "$lib"/node_modules/@openai/codex-linux-*/vendor/*/bin/codex',
  'do if [ -x "$file" ]',
  'then found=$file',
  'fi',
  'done',
  'done',
  'echo "$found"',
  '}',
  'for name do file=$(command -v "$name")',
  'if [ -z "$file" ] && [ "$name" = codex ]',
  'then file=$(packed)',
  'fi',
  'if [ -n "$file" ]',
  'then printf "%s\\t%s\\n" "$name" "$file"',
  'fi',
  'done',
  'exit 0'
].join('; ')
/** A folder as programs on that machine name it. */
export function linuxPath(cwd: string, host: string) {
  const unc = /^\\\\(?:wsl\.localhost|wsl\$)\\([^\\]+)\\?(.*)$/i.exec(cwd)
  if (!unc) return cwd
  if (host !== 'wsl:' + unc[1]) fail(400, 'host_mismatch')
  return '/' + unc[2].replaceAll('\\', '/')
}
function linux(host: string, cwd: string, args: string[]): Launch {
  if (!windows || !HostId.safeParse(host).success || !host.startsWith('wsl:')) fail(400, 'invalid_host')
  return {
    file: wsl(),
    cwd: homedir(),
    args: ['--distribution', host.slice(4), '--cd', linuxPath(cwd, host), '--exec', ...args]
  }
}
const cache = new Map<string, Promise<Map<Tool, string>>>()
export function binaries(host: string) {
  let current = cache.get(host)
  if (!current) {
    current = (async () => {
      const tools: Tool[] = [
        ...providers,
        'git',
        'node',
        ...(host === 'local' && windows
          ? (['pwsh', 'powershell'] as const)
          : (['zsh', 'bash', 'sh'] as const))
      ]
      const map = new Map<Tool, string>()
      if (host === 'local') {
        await Promise.all(
          tools.map(async (key) => {
            const file = await native(key)
            if (file) map.set(key, file)
          })
        )
      } else {
        const names = await run(linux(host, '/', ['/bin/sh', '-c', finder, 'aibo', ...tools]), 15000)
        for (const line of names.split(/\r?\n/)) {
          const [key, path] = line.split('\t')
          if (tools.includes(key as Tool) && path?.startsWith('/')) map.set(key as Tool, path)
        }
      }
      return map
    })()
    cache.set(host, current)
    current.catch(() => {
      if (cache.get(host) === current) cache.delete(host)
    })
  }
  return current
}
// A rescan may discover new tools. Between scans, drop removed executables without silently
// switching a saved choice to another binary on PATH. An agent that brings itself up to date leaves
// a link in the same place that leads elsewhere, so where it leads is looked up each time.
async function installed(host: string, files: Map<Tool, string>, tool: Tool) {
  const file = files.get(tool)
  if (!file || host !== 'local') return file
  if (await executable(file)) return realpath(file)
  files.delete(tool)
  return undefined
}
export async function machines(refresh = false): Promise<Machine[]> {
  if (refresh) cache.clear()
  const hosts = ['local']
  if (windows) {
    const names = await run({ file: wsl(), cwd: homedir(), args: ['--list', '--quiet'] }, 8000).catch(
      () => ''
    )
    for (const name of names.split(/\r?\n/).slice(0, 12)) {
      const id = 'wsl:' + name.trim()
      if (HostId.safeParse(id).success && !/docker-desktop|podman-machine/i.test(name)) hosts.push(id)
    }
  }
  return (
    await Promise.all(
      hosts.map(async (id) => {
        const files = await binaries(id).catch(() => null)
        if (!files) return null
        const name =
          id === 'local'
            ? windows
              ? 'Windows'
              : process.platform === 'darwin'
                ? 'macOS'
                : 'Linux'
            : id.slice(4) + ' (WSL)'
        const paths = await Promise.all(providers.map((p) => installed(id, files, p)))
        return { id, name, agents: providers.filter((_, i) => paths[i]), git: files.has('git') }
      })
    )
  ).filter((x): x is Machine => x !== null)
}
export async function launch(host: string, tool: Tool, args: string[], cwd: string): Promise<Launch> {
  const file = await installed(host, await binaries(host), tool)
  if (!file) fail(422, 'missing_tool')
  return host === 'local' ? { file, args, cwd: resolve(cwd) } : linux(host, cwd, [file, ...args])
}
/** `extra` names the conversation an agent starts with or picks up again. */
export async function terminal(
  host: string,
  folder: string,
  choice: AgentChoice,
  extra: string[] = []
): Promise<Launch> {
  if (!(await stat(folder).catch(() => null))?.isDirectory()) fail(422, 'folder_missing')
  // A shell may run on another machine of this PC, in the same folder.
  if (choice.agent === 'shell' && choice.model && choice.model !== host) {
    if (!(await machines()).some((m) => m.id === choice.model)) fail(422, 'host_unavailable')
    host = choice.model
    if (host !== 'local' && !folder.startsWith('\\\\'))
      return { file: wsl(), cwd: homedir(), args: ['--distribution', host.slice(4), '--cd', folder] }
  }
  const files = await binaries(host)
  if (choice.agent === 'shell') {
    // Preserve the distribution's chosen login shell, including its normal environment.
    if (host !== 'local')
      return {
        ...linux(host, folder, []),
        args: ['--distribution', host.slice(4), '--cd', linuxPath(folder, host)]
      }
    const tool =
      host === 'local' && windows
        ? files.has('pwsh')
          ? 'pwsh'
          : 'powershell'
        : files.has('zsh') && (process.env.SHELL?.endsWith('/zsh') || !files.has('bash'))
          ? 'zsh'
          : files.has('bash')
            ? 'bash'
            : 'sh'
    return launch(host, tool, [], folder)
  }
  const args = choice.model ? ['--model', choice.model] : []
  return launch(host, choice.agent, [...extra, ...args], folder)
}

/** A file in the home folder of the person on that machine. Only read. Empty when there is none. */
export async function homeFile(host: string, path: string) {
  if (host === 'local') return readFile(join(homedir(), path), 'utf8').catch(() => '')
  const script = 'cat "$HOME/$1"'
  return run(linux(host, '/', ['/bin/sh', '-c', script, 'aibo', path])).catch(() => '')
}
/** The home folder of the person there, as this app reaches it. */
export async function homeOn(host: string) {
  if (host === 'local') return homedir()
  const path = await run(linux(host, '/', ['/bin/sh', '-c', 'printf %s "$HOME"']))
  return '\\\\wsl.localhost\\' + host.slice(4) + path.replaceAll('/', '\\')
}

/** Deletes a folder with everything in it. Never follows a link out of it. */
export async function removeFolder(host: string, path: string) {
  // Thousands of small files of a Linux on this PC take minutes from the other side.
  if (host !== 'local' && path.startsWith('\\\\'))
    return void (await run(linux(host, '/', ['/bin/rm', '-rf', '--', linuxPath(path, host)]), 300000))
  await rm(path, { recursive: true, force: true, maxRetries: 6, retryDelay: 300 })
}

// Where each agent lists the requests it was given, with the conversation they belong to.
const diaries = {
  claude: ['CLAUDE_CONFIG_DIR', '.claude'],
  codex: ['CODEX_HOME', '.codex'],
  agy: ['AIBO_NONE', '.gemini/antigravity-cli']
} as const
export type Diarist = keyof typeof diaries
export const keepsDiary = (agent: string): agent is Diarist => Object.hasOwn(diaries, agent)
/** The latest lines of that list. It is only ever read. */
export async function diary(host: string, agent: Diarist, most = 64 * 1024) {
  const [variable, usual] = diaries[agent]
  if (host !== 'local')
    return run(
      linux(host, '/', [
        '/bin/sh',
        '-c',
        'tail -c ' + most + ' "${' + variable + ':-$HOME/' + usual + '}/history.jsonl"'
      ]),
      10000,
      undefined,
      most
    ).catch(() => '')
  const root = process.env[variable]
  const path = join(root && isAbsolute(root) ? root : join(homedir(), usual), 'history.jsonl')
  const file = await open(path, 'r').catch(() => null)
  if (!file) return ''
  try {
    const { size } = await file.stat()
    const data = Buffer.alloc(Math.min(size, most))
    const { bytesRead } = await file.read(data, 0, data.length, size - data.length)
    return data.subarray(0, bytesRead).toString('utf8')
  } finally {
    await file.close()
  }
}
function gitCommand(host: string, folder: string, args: string[]) {
  return launch(
    host,
    'git',
    [
      '-c',
      'core.hooksPath=' + (windows && host === 'local' ? 'NUL' : '/dev/null'),
      '-c',
      'core.fsmonitor=false',
      ...(windows && host === 'local' ? ['-c', 'core.longpaths=true'] : []),
      ...args
    ],
    folder
  )
}
export async function git(host: string, folder: string, args: string[], most = 60000) {
  // What a generator made is thousands of files, and all of them are named.
  return run(await gitCommand(host, folder, args), most, undefined, 32 * 1024 * 1024)
}

export async function worktreeDestination(host: string, path: string) {
  if (host === 'local') return path
  const dest = linuxPath(path, host)
  return dest.startsWith('/') ? dest : run(linux(host, '/', ['/usr/bin/wslpath', '-u', dest]))
}
