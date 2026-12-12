import { extname } from 'node:path'
import { validateNativeFileDropPaths } from '../../shared/file-import/native-file-drop'
import {
  ROOM_PICK_COUNT,
  ROOM_FILE_COUNT,
  ROOM_INBOX as HOME,
  type RoomFile,
  type RoomPreview
} from '../../shared/workroom'
import {
  character,
  fileName,
  fileId,
  groupName,
  INVALID,
  MAX_TEXT_BYTES,
  noteBytes,
  noteName,
  STALE,
  version
} from './model'
import { RoomStorage, type Stored } from './storage'
import { Organization, suggestGroups } from './organization'
import {
  chooseExport,
  chooseGroupFolder,
  choosePaths,
  importFile,
  writeExport,
  projectMembers,
  writeGroup
} from './transfer'
import { decodeText, loadPreviewSource, preview } from './preview'

type Args = Record<string, unknown>
function confirmDeletion(args: Args) {
  if (args.confirmed !== true) throw Error('삭제할 작업실 사본을 확인해 주세요.')
}

export class Workroom {
  private readonly store: RoomStorage
  private readonly organization = new Organization()
  constructor(root: string) {
    this.store = new RoomStorage(root)
  }

  async list(characterId: string): Promise<RoomFile[]> {
    return this.store.run(characterId, false, (session) => session.list())
  }

  /** Live copies only. Check metadata for every file and scan a bounded set of text copies.
   * Binary formats are decoded only on explicit preview or attachment. */
  async findText(characterId: string, term: string, bodies: boolean, signal?: AbortSignal) {
    return this.store.run(
      characterId,
      false,
      async (session) => {
        const hits: { file: RoomFile; excerpt: string }[] = []
        let bytes = 0,
          partial = false,
          count = 0
        for (const file of session.list()) {
          signal?.throwIfAborted()
          if ((file.name + ' ' + file.group).normalize().toLowerCase().includes(term)) {
            hits.push({ file, excerpt: file.group + ' · v' + file.revision })
          } else if (bodies && file.canEdit) {
            if (bytes + file.size > 12 * 1024 * 1024 || count >= 320) {
              partial = true
              continue
            }
            if (++count % 12 === 0) await new Promise<void>((done) => setImmediate(done))
            bytes += file.size
            try {
              const { text } = decodeText(
                session.bytes(session.get(file.id, file.revision), MAX_TEXT_BYTES),
                true
              )
              const normalized = text.normalize()
              const start = normalized.toLowerCase().indexOf(term)
              if (start >= 0)
                hits.push({ file, excerpt: normalized.slice(Math.max(0, start - 42), start + 132) })
            } catch {
              partial = true
            }
          }
        }
        return { hits: hits.slice(0, 100), partial }
      },
      signal
    )
  }

  async importPaths(characterId: string, paths: string[], group = HOME): Promise<RoomFile[]> {
    if (
      !Array.isArray(paths) ||
      !paths.length ||
      paths.some((path) => typeof path !== 'string' || !path) ||
      validateNativeFileDropPaths(paths, { maxPaths: ROOM_PICK_COUNT }).status !== 'accepted'
    )
      throw Error('파일을 1~100개씩 골라 주세요. 경로가 너무 긴 파일은 제외해 주세요.')
    const files = [...paths],
      destination = groupName(group)
    return this.store.run(characterId, true, async (session) => {
      const results: RoomFile[] = []
      for (const path of files)
        results.push(await importFile(session, this.store.root, path, destination))
      return results
    })
  }

  async saveText(
    characterId: string,
    name: string,
    text: string,
    group = '메모',
    requestId?: string
  ): Promise<RoomFile> {
    const safeName = noteName(name),
      destination = groupName(group),
      bytes = noteBytes(text)
    if (
      requestId !== undefined &&
      (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(requestId))
    )
      throw Error(INVALID)
    return this.store.run(characterId, true, (session) =>
      session.note(safeName, destination, bytes, requestId)
    )
  }

