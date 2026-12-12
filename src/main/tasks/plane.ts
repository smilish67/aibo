import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type {
  PlaneCatalog,
  PlaneInfo,
  PlanePreview,
  PlaneProject,
  PlaneResult,
  PlaneState,
  PlaneView
} from '../../shared/tasks'
import { osVault, type Vault } from '../providers/storage'
import type { LocalTasks } from './local'
import { parse, TaskError, uuid } from './schema'
import { planeHttp, apiOrigin, type PlaneTransport, uncertain } from './plane-http'
import {
  fieldNames,
  invalidReply,
  itemRow,
  makePatch,
  page,
  previewSchema,
  projectRow,
  stateRow,
  unique
} from './plane-data'

const change = 'Plane 연결이나 화면이 바뀌었어요. 프로젝트를 다시 읽어 주세요.'
const conflict =
  '검토 중 Plane에서 먼저 수정했어요. 새로고침해서 확인해 주세요. 변경을 보내지 않았어요.'
const credentials = 'Plane 설정에서 API 키를 다시 입력해 주세요.'
const sealedError =
  '운영체제 보안 저장소를 열 수 없어요. 키를 다시 입력하고 이번 실행에만 사용해 주세요.'
const options = {
  origin: z.string().trim().max(384),
  workspace: z.string().regex(/^[A-Za-z0-9_-]{1,120}$/),
  api: z.enum(['v1', 'v2']),
  allowCreate: z.boolean(),
  allowEdit: z.boolean()
}
const keySchema = z
  .string()
  .trim()
  .min(8)
  .max(4096)
  .regex(/^[!-~]+$/)
const setup = z.strictObject({
  ...options,
  id: uuid.optional(),
  key: keySchema.optional(),
  remember: z.boolean()
})
const stored = z.strictObject({ ...options, id: uuid, sealed: z.base64().max(32768).optional() })
type Stored = z.infer<typeof stored>
const idToken = z.strictObject({ token: uuid })
const sameConfig = (a: Stored, b: Stored) =>
  JSON.stringify(publicConfig(a)) === JSON.stringify(publicConfig(b))
function publicConfig(s: Stored) {
  return {
    id: s.id,
    workspace: s.workspace,
    origin: s.origin,
    api: s.api,
    allowCreate: s.allowCreate,
    allowEdit: s.allowEdit
  }
}
type Cursor = { cursor?: string; seen: string[] }
type Session = { config: Stored; key: string }
type Source = { view: PlaneView; pages: Cursor }
type Review = { preview: PlanePreview; payload: Record<string, string | null> }
export type PlaneOptions = { transport?: PlaneTransport; vault?: Vault; now?: () => number }

