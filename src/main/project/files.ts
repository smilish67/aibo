import { createHash } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, parse, resolve, sep } from 'node:path'
import ignore, { type Ignore } from 'ignore'
import { readNodeFileHandleWithinLimit } from '../../shared/file-content/node-bounded-file-reader'
import { isBinaryBuffer } from '../../shared/file-preview/binary-buffer'
import { PROJECT_LIMITS } from '../../shared/project'

export class ProjectError extends Error {}

export function stale(): never {
  throw new ProjectError('프로젝트가 변경되었습니다. 새로고침하고 다시 선택해 주세요.')
}

export function unavailable(): never {
  throw new ProjectError('이 항목은 안전하게 읽을 수 없습니다.')
}

const reservedName = /^(?:aux|con|prn|nul|com\d|lpt\d)(?:\.|$)/i
const sensitiveName =
  /(?:^|[-_. ])(?:env(?:ironment)?|private|privatekey|apikey|api[-_]?keys?|credentials?|secrets?|passwords?|passwd|passphrase|tokens?|cookies?|sessions?|keychains?|oauth|service[-_]?account|client[-_]?secret|auth[-_]?data|id[-_]?(?:rsa|dsa|ed25519|ecdsa)|keyfile|wallet|keystore|google-services|firebase-adminsdk|database|connection[-_]?strings?|access[-_]?keys?|backup|personal)(?:$|[-_. ])/iu
const ignoredDirectory =
  /^(?:node_modules|dist|out|build|coverage|vendor|target|bin|obj|cache|artifacts|release|temp|tmp|tmpdir|logs?|generated|__pycache__|venv|virtualenv|bower_components|pods|keys?|certs?|certificates|private|system volume information|windows|appdata|library|programdata|users|root)$/i
const extensions =
  /\.(?:tsx?|jsx?|[cm][jt]s|vue|svelte|astro|css|scss|less|sass|html?|mdx?|txt|rst|adoc|pyi?|rb|go|rs|c|cc|cpp|cxx|h|hh|hpp|hxx|java|kt|kts|swift|scala|cs|fs|php|lua|r|dart|sql|graphql|proto|jsonc?|ya?ml|toml|xml|gradle|sh|ps1|bat|cmd|exs?|erl|clj|hs|zig|sol|jl|m|mm|vb|tex|diff|patch)$/i
const sourceNames =
  /^(?:README|LICENSE|NOTICE|Makefile|Dockerfile|CHANGELOG|CONTRIBUTING|AUTHORS|CMakeLists\.txt)$/i
