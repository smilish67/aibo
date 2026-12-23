import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, lstat, open, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path'
import { z } from 'zod'
import { AgentChoice } from '@aibo/protocol'
import { tr } from '@aibo/words'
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
export function run(command: Launch, timeout = 10000, signal?: AbortSignal) {
  return execute(command, cleanEnv(), timeout, signal)
}
function execute(
  { file, args, cwd }: Launch,
  env: NodeJS.ProcessEnv,
  timeout: number,
  signal?: AbortSignal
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
      if (length > 512 * 1024) child.kill()
      else data.push(chunk)
    })
    child.once('error', () => {
      clearTimeout(timer)
      reject(new Error('unavailable'))
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      if (code !== 0 || length > 512 * 1024) return reject(new Error('command_failed'))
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
  // Do not scan the active project or honor relative PATH entries.
  const dirs = [
    ...(windows
      ? [
          join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin'),
          ...(tool === 'opencode'
            ? [join(process.env.APPDATA ?? '', 'npm', 'node_modules', '@opencode', 'cli', 'bin')]
            : []),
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
    try {
      if (await executable(path)) return await realpath(path)
    } catch {
      /* absent here */
    }
  }
  return undefined
}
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
        // All script text is constant. Only known tool names are positional arguments.
        const script =
          'export PATH="$HOME/.local/bin:$HOME/.opencode/bin:/usr/local/bin:/usr/bin:/bin"; for name do file=$(command -v "$name") && printf "%s\\t%s\\n" "$name" "$file"; done; exit 0'
        const names = await run(linux(host, '/', ['/bin/sh', '-c', script, 'aibo', ...tools]), 15000)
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
// A rescan may discover new tools. Between scans, drop removed executables
// without silently switching a saved choice to another binary on PATH.
async function installed(host: string, files: Map<Tool, string>, tool: Tool) {
  const file = files.get(tool)
  if (file && host === 'local' && !(await executable(file))) {
    files.delete(tool)
    return undefined
  }
  return file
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

// Where each agent lists the requests it was given, with the conversation they belong to.
const diaries = {
  claude: ['CLAUDE_CONFIG_DIR', '.claude'],
  codex: ['CODEX_HOME', '.codex'],
  agy: ['AIBO_NONE', '.gemini/antigravity-cli']
} as const
export type Diarist = keyof typeof diaries
export const keepsDiary = (agent: string): agent is Diarist => Object.hasOwn(diaries, agent)
/** The latest lines of that list. Only read, and only to find a conversation again. */
export async function diary(host: string, agent: Diarist) {
  const [variable, usual] = diaries[agent]
  const most = 64 * 1024
  if (host !== 'local')
    return run(
      linux(host, '/', [
        '/bin/sh',
        '-c',
        'tail -c ' + most + ' "${' + variable + ':-$HOME/' + usual + '}/history.jsonl"'
      ])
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
      ...args
    ],
    folder
  )
}
export async function git(host: string, folder: string, args: string[]) {
  return run(await gitCommand(host, folder, args), 60000)
}

async function localGitDirectory(folder: string) {
  if (
    !isAbsolute(folder) ||
    (windows && /^[\\/]{2}/.test(folder)) ||
    relative(folder, await realpath(folder))
  )
    throw Error('folder_changed')
  const marker = join(folder, '.git')
  const info = await lstat(marker).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!info) return
  if (info.isDirectory()) return marker
  // A linked worktree's private index must point back to this exact checkout.
  if (!info.isFile() || info.size > 8192) throw Error('invalid_repository')
  const path = /^gitdir: (.+)\r?\n?$/u.exec(await readFile(marker, 'utf8'))?.[1]
  if (!path || (windows && /^[\\/]{2}/.test(path))) throw Error('invalid_worktree')
  const directory = resolve(folder, path)
  const back = join(directory, 'gitdir')
  const link = await lstat(back)
  if (!link.isFile() || link.size > 8192) throw Error('invalid_worktree')
  if (relative(marker, resolve(directory, (await readFile(back, 'utf8')).trimEnd())))
    throw Error('wrong_worktree')
  return directory
}

export async function localGitStatus(folder: string) {
  const directory = await localGitDirectory(folder)
  if (!directory) return tr("This work area isn't a Git repository. Choose one with a repository.")
  // Reading a split index refreshes its mtime even with --no-optional-locks.
  if ((await readdir(directory)).some((name) => /^sharedindex\./i.test(name)))
    return tr("The state of a repository with a split index can't be read without writing.")

  // Explicit roots prevent parent discovery and core.worktree redirection. Do not
  // load machine-wide commands or fetch missing objects from partial clones.
  const env = {
    ...cleanEnv(),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: '',
    GIT_TERMINAL_PROMPT: '0'
  }
  const read = async (...args: string[]) => {
    const command = await gitCommand('local', folder, [
      '--no-optional-locks',
      '--no-pager',
      '--git-dir=.git',
      '--work-tree=.',
      '-c',
      'status.submoduleSummary=false',
      '-c',
      'submodule.recurse=false',
      ...args
    ])
    return execute(command, env, 10000)
  }
  // Even status can run clean/process filters while comparing tracked files.
  // Inspect only key names, refusing indirection and executable filters.
  const keys = await read('config', '--list', '--name-only', '--no-includes')
  const unsafe =
    /^(?:include(?:if)?\.|filter\.|extensions\.partialclone$|remote\..*\.promisor$|diff\..*\.(?:textconv|command)$|diff\.external$|core\.alternaterefscommand$)/im
  if (unsafe.test(keys))
    return tr("With the Git settings of this repository its state can't be read safely.")

  const output = await read(
    'status',
    '--porcelain=v2',
    '--untracked-files=all',
    '--ignore-submodules=all',
    '--no-ahead-behind'
  )
  if (!output) return tr('No changed files in the working tree. (without submodules)')
  let staged = 0,
    modified = 0,
    untracked = 0,
    conflicts = 0
  // Porcelain v2 quotes embedded newlines and puts both rename paths on one line.
  for (const line of output.split('\n')) {
    if (line.startsWith('? ')) untracked++
    else if (line.startsWith('u ')) conflicts++
    else if (/^[12] [A-Z.][A-Z.] /.test(line)) {
      if (line[2] !== '.') staged++
      if (line[3] !== '.') modified++
    } else throw Error('invalid_status')
  }
  return tr(
    'Git (without submodules) · staged {staged} · changed {modified} · untracked {untracked} · conflicts {conflicts}',
    { staged, modified, untracked, conflicts }
  )
}
export async function worktreeDestination(host: string, path: string) {
  if (host === 'local') return path
  const dest = linuxPath(path, host)
  return dest.startsWith('/') ? dest : run(linux(host, '/', ['/usr/bin/wslpath', '-u', dest]))
}