export class Plane {
  private storage: LocalTasks
  private transport: PlaneTransport
  private vault: Vault
  private now: () => number
  private stop = new AbortController()
  private key?: { config: Stored; key: string }
  private catalog?: { info: PlaneCatalog; pages: Cursor; config: Stored }
  private current?: Source
  private review?: Review
  private busy = false
  constructor(storage: LocalTasks, config: PlaneOptions = {}) {
    this.storage = storage
    this.transport = config.transport ?? planeHttp
    this.vault = config.vault ?? osVault
    this.now = config.now ?? Date.now
  }
  close() {
    this.stop.abort()
    this.clear()
    this.key = undefined
  }
  private clear() {
    this.catalog = undefined
    this.current = undefined
    this.review = undefined
  }
  private live() {
    if (this.stop.signal.aborted) throw new TaskError('아이보를 닫아 Plane 연결을 중단했어요.')
  }
  private config() {
    this.live()
    const raw = this.storage.readPref('plane')
    if (!raw) return
    const c = parse(stored, JSON.parse(raw), credentials)
    c.origin = apiOrigin(c.origin)
    return c
  }
  private async info(): Promise<PlaneInfo> {
    const canRemember = await this.vault.available().catch(() => false)
    const c = this.config()
    return {
      config: c && publicConfig(c),
      ready: !!c && (!!c.sealed || (!!this.key && sameConfig(c, this.key.config))),
      remembered: !!c?.sealed,
      canRemember
    }
  }
  private async unlock(c: Stored) {
    if (this.key && sameConfig(this.key.config, c)) return this.key.key
    if (!c.sealed) throw new TaskError(credentials)
    try {
      if (!(await this.vault.available())) throw new TaskError(sealedError)
      const decoded = JSON.parse(await this.vault.decrypt(Buffer.from(c.sealed, 'base64')))
      if (!sameConfig(c, parse(stored, decoded.config))) throw new TaskError(credentials)
      return parse(keySchema, decoded.key, credentials)
    } catch {
      throw new TaskError(sealedError)
    }
  }
  private async save(data: unknown) {
    const v = parse(setup, data, 'Plane 주소와 워크스페이스 이름, API 키를 확인해 주세요.')
    const old = this.config()
    if (old?.id !== v.id) throw new TaskError(change)
    const c: Stored = {
      id: randomUUID(),
      origin: apiOrigin(v.origin),
      workspace: v.workspace,
      api: v.api,
      allowCreate: v.allowCreate,
      allowEdit: v.allowEdit
    }
    if (
      !v.key &&
      (!old || old.origin !== c.origin || old.workspace !== c.workspace || old.api !== c.api)
    )
      throw new TaskError(credentials)
    const key = v.key ?? (await this.unlock(old!))
    if (v.remember) {
      try {
        if (!(await this.vault.available())) throw new TaskError(sealedError)
        const bytes = await this.vault.encrypt(JSON.stringify({ config: publicConfig(c), key }))
        if (!bytes.length || bytes.length > 24576) throw new TaskError(sealedError)
        c.sealed = bytes.toString('base64')
      } catch {
        throw new TaskError(sealedError)
      }
    }
    this.live()
    if (this.config()?.id !== old?.id) throw new TaskError(change)
    this.storage.writePref('plane', JSON.stringify(c))
    this.clear()
    this.key = v.remember ? undefined : { config: c, key }
    return this.info()
  }
  private async session(id: string): Promise<Session> {
    const config = this.config()
    if (!config || id !== config.id) throw new TaskError(change)
    const key = await this.unlock(config)
    this.live()
    return { config, key }
  }
  private base(c: Stored) {
    return c.origin + '/api/' + c.api + '/workspaces/' + c.workspace + '/projects/'
  }
  private async call(s: Session, path: string, review?: Review, match?: string) {
    this.live()
    const c = this.config()
    if (!c || !sameConfig(s.config, c)) throw new TaskError(change)
    const url = this.base(c) + path
    if (review && review.preview.url !== url) throw new TaskError(change)
    try {
      const response = await this.transport({
        url,
        method: review?.preview.method ?? 'GET',
        key: s.key,
        payload: review?.payload,
        match,
        signal: this.stop.signal
      })
      this.live()
      if (JSON.stringify(response.body).includes(s.key))
        throw new TaskError(review ? uncertain : invalidReply)
      return response
    } catch (e) {
      if (e instanceof TaskError) throw e
      throw new TaskError(
        review ? uncertain : 'Plane 응답을 받지 못했어요. 네트워크와 설정을 확인해 주세요.'
      )
    }
  }
  private async list<T>(s: Session, path: string, read: (row: unknown) => T, previous?: Cursor) {
    if (previous && !previous.cursor) throw new TaskError(change)
    const query = new URLSearchParams({ per_page: '100' })
    if (s.config.api === 'v2') query.set('paginate', 'cursor')
    if (previous?.cursor) query.set('cursor', previous.cursor)
    const { body } = await this.call(s, path + '?' + query)
    const { rows, cursor } = page(body, s.config.api)
    const seen = previous?.seen ?? []
    if (cursor && (seen.includes(cursor) || !rows.length)) throw new TaskError(invalidReply)
    return { rows: rows.map(read), pages: { cursor, seen: cursor ? [...seen, cursor] : seen } }
  }
  private async states(s: Session, project: PlaneProject) {
    const states: PlaneState[] = []
    let pages: Cursor | undefined
    do {
      if (pages && pages.seen.length >= 4) throw new TaskError(invalidReply)
      const next = await this.list(s, project.id + '/states/', stateRow, pages)
      states.push(...next.rows)
      pages = next.pages
    } while (pages.cursor)
    return unique(states, 400)
  }
  private async projects(data: unknown) {
    const { config, more } = parse(z.strictObject({ config: uuid, more: uuid.optional() }), data)
    const previous = more ? this.catalog : undefined
    if (more && (previous?.info.token !== more || previous.config.id !== config))
      throw new TaskError(change)
    const s = await this.session(config)
    const { rows, pages } = await this.list(s, '', projectRow, previous?.pages)
    const projects = unique([...(previous?.info.projects ?? []), ...rows], 2000)
    const info: PlaneCatalog = { projects, token: randomUUID(), more: !!pages.cursor }
    this.clear()
    this.catalog = { info, pages, config: s.config }
    return info
  }
  private async read(data: unknown) {
    const { catalog, project, more } = parse(
      z.strictObject({ catalog: uuid, project: uuid, more: uuid.optional() }),
      data
    )
    const source = this.catalog
    const p = source?.info.projects.find((p) => p.id === project)
    if (!source || source.info.token !== catalog || !p) throw new TaskError(change)
    const previous = more ? this.current : undefined
    if (more && (previous?.view.token !== more || previous.view.project.id !== project))
      throw new TaskError(change)
    const s = await this.session(source.config.id)
    const states = previous?.view.states ?? (await this.states(s, p))
    const { rows, pages } = await this.list(
      s,
      p.id + '/work-items/',
      (r) => itemRow(r, s.config.api, p),
      previous?.pages
    )
    const items = unique([...(previous?.view.items ?? []), ...rows], 2000)
    const view: PlaneView = {
      token: randomUUID(),
      project: p,
      states,
      items,
      more: !!pages.cursor,
      readAt: this.now()
    }
    this.review = undefined
    this.current = { view, pages }
    return view
  }
  private prepare(data: unknown) {
    const { id, token, values } = parse(previewSchema, data, '제목과 마감일, 상태를 확인해 주세요.')
    const view = this.current?.view
    const c = this.catalog?.config
    if (!c || !view || view.token !== token) throw new TaskError(change)
    if (id ? !c.allowEdit : !c.allowCreate)
      throw new TaskError('Plane 설정에서 필요한 변경 권한을 먼저 켜 주세요.')
    const before = id ? view.items.find((item) => item.id === id) : undefined
    if (id && !before?.updated)
      throw new TaskError('수정 시각을 확인할 수 없는 항목은 읽기만 가능해요.')
    if (!view.states.some((state) => state.id === values.state)) throw new TaskError(change)
    const { fields, payload } = makePatch(c.api, values, before)
    if (!fields.length) throw new TaskError('변경한 내용이 없어요.')
    const url = this.base(c) + view.project.id + '/work-items/' + (id ? id + '/' : '')
    const preview: PlanePreview = {
      token: randomUUID(),
      expires: this.now() + 120000,
      url,
      project: view.project,
      method: id ? 'PATCH' : 'POST',
      before,
      after: values,
      fields
    }
    this.review = { preview, payload }
    return preview
  }
  private async commit(data: unknown): Promise<PlaneResult> {
    const { token } = parse(
      z.strictObject({ token: uuid, approved: z.literal(true) }),
      data,
      '변경할 내용을 검토하고 직접 승인해 주세요.'
    )
    const review = this.review
    const initial = this.current
    const config = this.catalog?.config
    if (!review || review.preview.token !== token || !initial || !config)
      throw new TaskError(change)
    this.review = undefined
    const { preview } = review
    const { before, project, after } = preview
    const checkApproval = () => {
      if (this.now() >= preview.expires)
        throw new TaskError('확인 시간이 지나서 보내지 않았어요. 다시 검토해 주세요.')
    }
    checkApproval()
    const s = await this.session(config.id)
    if (!sameConfig(config, s.config) || (before ? !config.allowEdit : !config.allowCreate))
      throw new TaskError(change)
    // Re-resolve project and state labels so an approval cannot silently target a repurposed workflow.
    const fresh = projectRow((await this.call(s, project.id + '/')).body)
    if (project.id !== fresh.id || project.name !== fresh.name || project.code !== fresh.code)
      throw new TaskError(conflict)
    const states = await this.states(s, project)
    for (const id of new Set([after.state, before?.state])) {
      if (!id) continue
      const a = initial.view.states.find((x) => x.id === id)
      const b = states.find((x) => x.id === id)
      if (!a || !b || a.name !== b.name || a.group !== b.group) throw new TaskError(conflict)
    }
    const list = project.id + '/work-items/'
    const path = list + (before ? before.id + '/' : '')
    let match: string | undefined
    if (before) {
      const reply = await this.call(s, path)
      const item = itemRow(reply.body, config.api, project)
      if (
        before.id !== item.id ||
        before.updated !== item.updated ||
        fieldNames.some((k) => before[k] !== item[k])
      )
        throw new TaskError(conflict)
      match = reply.etag
    }
    checkApproval()
    // One transmission only. On an ambiguous response, require a new explicit read.
    this.current = undefined
    const response = await this.call(s, path, review, match)
    try {
      const { id } = parse(z.object({ id: uuid }), response.body, uncertain)
      if ((before && before.id !== id) || (!before && initial.view.items.some((t) => t.id === id)))
        throw new TaskError(uncertain)
      const stored = await this.call(s, list + id + '/')
      const item = itemRow(stored.body, config.api, project)
      if (item.id !== id || !item.updated || fieldNames.some((k) => after[k] !== item[k]))
        throw new TaskError(uncertain)
      const items = before
        ? initial.view.items.map((i) => (i.id === item.id ? item : i))
        : [item, ...initial.view.items]
      const view: PlaneView = { ...initial.view, token: randomUUID(), states, items }
      this.current = { view, pages: initial.pages }
      return { view, item }
    } catch {
      throw new TaskError(uncertain)
    }
  }
  async invoke(op: string, data: unknown) {
    if (op === 'tasks:planeInfo') return this.info()
    if (this.busy) throw new TaskError('앞서 요청한 Plane 작업이 끝날 때까지 기다려 주세요.')
    this.busy = true
    try {
      this.live()
      switch (op) {
        case 'tasks:planeSave':
          return await this.save(data)
        case 'tasks:planeForget': {
          const { id } = parse(z.strictObject({ id: uuid }), data)
          if (id !== this.config()?.id) throw new TaskError(change)
          this.clear()
          this.storage.dropPref('plane')
          this.key = undefined
          return await this.info()
        }
        case 'tasks:planeProjects':
          return await this.projects(data)
        case 'tasks:planeRead':
          return await this.read(data)
        case 'tasks:planePreview':
          return this.prepare(data)
        case 'tasks:planeCommit':
          return await this.commit(data)
        case 'tasks:planeDiscard': {
          const { token } = parse(idToken, data)
          if (this.review?.preview.token === token) this.review = undefined
          return
        }
        case 'tasks:planeRelease': {
          const { token } = parse(idToken, data)
          if (this.catalog?.info.token === token) this.clear()
          return
        }
        default:
          throw new TaskError('지원하지 않는 Plane 동작이에요.')
      }
    } finally {
      this.busy = false
    }
  }
}