const forbiddenChars =
  /[\x00-\x1f\x7f-\x9f\\/:*?"<>|\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufffd]/u
const secrets =
  /-----BEGIN [\w ]*(?:PRIVATE KEY|CERTIFICATE)|\b(?:sk-[\w-]{12,}|gh[pousr]_[\w-]{12,}|github_pat_[\w-]{10,}|AKIA[A-Z\d]{12,}|ASIA[A-Z\d]{12,}|AIza[\w-]{20,}|xox[baprs]-[\w-]{10,}|eyJ[\w-]{10,}\.[\w-]+\.[\w-]+)|(?:https?|ftp|mongodb(?:\+srv)?|redis|mysql|postgres(?:ql)?):\/\/[^/\s]{1,160}:[^/\s]{1,160}@|(?:[?&](?:signature|key|token|password|secret|auth|access_token|code|api_key)=)[^&\s]+|(?:bearer|basic)\s+[a-z\d+/_.=-]{8,}|(?:authorization|private[_-]?key|client[_-]?secret|api[_-]?key|access[_-]?key|secret|token|passw(?:or)?d|passphrase|pwd|쿠키|암호|비밀번호|인증키|개인키|토큰)["']?\s*[:=]\s*(?:['"\x60][^'"\x60\r\n]+|[^\s{[(,;]+)/iu
const hiddenText =
  /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069]/
const metadata =
  /^\.git\/(?:HEAD|index|packed-refs|refs\/heads\/[a-zA-Z\d_\-./]+|objects\/(?:[a-f\d]{2}\/[a-f\d]{38}|pack\/pack-[a-f\d]{40}\.(?:pack|idx)))$/

export function safeSegment(name: string): boolean {
  const normalized = name.normalize('NFKC')
  return (
    !!name &&
    name.length <= 160 &&
    !normalized.startsWith('.') &&
    !forbiddenChars.test(normalized) &&
    !/[. ]$/.test(normalized) &&
    !reservedName.test(normalized) &&
    !sensitiveName.test(normalized) &&
    !/@|[a-f\d]{32,}/i.test(normalized)
  )
}

export function safeDirectory(name: string): boolean {
  return safeSegment(name) && !ignoredDirectory.test(name)
}

export function allowedSource(name: string): boolean {
  return (
    safeSegment(name) &&
    (extensions.test(name) || sourceNames.test(name)) &&
    !/(?:^|[.-])(?:min|lock|bundle|generated)\.|(?:package-lock|pnpm-lock|yarn\.lock|composer\.lock|settings|config)\.(?:json|toml|ya?ml)$|\.d\.ts\.map$/i.test(
      name
    )
  )
}

export function safeSourcePath(path: string): boolean {
  const parts = path.split('/')
  return (
    path.length <= 460 &&
    parts.length <= 18 &&
    allowedSource(parts.pop()!) &&
    parts.every(safeDirectory)
  )
}

export function sensitiveText(text: string): boolean {
  return hiddenText.test(text) || secrets.test(text.normalize('NFKC'))
}

export function decodeText(bytes: Buffer): string {
  if (bytes.length > PROJECT_LIMITS.fileBytes || isBinaryBuffer(bytes)) unavailable()
  // Keep a UTF-8 BOM in the decoded string. Re-encoding must preserve every
  // byte except line endings when testing an index hash for a CRLF checkout.
  const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  if (sensitiveText(content)) unavailable()
  return content
}

function sameEntry(left: Stats, right: Stats) {
  return left.dev === right.dev && left.ino === right.ino
}

function sameFile(left: Stats, right: Stats) {
  return (
    sameEntry(left, right) &&
    left.size === right.size &&
    left.mtimeMs === right.mtimeMs &&
    left.ctimeMs === right.ctimeMs &&
    right.nlink === 1 &&
    right.isFile()
  )
}

function validFilePath(path: string): boolean {
  return (
    safeSourcePath(path) ||
    ((metadata.test(path) || path.endsWith('/.gitignore') || path === '.gitignore') &&
      !path
        .split('/')
        .some(
          (segment) =>
            !segment || segment === '.' || segment === '..' || forbiddenChars.test(segment)
        ))
  )
}

function equivalent(one: string, two: string) {
  return process.platform === 'win32' ? one.toLowerCase() === two.toLowerCase() : one === two
}

/** A directory capability. The native picker is the only production caller of open().
 * Reject links at every level. Revalidate the actual file handle and path before returning bytes. */
export class Folder {
  private constructor(
    private root: string,
    private identity: Stats,
    readonly signal: AbortSignal
  ) {}

  static async open(path: string, signal: AbortSignal): Promise<Folder> {
    signal.throwIfAborted()
    if (!isAbsolute(path) || /^[\\/]{2}/.test(path) || path.includes('\0')) unavailable()
    const root = resolve(path)
    const volume = parse(root).root
    if (root === volume || equivalent(root, homedir()) || !safeDirectory(basename(root))) {
      throw new ProjectError(
        '개별 프로젝트 폴더를 선택해 주세요. 홈과 시스템 폴더는 열 수 없습니다.'
      )
    }
    let current = volume
    for (const name of root.slice(volume.length).split(sep)) {
      if (/^\.(?:git|gnupg|ssh|aws|azure|kube|docker|config|env)$/i.test(name)) unavailable()
      current = join(current, name)
      const stat = await lstat(current)
      if (!stat.isDirectory() || stat.isSymbolicLink()) unavailable()
    }
    if (!equivalent(root, await realpath(root))) unavailable()
    return new Folder(root, await lstat(root), signal)
  }

  get name() {
    return basename(this.root)
  }

  private async check(path: string, file: boolean): Promise<Stats> {
    this.signal.throwIfAborted()
    const root = await lstat(this.root)
    if (!sameEntry(this.identity, root) || !root.isDirectory() || root.isSymbolicLink()) stale()
    let current = this.root
    let stat = root
    const segments = path ? path.split('/') : []
    for (const [index, name] of segments.entries()) {
      if (!name || name === '.' || name === '..' || forbiddenChars.test(name)) unavailable()
      current = join(current, name)
      stat = await lstat(current)
      if (stat.isSymbolicLink() || stat.dev !== this.identity.dev) unavailable()
      if (file && index === segments.length - 1) {
        if (!stat.isFile() || stat.nlink !== 1) unavailable()
      } else if (!stat.isDirectory()) unavailable()
    }
    if (!equivalent(current, await realpath(current))) stale()
    return stat
  }

  async exists(path: string, kind: 'directory' | 'file'): Promise<boolean> {
    try {
      await this.check(path, kind === 'file')
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  }

  async list(path: string, limit: number) {
    if (path !== '' && path !== '.git/objects/pack' && !path.split('/').every(safeDirectory))
      unavailable()
    const before = await this.check(path, false)
    const dir = await opendir(join(this.root, path))
    const names: string[] = []
    const directories = new Set<string>()
    let partial = false
    for await (const entry of dir) {
      this.signal.throwIfAborted()
      if (names.length >= limit) {
        partial = true
        break
      }
      names.push(entry.name)
      if (entry.isDirectory()) directories.add(entry.name)
    }
    if (!sameEntry(before, await this.check(path, false))) stale()
    return { names: names.sort(), directories, partial }
  }

  async read(path: string, max: number): Promise<Buffer> {
    if (!validFilePath(path)) unavailable()
    const before = await this.check(path, true)
    if (before.size > max) unavailable()
    const flags =
      constants.O_RDONLY |
      (constants.O_NOFOLLOW ?? 0) |
      (process.platform === 'win32' ? 0 : constants.O_NONBLOCK)
    const handle = await open(join(this.root, path), flags)
    try {
      const opened = await handle.stat()
      if (!sameFile(before, opened) || !sameFile(before, await this.check(path, true))) stale()
      const { buffer } = await readNodeFileHandleWithinLimit(handle, max, {
        regularFileOnly: true,
        signal: this.signal
      })
      if (!sameFile(opened, await handle.stat()) || !sameFile(opened, await this.check(path, true)))
        stale()
      return buffer
    } finally {
      await handle.close()
    }
  }
}

export interface Source {
  text: string
  oid: string
}

export function hashObject(bytes: Buffer, kind = 'blob') {
  return createHash('sha1')
    .update(kind + ' ' + bytes.length + '\0')
    .update(bytes)
    .digest('hex')
}

type Rule = { prefix: string; matcher: Ignore }

async function readRules(folder: Folder, prefix: string): Promise<Rule | undefined> {
  const path = prefix + '.gitignore'
  if (!(await folder.exists(path, 'file'))) return
  const file = await folder.read(path, 32_768)
  const entries = new TextDecoder('utf-8', { fatal: true }).decode(file).split(/\r?\n/)
  if (
    entries.length > 512 ||
    entries.some((line) => line.length > 260 || (line.match(/\*/g)?.length ?? 0) > 12)
  )
    unavailable()
  return { prefix, matcher: ignore().add(entries) }
}

/** Recheck exclusions in case a file becomes private while the review dialog is open. */
export async function stillVisible(folder: Folder, path: string) {
  const names = path.split('/')
  let prefix = ''
  for (const name of names) {
    if (prefix && (await folder.exists(prefix + '.git', 'directory'))) stale()
    const rule = await readRules(folder, prefix)
    if (rule?.matcher.ignores(path.slice(prefix.length))) stale()
    prefix += name + '/'
  }
}

/** Snapshot text is local, bounded and dropped on release. Never manufacture
 * "deleted" records for a skipped file, a link, a nested checkout or a secret. */
export async function scan(folder: Folder) {
  const files = new Map<string, Source>()
  const rules: Rule[] = []
  const skipped = new Set<string>()
  const ignored = (path: string) =>
    rules.some(
      ({ prefix, matcher }) => path.startsWith(prefix) && matcher.ignores(path.slice(prefix.length))
    ) || [...skipped].some((key) => path === key || path.startsWith(key + '/'))
  let partial = false
  let count = 0
  let bytes = 0
  const waiting = ['']
  while (
    waiting.length &&
    files.size < PROJECT_LIMITS.files &&
    count < 6400 &&
    bytes < PROJECT_LIMITS.totalBytes
  ) {
    folder.signal.throwIfAborted()
    const dir = waiting.shift()!
    const prefix = dir ? dir + '/' : ''
    try {
      const children = await folder.list(dir, 6400 - count)
      count += children.names.length
      if (children.partial) partial = true
      if (
        dir &&
        (children.names.includes('.git') ||
          (children.partial && (await folder.exists(prefix + '.git', 'directory'))))
      ) {
        skipped.add(dir)
        continue
      }
      if (children.partial || children.names.includes('.gitignore')) {
        const rule = await readRules(folder, prefix)
        if (rule) rules.push(rule)
      }
      for (const name of children.names) {
        const path = prefix + name
        if (!safeSegment(name) || path.length > 460 || path.split('/').length > 18 || ignored(path))
          continue
        if (files.size >= PROJECT_LIMITS.files || bytes >= PROJECT_LIMITS.totalBytes) {
          partial = true
          break
        }
        try {
          if (children.directories.has(name) && safeDirectory(name) && !ignored(path + '/')) {
            if (waiting.length < 500) waiting.push(path)
            else partial = true
            continue
          }
          if (!safeSourcePath(path)) continue
          const data = await folder.read(path, PROJECT_LIMITS.fileBytes)
          if (bytes + data.length > PROJECT_LIMITS.totalBytes) {
            partial = true
            break
          }
          bytes += data.length
          const text = decodeText(data)
          files.set(path, { text, oid: hashObject(data) })
        } catch {
          skipped.add(path)
          partial = true
        }
      }
    } catch {
      if (!dir) throw new ProjectError('폴더와 제외 규칙을 확인할 수 없습니다.')
      skipped.add(dir)
      partial = true
    }
  }
  folder.signal.throwIfAborted()
  return { files, ignored, partial: partial || waiting.length > 0 }
}