  /** Internal-only publication. IPC editing and attachment limits remain unchanged. */
  async saveArtifact(
    characterId: string,
    name: string,
    body: string,
    jobId: string,
    signal: AbortSignal
  ): Promise<RoomFile> {
    signal.throwIfAborted()
    const key = fileId(jobId),
      safeName = noteName(name),
      bytes = noteBytes(body, true)
    return this.store.run(
      characterId,
      true,
      (session) => session.artifact(key, safeName, bytes),
      signal
    )
  }

  private async show(owner: string, args: Args): Promise<RoomPreview> {
    const snapshot = await this.store.run(owner, false, (session) => {
      const active = session.get(args.id, args.revision)
      const selected = args.version === undefined ? active : session.previous(active, args.version)
      return loadPreviewSource(session, selected)
    })
    if (args.page !== undefined && snapshot.file.kind !== 'pdf') throw Error(INVALID)
    const result = await preview(
      snapshot,
      args.thumbnail === true,
      args.page === undefined ? undefined : version(args.page)
    )
    await this.store.run(owner, false, (session) => session.get(args.id, args.revision))
    if (result.file.revision !== args.revision) {
      result.file.canAttach = false
      result.file.canEdit = false
    }
    return result
  }

  async readText(characterId: string, id: string, revision: number): Promise<string> {
    const result = await this.show(characterId, { id, revision })
    if (!result.file.canAttach || !result.text.trim())
      throw Error(result.warnings[0] ?? '읽을 수 있는 본문이 없어요.')
    return result.text
  }

