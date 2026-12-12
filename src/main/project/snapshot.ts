import { randomUUID } from 'node:crypto'
import { diffLines } from 'diff'
import {
  PROJECT_LIMITS,
  lineText,
  type ProjectDocument,
  type ProjectFile,
  type ProjectLine,
  type ProjectMatches,
  type ProjectMode,
  type ProjectQuote,
  type ProjectSnapshot,
  type ProjectState
} from '../../shared/project'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import {
  type Folder,
  type Source,
  hashObject,
  ProjectError,
  scan,
  sensitiveText,
  stale,
  stillVisible,
  unavailable
} from './files'
import { repository } from './repository'

type Catalog = Awaited<ReturnType<typeof repository>>
interface FileRecord {
  file: ProjectFile
  baseline?: string
  index?: string
  source?: Source
}

// A .gitattributes filter or Git settings are never executed. Only annotate
// differences that can be proven from the raw blob ID and newline conversion.
function onlyLineEndings(source: Source, expected: string) {
  const text = source.text
  if (source.oid === expected || !text.includes('\n')) return false
  const alternate = text.includes('\r\n')
    ? text.replace(/\r\n/g, '\n')
    : text.replace(/\n/g, '\r\n')
  return hashObject(Buffer.from(alternate)) === expected
}

function lineEndingStyle(text: string) {
  if (!text.includes('\n')) return ''
  if (!text.includes('\r\n')) return 'LF'
  return /(?:^|[^\r])\n/.test(text) ? '혼합' : 'CRLF'
}

function rows(
  before: string,
  after: string,
  mode: ProjectMode
): Pick<ProjectDocument, 'lines' | 'added' | 'removed' | 'partial' | 'lineEndingNote'> {
  const changes =
    mode === 'source'
      ? [{ value: after, added: false, removed: false }]
      : diffLines(before, after, { timeout: 100, maxEditLength: 3000, stripTrailingCr: true })
  if (!changes)
    throw new ProjectError('변경이 많아 비교를 중단했습니다. 코드 탭에서 내용을 확인해 주세요.')
  let previous = 0
  let current = 0
  let added = 0
  let removed = 0
  let partial = false
  const lines: ProjectLine[] = []
  for (const change of changes) {
    if (!change.value) continue
    const values = change.value.split('\n')
    if (values.at(-1) === '') values.pop()
    for (const raw of values) {
      if (!change.added) previous++
      else added++
      if (!change.removed) current++
      else removed++
      if (lines.length >= PROJECT_LIMITS.previewLines) {
        partial = true
        continue
      }
      lines.push({
        kind: change.added ? 'add' : change.removed ? 'remove' : 'same',
        previous: change.added || mode === 'source' ? undefined : previous,
        current: change.removed ? undefined : current,
        value: raw.replace(/\r$/, '')
      })
    }
  }
  const result = { lines, partial, added, removed }
  if (mode === 'source' || before === after) return result
  const previousStyle = lineEndingStyle(before)
  const currentStyle = lineEndingStyle(after)
  const only = added === 0 && removed === 0
  if (!previousStyle || !currentStyle || (!only && previousStyle === currentStyle)) return result
  const note = only ? '줄바꿈만 다름' : '줄바꿈 변경'
  const direction =
    previousStyle === currentStyle ? '' : ' · ' + previousStyle + ' → ' + currentStyle
  return { ...result, lineEndingNote: note + direction }
}

function stateOf(
  head: string | undefined,
  index: string | undefined,
  work: string | undefined,
  git: boolean,
  conflict: boolean
): ProjectState {
  if (conflict) return 'conflict'
  if (head === work && head === index) return 'same'
  if (!work && !index) return 'deleted'
  if (!head) return git && !index ? 'untracked' : 'new'
  if (!work) return 'deleted'
  return 'modified'
}

export class Snapshot {
  readonly revision = randomUUID()
  private records = new Map<string, FileRecord>()
  private document?: ProjectDocument
  private initial: Map<string, Source>
  private partial = false

  private constructor(
    readonly folder: Folder,
    private repo: Catalog,
    private work: Awaited<ReturnType<typeof scan>>,
    previous?: Snapshot
  ) {
    this.initial =
      repo.kind === 'git'
        ? new Map()
        : previous && previous.repo.kind !== 'git'
          ? previous.initial
          : work.files
  }

  static async load(folder: Folder, previous?: Snapshot): Promise<Snapshot> {
    const repo = await repository(folder)
    const work = await scan(folder)
    const snap = new Snapshot(folder, repo, work, previous)
    await snap.collect()
    if (repo.kind === 'git' && !(await repo.current())) stale()
    return snap
  }

  private async collect() {
    const repo = this.repo
    const git = repo.kind === 'git'
    const paths = new Set(this.work.files.keys())
    const original = git ? repo.head : this.initial
    let checked = 0
    // Only classify a deletion when an ordinary, allowed path really is absent.
    for (const path of new Set([...original.keys(), ...(git ? repo.index.entries.keys() : [])])) {
      if (paths.has(path) || this.work.ignored(path)) continue
      if (++checked > 360 || paths.size >= PROJECT_LIMITS.files) {
        this.partial = true
        break
      }
      try {
        if (!(await this.folder.exists(path, 'file'))) paths.add(path)
      } catch {
        this.partial = true
      }
    }
    for (const path of [...paths].sort((a, b) => a.localeCompare(b, 'ko'))) {
      if (git && repo.index.excluded.has(path)) continue
      const source = this.work.files.get(path)
      const baseline = git ? repo.head.get(path) : this.initial.get(path)?.oid
      const index = git ? repo.index.entries.get(path) : baseline
      const conflict = git && repo.index.conflicts.has(path)
      const id = randomUUID()
      const file: ProjectFile = {
        id,
        path,
        state: stateOf(baseline, index, source?.oid, git, conflict),
        staged: git && !conflict && index !== baseline,
        unstaged: source?.oid !== index
      }
      if (!conflict && source && index && onlyLineEndings(source, index)) {
        file.workingLineEndingsOnly = true
      }
      this.records.set(id, { file, baseline, index, source })
    }
    this.folder.signal.throwIfAborted()
  }

