import { randomUUID } from 'node:crypto'
import type { WebContents } from 'electron'
import { z } from 'zod'
import { Folder, ProjectError, stale } from './files'
import { Snapshot } from './snapshot'

type PickFolder = (owner: WebContents) => Promise<string | undefined>
async function chooseFolder(owner: WebContents): Promise<string | undefined> {
  const { BrowserWindow, dialog } = await import('electron')
  const win = BrowserWindow.fromWebContents(owner)
  if (!win || win.isDestroyed()) stale()
  const result = await dialog.showOpenDialog(win, {
    title: '읽을 프로젝트 폴더 한 개를 선택해 주세요',
    buttonLabel: '읽기 전용으로 열기',
    properties: ['openDirectory', 'dontAddToRecent', 'noResolveAliases']
  })
  if (result.canceled || result.filePaths.length !== 1) return
  return result.filePaths[0]
}

interface Owner {
  id: string
  abort: AbortController
  snapshot?: Snapshot
  busy: boolean
  cleanup: () => void
}

const token = z.string().uuid()
const session = z.strictObject({ session: token })
const revision = session.extend({ revision: token })
const read = revision.extend({ file: token, mode: z.enum(['source', 'working', 'staged']) })
const search = revision.extend({ query: z.string().max(150) })
const quote = revision.extend({
  document: token,
  first: z.number().int().nonnegative(),
  last: z.number().int().nonnegative()
})

export class Project {
  private owners = new Map<WebContents, Owner>()
  constructor(private pick: PickFolder = chooseFolder) {}

  private start(owner: WebContents) {
    this.release(owner)
    const id = randomUUID()
    const done = () => this.release(owner)
    owner.once('destroyed', done)
    owner.once('render-process-gone', done)
    owner.once('did-navigate', done)
    this.owners.set(owner, {
      id,
      abort: new AbortController(),
      busy: false,
      cleanup: () => {
        owner.off('destroyed', done)
        owner.off('render-process-gone', done)
        owner.off('did-navigate', done)
      }
    })
    return { session: id }
  }

  release(owner: WebContents): void {
    const state = this.owners.get(owner)
    if (!state) return
    this.owners.delete(owner)
    state.cleanup()
    state.abort.abort()
    state.snapshot = undefined
  }

  close(): void {
    for (const owner of this.owners.keys()) this.release(owner)
  }

  async invoke(op: string, args: unknown, owner: WebContents): Promise<unknown> {
    try {
      if (owner.isDestroyed()) stale()
      if (op === 'project:start') {
        z.strictObject({ characterId: z.string().min(1).max(200) }).parse(args)
        return this.start(owner)
      }
      const active = this.owners.get(owner)
      if (!active || z.object({ session: token }).parse(args).session !== active.id) stale()
      if (op === 'project:close') {
        this.release(owner)
        return
      }
      if (active.busy) throw new ProjectError('진행 중인 작업을 마친 뒤에 시도해 주세요.')
      active.busy = true
      const signal = active.abort.signal
      try {
        if (op === 'project:choose') {
          session.parse(args)
          const path = await this.pick(owner)
          signal.throwIfAborted()
          if (!path) return null
          const folder = await Folder.open(path, signal)
          const next = await Snapshot.load(folder)
          signal.throwIfAborted()
          active.snapshot = next
          return next.describe()
        }
        const snapshot = active.snapshot
        if (!snapshot || z.object({ revision: token }).parse(args).revision !== snapshot.revision)
          stale()
        if (op === 'project:refresh') {
          revision.parse(args)
          const next = await Snapshot.load(snapshot.folder, snapshot)
          signal.throwIfAborted()
          active.snapshot = next
          return next.describe()
        }
        if (op === 'project:search') return snapshot.search(search.parse(args).query)
        if (op === 'project:read') {
          const { file, mode } = read.parse(args)
          return await snapshot.read(file, mode)
        }
        if (op === 'project:quote') {
          const { document, first, last } = quote.parse(args)
          return await snapshot.quote(document, first, last)
        }
        stale()
      } finally {
        active.busy = false
      }
    } catch (error) {
      if (error instanceof ProjectError) throw error
      throw new ProjectError('프로젝트 경로와 접근 권한을 확인하고 다시 열어 주세요.')
    }
  }
}
