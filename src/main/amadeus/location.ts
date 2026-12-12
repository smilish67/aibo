import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { win32 as path } from 'node:path'
import { safePart } from '../assets/bundle'

export type AmadeusLocation = {
  distribution: string
  workspace: string
  linuxPath: string
  fingerprint: string
  moduleHashes?: Record<string, string>
  interpreterHash?: string
}
type Installation = Omit<AmadeusLocation, 'fingerprint'>
const run = promisify(execFile)
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const invalid = '설치한 아마데우스의 WSL 작업 폴더를 확인해 주세요.'
const modules = [
  'voice.py',
  'voice_asr.py',
  'voice_speaker.py',
  'secretary/__init__.py',
  'secretary/tools.py',
  '.venv/pyvenv.cfg'
]

// Only the desktop installer's local record may identify a WSL home. Never accept renderer paths.
export function parseLocation(raw: unknown): Installation {
  if (!raw || typeof raw !== 'object') throw new Error(invalid)
  const { workspace, distribution } = raw as Record<string, unknown>
  if (
    typeof workspace !== 'string' ||
    typeof distribution !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(distribution) ||
    workspace.length > 2048 ||
    !/^\\\\(?:wsl\.localhost|wsl\$)\\/i.test(workspace) ||
    workspace.includes('/')
  )
    throw new Error(invalid)
  const [, , server, distro, ...components] = workspace.split('\\')
  if (
    distro !== distribution ||
    !server ||
    components.length < 2 ||
    components.some(
      (c) =>
        !c ||
        c === '.' ||
        c === '..' ||
        c !== c.trim() ||
        /[<>:"?*|%\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(c)
    )
  )
    throw new Error(invalid)
  return { distribution, workspace, linuxPath: '/' + components.join('/') }
}

export async function readInstallation(): Promise<Installation | null> {
  if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) return null
  const target = path.join(process.env.LOCALAPPDATA, 'Amadeus', 'install.json')
  if (!/^[a-z]:\\/i.test(target)) return null
  try {
    const stat = await lstat(target)
    if (!stat.isFile() || stat.size > 16384) return null
    return parseLocation(JSON.parse((await readFile(target, 'utf8')).replace(/^\uFEFF/, '')))
  } catch {
    return null
  }
}

export async function readRelative(source: Installation, name: string, limit: number) {
  const parts = safePart(name).split('/')
  let filename = source.workspace
  for (const segment of parts) {
    filename = path.join(filename, segment)
    if ((await lstat(filename)).isSymbolicLink()) throw new Error(invalid)
  }
  const file = await lstat(filename)
  if (
    !file.isFile() ||
    file.size > limit ||
    file.size === 0 ||
    (await realpath(filename)) !== filename
  )
    throw new Error(invalid)
  const contents = await readFile(filename)
  const end = await lstat(filename)
  if (contents.byteLength !== file.size || file.ino !== end.ino || file.mtimeMs !== end.mtimeMs)
    throw new Error(invalid)
  return contents
}

async function interpreter(source: Installation) {
  const system = process.env.SystemRoot
  if (!system || !/^[a-z]:\\/i.test(system)) throw Error(invalid)
  const command = path.join(system, 'System32', 'wsl.exe')
  const target = source.linuxPath + '/.venv/bin/python'
  const call = async (program: string) => {
    const { stdout } = await run(
      command,
      ['--distribution', source.distribution, '--exec', program, '--', target],
      {
        windowsHide: true,
        timeout: 8000,
        maxBuffer: 8192,
        shell: false,
        encoding: 'utf8',
        env: { SystemRoot: system, PATH: path.join(system, 'System32') }
      }
    )
    return stdout.trim()
  }
  // The venv interpreter is commonly a Linux symlink that Windows cannot follow.
  const real = await call('/usr/bin/realpath')
  if (
    !/^\/usr\/(?:local\/)?bin\/python3(?:\.\d+)?$/.test(real) &&
    !/^\/home\/[^/]+\/\.local\/share\/uv\/python\/[^/]+\/bin\/python3(?:\.\d+)?$/.test(real) &&
    real !== target
  )
    throw Error(invalid)
  const sha = (await call('/usr/bin/sha256sum')).slice(0, 64)
  if (!/^[\da-f]{64}$/.test(sha)) throw Error(invalid)
  return [real, sha]
}

export async function locateAmadeus(): Promise<AmadeusLocation | null> {
  const config = await readInstallation()
  if (!config) return null
  try {
    const hashes = await Promise.all(
      modules.map(async (file) => [file, digest(await readRelative(config, file, 2 * 1024 * 1024))])
    )
    const executable = await interpreter(config)
    const fingerprint = digest(JSON.stringify([config, hashes, executable]))
    return {
      ...config,
      fingerprint,
      moduleHashes: Object.fromEntries(hashes),
      interpreterHash: executable[1]
    }
  } catch {
    return null
  }
}