  describe(): ProjectSnapshot {
    return {
      revision: this.revision,
      name: this.folder.name,
      kind: this.repo.kind,
      ...(this.repo.kind === 'git'
        ? { branch: this.repo.branch, commit: this.repo.commit?.slice(0, 8) }
        : {}),
      files: Array.from(this.records.values(), ({ file }) => file),
      partial: this.partial || this.work.partial,
      scanned: Date.now()
    }
  }

  private async current(entry: FileRecord) {
    this.folder.signal.throwIfAborted()
    await stillVisible(this.folder, entry.file.path)
    if (this.repo.kind === 'git' && !(await this.repo.current())) stale()
    if (entry.source) {
      const bytes = await this.folder.read(entry.file.path, PROJECT_LIMITS.fileBytes)
      if (hashObject(bytes) !== entry.source.oid) stale()
    } else if (await this.folder.exists(entry.file.path, 'file')) stale()
  }

  private async historic(entry: FileRecord, oid?: string) {
    if (!oid) return ''
    if (this.repo.kind === 'git') return this.repo.content(oid)
    return this.initial.get(entry.file.path)?.text ?? ''
  }

  async read(id: string, mode: ProjectMode): Promise<ProjectDocument> {
    this.document = undefined
    const entry = this.records.get(id)
    if (!entry) stale()
    await this.current(entry)
    if ((mode === 'staged' && !entry.file.staged) || (mode === 'working' && !entry.file.unstaged))
      stale()
    if (mode !== 'source' && entry.file.state === 'conflict') {
      throw new ProjectError('충돌을 해결한 다음 다시 비교해 주세요.')
    }
    const previous =
      mode === 'source'
        ? ''
        : await this.historic(entry, mode === 'staged' ? entry.baseline : entry.index)
    const current =
      mode === 'staged'
        ? await this.historic(entry, entry.index)
        : mode === 'source' && !entry.source
          ? await this.historic(entry, entry.index ?? entry.baseline)
          : (entry.source?.text ?? '')
    this.folder.signal.throwIfAborted()
    const document = {
      id: randomUUID(),
      revision: this.revision,
      file: entry.file,
      mode,
      ...rows(previous, current, mode)
    }
    this.document = document
    return document
  }

  search(query: string): ProjectMatches {
    const result: ProjectMatches = { hits: [], partial: false }
    const needle = query.trim().toLowerCase()
    if (!needle || needle.length > 150 || /[\n\r]/.test(needle)) return result
    for (const { file, source } of this.records.values()) {
      if (!source) continue
      const rows = source.text.split('\n')
      for (const [index, line] of rows.entries()) {
        const offset = line.toLowerCase().indexOf(needle)
        if (offset === -1) continue
        if (result.hits.length >= PROJECT_LIMITS.hits || index >= PROJECT_LIMITS.previewLines) {
          result.partial = true
          if (result.hits.length >= PROJECT_LIMITS.hits) return result
          break
        }
        const from = Math.max(0, offset - 40)
        result.hits.push({
          file: file.id,
          path: file.path,
          match: {
            line: index + 1,
            column: offset + 1,
            matchLength: needle.length,
            displayColumn: offset - from + 1,
            lineContent: sliceAtCodeUnitLimit(line.slice(from), 230)
          }
        })
      }
    }
    return result
  }

  async quote(document: string, first: number, last: number): Promise<ProjectQuote> {
    const viewed = this.document
    if (
      !viewed ||
      viewed.id !== document ||
      first < 0 ||
      last < first ||
      last >= viewed.lines.length
    )
      stale()
    const entry = this.records.get(viewed.file.id)
    if (!entry) stale()
    await this.current(entry)
    const selected = viewed.lines.slice(first, last + 1)
    const body = selected.map((line) => lineText(line, viewed.mode)).join('\n')
    if (!body.trim() || sensitiveText(body)) unavailable()
    if (selected.length > PROJECT_LIMITS.shareLines || body.length > PROJECT_LIMITS.shareChars) {
      throw new ProjectError('한 번에 240줄, 12,000자까지 선택할 수 있습니다.')
    }
    function numbers(values: (number | undefined)[]) {
      const range = values.filter((n): n is number => n !== undefined)
      return range.length
        ? String(range[0]) + (range.length > 1 ? '–' + range.at(-1) : '') + '행'
        : ''
    }
    const before = numbers(selected.map((line) => line.previous))
    const after = numbers(selected.map((line) => line.current))
    const range =
      viewed.mode === 'source'
        ? after
        : [before && '변경 전 ' + before, after && '변경 후 ' + after].filter(Boolean).join(' · ')
    const kind =
      viewed.mode === 'staged' ? '스테이징 변경' : viewed.mode === 'working' ? '작업 변경' : '코드'
    const file = entry.file.path
    const fence = '~'.repeat(Math.max(3, ...(body.match(/~+/g) ?? []).map((m) => m.length + 1)))
    return {
      title: sliceAtCodeUnitLimit((file.split('/').at(-1) ?? '코드') + ' ' + range, 74),
      text: [
        kind + ' 발췌 · ' + file,
        ...(viewed.lineEndingNote ? [viewed.lineEndingNote] : []),
        '선택한 줄 ' + range,
        '',
        fence,
        body,
        fence
      ].join('\n')
    }
  }
}
