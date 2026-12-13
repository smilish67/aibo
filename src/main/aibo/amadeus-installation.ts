import { createHash } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import { win32 as path } from 'node:path'
import { runProcess, spawnProcess } from '@orca/process-host'
import { windowsSystem32Binary } from '@orca/process-host/windows-system-binary'
import { readNodeFileWithinLimit } from '../../shared/file-content/node-bounded-file-reader'
import { buildWslExecArgs } from '../../shared/shell/wsl/wsl-login-shell-command'
import { runAsWslUserAct } from '../wsl/discovery/wsl-user-act-scope'
import { amadeusGuest } from './amadeus-guest'

export const AMADEUS_PORT = 8765
export type AmadeusInstallation = { distribution: string; directory: string }
export type AmadeusProof = {
  digest: string
  page: string
  app: string
  floating: string
  mode?: 'shared' | 'owned'
}
export type AmadeusStatus =
  | { available: false; profileId?: undefined; fingerprint?: undefined }
  | { available: true; profileId: string; fingerprint: string }

export class AmadeusFailure extends Error {}

const sha = (input: string) => createHash('sha256').update(input).digest('hex')

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDigest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

export function parseAmadeusInstallation(value: unknown): AmadeusInstallation | undefined {
  if (!isRecord(value)) {
    return
  }
  const { distribution, workspace } = value
  if (
    typeof distribution !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(distribution) ||
    typeof workspace !== 'string' ||
    workspace.length > 2048 ||
    !/^\\\\(?:wsl\.localhost|wsl\$)\\/i.test(workspace)
  ) {
    return
  }
  const [, , , distro, ...parts] = workspace.split('\\')
  if (
    distro !== distribution ||
    parts.length < 2 ||
    parts.some(
      (part) =>
        !part ||
        part.endsWith('.') ||
        part.trim() !== part ||
        /[<>:"/\\|?*%\p{Cc}\p{Cf}]/u.test(part)
    )
  ) {
    return
  }
  return { distribution, directory: `/${parts.join('/')}` }
}

export async function readAmadeusInstallation(
  signal: AbortSignal
): Promise<AmadeusInstallation | undefined> {
  const base = process.env.LOCALAPPDATA
  if (process.platform !== 'win32' || !base || !/^[a-z]:\\/i.test(base)) {
    return
  }
  const file = path.join(base, 'Amadeus', 'install.json')
  try {
    if ((await realpath(file)).toLowerCase() !== file.toLowerCase()) {
      return
    }
    const original = await lstat(file)
    if (!original.isFile() || original.isSymbolicLink()) {
      return
    }
    const { buffer, stats } = await readNodeFileWithinLimit(file, 16384, {
      regularFileOnly: true,
      signal
    })
    if (
      original.ino !== stats.ino ||
      original.dev !== stats.dev ||
      original.mtimeMs !== stats.mtimeMs
    ) {
      return
    }
    return parseAmadeusInstallation(JSON.parse(buffer.toString('utf8').replace(/^\uFEFF/, '')))
  } catch {
    return undefined
  }
}

export function proofFromLine(line: string): AmadeusProof {
  if (line === 'busy') {
    throw new AmadeusFailure(
      '다른 프로그램이 주소나 작업실을 사용하고 있어요. 기존 연결을 유지했어요.'
    )
  }
  const parsed: unknown = JSON.parse(line)
  if (!isRecord(parsed)) {
    throw new Error('Missing installation proof')
  }
  const { digest, page, app, floating, mode } = parsed
  if (
    !isDigest(digest) ||
    !isDigest(page) ||
    !isDigest(app) ||
    !isDigest(floating) ||
    (mode !== undefined && mode !== 'owned' && mode !== 'shared')
  ) {
    throw new Error('Invalid installation proof')
  }
  return { digest, page, app, floating, ...(mode === undefined ? {} : { mode }) }
}

export function amadeusStatus(
  installation: AmadeusInstallation,
  proof: AmadeusProof
): Extract<AmadeusStatus, { available: true }> {
  const profileId = sha(JSON.stringify([installation.distribution, installation.directory]))
  return { available: true, profileId, fingerprint: sha(profileId + proof.digest) }
}

function command(installation: AmadeusInstallation, mode: 'inspect' | 'connect') {
  const program = windowsSystem32Binary('wsl.exe')
  if (!/^[a-z]:\\/i.test(program)) {
    throw new Error('WSL unavailable')
  }
  const system = path.dirname(path.dirname(program))
  // A direct, isolated interpreter keeps login scripts and project imports out of this check.
  return {
    program,
    args: buildWslExecArgs(installation.distribution, [
      '/usr/bin/python3',
      '-I',
      '-S',
      '-c',
      amadeusGuest,
      installation.directory,
      String(AMADEUS_PORT),
      mode
    ]),
    cwd: system,
    env: { SystemRoot: system, PATH: process.env.PATH, WSL_UTF8: '1' }
  }
}

export async function inspectAmadeus(signal: AbortSignal): Promise<AmadeusStatus> {
  const installation = await readAmadeusInstallation(signal)
  if (!installation || signal.aborted) {
    return { available: false }
  }
  return runAsWslUserAct(installation.distribution, async (): Promise<AmadeusStatus> => {
    const result = await runProcess({
      ...command(installation, 'inspect'),
      signal,
      timeoutMs: 16000,
      maxOutputBytes: 8192,
      killOnOutputLimit: true
    })
    if (result.code !== 0 || result.timedOut || result.outputTruncated) {
      return { available: false }
    }
    return amadeusStatus(installation, proofFromLine(result.stdout.trim()))
  }).catch(() => ({ available: false as const }))
}

export function startAmadeusGuest(installation: AmadeusInstallation) {
  return spawnProcess({ ...command(installation, 'connect'), stdio: 'pipe' })
}
