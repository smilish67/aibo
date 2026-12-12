import { constants } from 'node:fs'
import { access, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { AcpProfile } from '../../shared/providers'
import { ProviderFault, record } from './reply'

/** Never pass renderer text to a shell, PATHEXT, a package installer, or a terminal. */
const profiles: Record<AcpProfile, { args: string[]; npm?: string }> = {
  agy: { args: ['acp'] },
  gemini: { args: ['--acp', '--approval-mode', 'default'], npm: '@google/gemini-cli' },
  opencode: { args: ['acp'], npm: 'opencode-ai' },
  'claude-agent-acp': { args: [], npm: '@zed-industries/claude-agent-acp' },
  'codex-acp': { args: [], npm: '@zed-industries/codex-acp' }
}

const windows = process.platform === 'win32'
const invalid = '해당 CLI의 실행 파일을 선택해 주세요. 셸 명령과 임의 스크립트는 사용할 수 없어요.'

export interface CliTarget {
  path: string
  binary: string
  script?: string
}

function localPath(file: string): boolean {
  return (
    isAbsolute(file) && !/[\x00-\x1f]/.test(file) && (!windows || /^[a-z]:[\\/][^:]*$/i.test(file))
  )
}

function searchDirectories(cli: AcpProfile): string[] {
  const home = homedir()
  const dirs = (process.env.PATH ?? '').split(delimiter).map((dir) => dir.replace(/^"|"$/g, ''))
  if (windows) {
    if (process.env.LOCALAPPDATA) dirs.push(join(process.env.LOCALAPPDATA, cli, 'bin'))
    if (process.env.APPDATA) dirs.push(join(process.env.APPDATA, 'npm'))
    dirs.push(join(home, 'AppData', 'Local', cli, 'bin'))
  } else {
    dirs.push('/usr/local/bin', '/opt/homebrew/bin')
  }
  dirs.push(join(home, '.local', 'bin'))
  return [...new Set(dirs.filter(localPath).filter((dir) => resolve(dir) !== process.cwd()))].slice(
    0,
    128
  )
}

async function executable(file: string): Promise<string> {
  const real = await realpath(file)
  if (!localPath(real) || !(await stat(real)).isFile() || (windows && !/\.exe$/i.test(real))) {
    throw new ProviderFault(invalid)
  }
  await access(real, constants.X_OK)
  return real
}

/** Windows npm wrappers are batch files. Read the known package's bin instead of executing a wrapper. */
async function npmTarget(cli: AcpProfile, path: string): Promise<CliTarget> {
  const name = profiles[cli].npm
  if (!name || !(await stat(path)).isFile()) throw new ProviderFault(invalid)
  const dir = await realpath(join(dirname(path), 'node_modules', name))
  const manifest = join(dir, 'package.json')
  if (!localPath(dir) || (await stat(manifest)).size > 128 * 1024) throw new ProviderFault(invalid)
  const metadata = record(JSON.parse(await readFile(manifest, 'utf8')))
  const bin = typeof metadata.bin === 'string' ? metadata.bin : record(metadata.bin)[cli]
  if (metadata.name !== name || typeof bin !== 'string') throw new ProviderFault(invalid)
  const script = await realpath(resolve(dir, bin))
  const inside = relative(dir, script)
  if (
    isAbsolute(inside) ||
    inside.startsWith('..' + sep) ||
    !localPath(script) ||
    !/\.[cm]?js$/i.test(script) ||
    !(await stat(script)).isFile()
  ) {
    throw new ProviderFault(invalid)
  }
  for (const folder of searchDirectories(cli)) {
    try {
      const binary = await executable(join(folder, 'node.exe'))
      if (basename(binary).toLowerCase() === 'node.exe') return { path, binary, script }
    } catch {
      /* try the next Node directory */
    }
  }
  throw new ProviderFault('npm으로 설치한 CLI를 실행할 node.exe를 찾지 못했어요.')
}

export async function resolveTarget(cli: AcpProfile, path: string): Promise<CliTarget> {
  try {
    if (!localPath(path)) throw new ProviderFault(invalid)
    const name = basename(path).toLowerCase()
    if (windows && name === cli + '.cmd') return await npmTarget(cli, path)
    if (name !== cli + (windows ? '.exe' : '')) throw new ProviderFault(invalid)
    return { path, binary: await executable(path) }
  } catch (error) {
    if (error instanceof ProviderFault) throw error
    throw new ProviderFault(
      'CLI 실행 파일에 접근할 수 없어요. 설치 위치와 실행 권한을 확인해 주세요.'
    )
  }
}

export async function chooseCli(
  cli: AcpProfile,
  source: 'find' | 'browse'
): Promise<CliTarget | null> {
  if (source === 'browse') {
    const { dialog } = await import('electron')
    const choice = await dialog.showOpenDialog({
      title: cli + ' 실행 파일 선택',
      properties: ['openFile', 'dontAddToRecent'],
      ...(windows && {
        filters: [{ name: cli, extensions: profiles[cli].npm ? ['exe', 'cmd'] : ['exe'] }]
      })
    })
    if (choice.canceled || !choice.filePaths[0]) return null
    return resolveTarget(cli, choice.filePaths[0])
  }
  for (const dir of searchDirectories(cli)) {
    for (const suffix of windows ? ['.exe', '.cmd'] : ['']) {
      try {
        return await resolveTarget(cli, join(dir, cli + suffix))
      } catch {
        /* next candidate */
      }
    }
  }
  throw new ProviderFault(
    '설치된 ' + cli + ' 실행 파일을 찾지 못했어요. 파일을 직접 선택해 주세요.'
  )
}

export async function launchSpec(cli: AcpProfile, target: CliTarget) {
  const current = await resolveTarget(cli, target.path)
  if (current.binary !== target.binary || current.script !== target.script) {
    throw new ProviderFault(
      '실행 파일의 실제 위치가 바뀌었어요. 경로를 다시 확인하고 저장해 주세요.'
    )
  }
  return {
    command: current.binary,
    args: [...(current.script ? [current.script] : []), ...profiles[cli].args]
  }
}

/** Inherit the OS account, not API keys, injection flags, proxy tokens, or the app's own env. */
export function cliEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const key of [
    'HOME',
    'USER',
    'USERNAME',
    'USERPROFILE',
    'LOGNAME',
    'HOMEDRIVE',
    'HOMEPATH',
    'LOCALAPPDATA',
    'APPDATA',
    'ProgramData',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'SystemRoot',
    'WINDIR',
    'TEMP',
    'TMP',
    'TMPDIR',
    'LANG',
    'LC_ALL',
    'LC_CTYPE',
    'TZ',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
    'XDG_CACHE_HOME',
    'XDG_RUNTIME_DIR',
    'DBUS_SESSION_BUS_ADDRESS'
  ]) {
    if (source[key]) env[key] = source[key]
  }
  env.PATH = (source.PATH ?? '')
    .split(delimiter)
    .map((dir) => dir.replace(/^"|"$/g, ''))
    .filter(localPath)
    .join(delimiter)
  env.NO_BROWSER = 'true'
  env.AGY_CLI_DISABLE_AUTO_UPDATE = 'true'
  env.NO_COLOR = '1'
  return env
}