  private async organizeBatch(owner: string, args: Args): Promise<RoomFile[]> {
    const group = groupName(args.group)
    if (!Array.isArray(args.files) || !args.files.length || args.files.length > ROOM_PICK_COUNT)
      throw Error('한 번에 파일 1~100개를 정리할 수 있어요.')
    const items = args.files.map((item: unknown) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw Error(INVALID)
      const { id, revision } = item as Args
      return { id, revision }
    })
    if (new Set(items.map((item) => item.id)).size !== items.length) throw Error(INVALID)
    return this.store.run(owner, true, async (session) => {
      const current = items.map((item) => session.get(item.id, item.revision))
      const moved: RoomFile[] = []
      for (const source of current) {
        moved.push(
          source.file.group === group
            ? source.file
            : await session.record(source, source.object, source.file.name, group, 'organize')
        )
      }
      return moved
    })
  }

  private async change(
    owner: string,
    args: Args,
    op: string
  ): Promise<RoomFile | { removed: true }> {
    return this.store.run(owner, true, async (session) => {
      const old = session.get(
        args.id,
        args.revision,
        op === 'files:untrash' || op === 'files:purge'
      )
      const { file, object } = old
      switch (op) {
        case 'files:edit': {
          if (!file.canEdit) throw Error('편집할 수 있는 텍스트만 저장할 수 있어요.')
          const before = session.bytes(old, MAX_TEXT_BYTES)
          const current = decodeText(before)
          if (current.encoding !== 'UTF-8')
            throw Error('이 파일은 읽기 전용이에요. UTF-8 사본을 준비해 주세요.')
          if (typeof args.text !== 'string') throw Error(INVALID)
          const lineBreaks = current.text.includes('\r\n') && !/(^|[^\r])\n/.test(current.text)
          const draft = lineBreaks ? args.text.replace(/\r?\n/g, '\r\n') : args.text
          const bytes = noteBytes(draft)
          const content = before.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))
            ? Buffer.concat([before.subarray(0, 3), bytes])
            : bytes
          if (before.equals(content)) return file
          const next = await session.put(content.length, content)
          return session.record(old, next, file.name, file.group, 'edit')
        }
        case 'files:organize': {
          const name = args.name === undefined ? file.name : fileName(args.name)
          const group = args.group === undefined ? file.group : groupName(args.group)
          if (extname(name).toLowerCase() !== extname(file.name).toLowerCase())
            throw Error('원래 파일 확장자를 유지해 주세요.')
          if (name === file.name && group === file.group) return file
          return session.record(old, object, name, group, 'organize')
        }
        case 'files:restore': {
          const before = session.previous(old, args.version)
          if (before.file.revision >= file.revision) throw Error(STALE)
          for (const _block of session.chunks(before)) {
            /* verify every byte before promoting */
          }
          return session.record(old, before.object, before.file.name, before.file.group, 'restore')
        }
        case 'files:trash':
          confirmDeletion(args)
          return session.record(old, object, file.name, file.group, 'trash')
        case 'files:untrash':
          return session.record(old, object, file.name, file.group, 'untrash')
        case 'files:purge':
          confirmDeletion(args)
          session.purge(old)
          return { removed: true as const }
        default:
          throw Error(INVALID)
      }
    })
  }

  private async export(owner: string, args: Args) {
    const resolve = (session: import('./storage').RoomSession): Stored => {
      const current = session.get(args.id, args.revision)
      return args.version === undefined ? current : session.previous(current, args.version)
    }
    const { file } = await this.store.run(owner, false, resolve)
    const output = await chooseExport(file)
    if (!output) return { canceled: true }
    const name = await this.store.run(owner, false, (session) =>
      writeExport(session, this.store.root, resolve(session), output)
    )
    return { canceled: false, name }
  }

  private async exportGroup(owner: string, args: Args) {
    const group = groupName(args.group)
    if (
      args.confirmed !== true ||
      !Array.isArray(args.files) ||
      !args.files.length ||
      args.files.length > ROOM_FILE_COUNT
    )
      throw Error('프로젝트의 파일 목록을 먼저 확인해 주세요.')
    const refs = new Map<string, number>()
    for (const item of args.files) {
      if (!item || typeof item !== 'object' || refs.has(item.id)) throw Error(INVALID)
      refs.set(fileId(item.id), version(item.revision))
    }
    await this.store.run(owner, false, (session) => projectMembers(session, group, refs))
    const directory = await chooseGroupFolder(group)
    if (!directory) return { canceled: true }
    const result = await this.store.run(owner, false, (session) =>
      writeGroup(session, this.store.root, group, refs, directory)
    )
    return { canceled: false, ...result }
  }

  async invoke(op: string, args: unknown): Promise<unknown> {
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error(INVALID)
    const request = { ...(args as Args) }
    const owner = character(request.characterId)
    switch (op) {
      case 'files:list':
        return this.store.run(owner, false, (session) => session.list(request.trash === true))
      case 'files:pick': {
        const paths = await choosePaths()
        return paths.length ? this.importPaths(owner, paths, groupName(request.group ?? HOME)) : []
      }
      case 'files:create':
        if (typeof request.text !== 'string') throw Error(INVALID)
        return this.saveText(
          owner,
          noteName(request.name),
          request.text,
          groupName(request.group ?? '메모')
        )
      case 'files:preview':
        return this.show(owner, request)
      case 'files:history':
        return this.store.run(owner, false, (session) =>
          session.history(session.get(request.id, request.revision))
        )
      case 'files:organizeBatch':
        return this.organizeBatch(owner, request)
      case 'files:suggestGroups':
        return this.store.run(owner, false, (session) => suggestGroups(session, request.files))
      case 'files:previewGroups':
        return this.store.run(owner, false, (session) =>
          this.organization.preview(session, owner, request)
        )
      case 'files:applyGroups':
      case 'files:undoGroups':
        return this.store.run(owner, true, (session) =>
          this.organization.apply(session, owner, request, op === 'files:undoGroups')
        )
      case 'files:edit':
      case 'files:organize':
      case 'files:restore':
      case 'files:trash':
      case 'files:untrash':
      case 'files:purge':
        return this.change(owner, request, op)
      case 'files:export':
        return this.export(owner, request)
      case 'files:exportGroup':
        return this.exportGroup(owner, request)
      default:
        throw Error(INVALID)
    }
  }
}
