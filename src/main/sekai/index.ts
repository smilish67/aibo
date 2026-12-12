import { randomUUID } from 'node:crypto'
import { setImmediate as yieldToApp } from 'node:timers/promises'
import { z } from 'zod'
import { normalizeTask, type TaskBoard, type TaskWorkspace } from '../../shared/tasks'
import {
  overlaps,
  sekaiBatch,
  type SekaiPreview,
  type SekaiResult,
  type SekaiRow,
  type SekaiSource
} from '../../shared/sekai'
import type { Desk } from '../desk'
import type { Tasks } from '../tasks'
import { destination, Schedule, toEvent } from './plan'
import { chooseFile, fromFile, fromLocal, type SekaiRuntime } from './source'
import { digest, SekaiError, type Collection, type Ticket } from './tickets'

const previewSchema = z.strictObject({
  source: z.enum(['file', 'local']),
  requestId: z.uuid(),
  approved: z.literal(true)
})
const applySchema = z.strictObject({
  token: z.uuid(),
  approved: z.literal(true),
  rows: z
    .array(z.strictObject({ key: z.uuid(), schedule: z.boolean() }))
    .min(1)
    .max(sekaiBatch)
})
const discardSchema = z.strictObject({ requestId: z.uuid() })
const expired = () =>
  new SekaiError('티켓이나 저장할 곳이 바뀌었거나 검토 시간이 지났어요. 목록을 다시 불러와 주세요.')
const hash = (value: unknown) => digest(JSON.stringify(value))
const similar = (ticket: { title: string; due?: string }) =>
  normalizeTask(ticket.title) + '\n' + (ticket.due ?? '')
const receipt = (ticket: Ticket) => 'sekai:done:' + ticket.requestId
const intent = (ticket: Ticket, context: string) => 'sekai:started:' + hash([ticket, context])
type Destination = {
  owner: string
  name: string
  zone: string
  calendar: boolean
  board: TaskBoard
  key: string
}
type Candidate = { ticket: Ticket; row: SekaiRow }
type Plan = { token: string; expires: number; items: Map<string, Candidate>; target: Destination }
type Session = {
  requestId: string
  controller: AbortController
  source: SekaiSource
  file?: string
  plan?: Plan
  timer?: NodeJS.Timeout
}

export class Sekai {
  private closed = false
  private session?: Session
  constructor(
    private desk: Desk,
    private tasks: Tasks,
    private runtime: SekaiRuntime = {}
  ) {}

  private current(s: Session) {
    if (this.closed || this.desk.closed || this.session !== s || s.controller.signal.aborted)
      throw expired()
  }
  private who() {
    const store = this.desk.store
    const profile = store.profile(store.active)
    if (!profile.tools.includes('tasks'))
      throw new SekaiError('현재 캐릭터의 할 일 도구를 켜 주세요.')
    const zone = store.settings.timezone
    return {
      owner: profile.id,
      name: profile.name,
      revision: profile.rev,
      zone,
      calendar: profile.tools.includes('schedule')
    }
  }
  private target(space: TaskWorkspace): Destination {
    const who = this.who()
    const board = space.boards.find((b) => b.id === space.board)
    if (!board) throw expired()
    return { ...who, board, key: hash([who, board]) }
  }
  private async read(s: Session): Promise<Collection> {
    const signal = s.controller.signal
    try {
      this.current(s)
      return s.source === 'local'
        ? await fromLocal(signal, this.runtime.port)
        : await fromFile(s.file!, signal)
    } catch (error) {
      this.current(s)
      if (error instanceof SekaiError) throw error
      throw new SekaiError(
        s.source === 'file'
          ? '선택한 JSON 파일을 열 수 없어요. 파일을 다시 골라 주세요.'
          : '이 컴퓨터의 세카이에 연결할 수 없어요. 실행 상태를 확인하거나 개인 티켓 JSON을 선택해 주세요.'
      )
    }
  }
  private classify(
    ticket: Ticket,
    target: Destination,
    names: Set<string>,
    linked: Set<string>
  ): SekaiRow['status'] {
    const store = this.desk.store
    const done = store.claimed(receipt(ticket))
    if (done) return done === hash(ticket) ? 'saved' : 'changed'
    let task
    try {
      task = this.tasks.personalCopy(ticket.requestId)
    } catch {
      return 'changed'
    }
    if (!task) return names.has(similar(ticket)) ? 'duplicate' : 'new'
    const key = intent(ticket, target.key)
    if (
      !store.claimed(key) ||
      task.rev !== 1 ||
      task.archived ||
      task.board !== target.board.id ||
      task.column !== destination(target.board, ticket.state).id ||
      task.assignee !== target.owner ||
      task.title !== ticket.title ||
      (task.due ?? '') !== ticket.due ||
      linked.has(task.id)
    )
      return 'changed'
    return 'resume'
  }
  private *plan(
    space: TaskWorkspace,
    target: Destination,
    tickets: Ticket[]
  ): Generator<Candidate> {
    const events = target.calendar ? this.desk.store.list('events') : []
    const linked = new Set(events.flatMap((e) => (e.taskId ? [e.taskId] : [])))
    const schedule = new Schedule(events, target.zone, target.calendar)
    const names = new Set(space.tasks.map(similar))
    for (const ticket of tickets) {
      const { title, state, due } = ticket
      const column = destination(target.board, state).name
      const status = this.classify(ticket, target, names, linked)
      yield {
        ticket,
        row: { key: randomUUID(), title, state, due, column, status, slot: schedule.slot(ticket) }
      }
    }
  }

  private async preview(data: z.infer<typeof previewSchema>): Promise<SekaiPreview | null> {
    this.release()
    const s: Session = {
      requestId: data.requestId,
      controller: new AbortController(),
      source: data.source
    }
    this.session = s
    try {
      const start = this.target((await this.tasks.invoke('tasks:get', {})) as TaskWorkspace)
      this.current(s)
      if (s.source === 'file') {
        s.file = await (this.runtime.chooseFile ?? chooseFile)()
        this.current(s)
        if (!s.file) {
          this.release()
          return null
        }
      }
      const { tickets, excluded } = await this.read(s)
      this.current(s)
      const space = (await this.tasks.invoke('tasks:get', {})) as TaskWorkspace
      this.current(s)
      const target = this.target(space)
      if (target.key !== start.key) throw expired()
      const entries: Candidate[] = []
      let last = performance.now()
      for (const entry of this.plan(space, target, tickets)) {
        entries.push(entry)
        if (performance.now() - last > 16) {
          await yieldToApp()
          this.current(s)
          last = performance.now()
        }
      }
      const current = this.target((await this.tasks.invoke('tasks:get', {})) as TaskWorkspace)
      this.current(s)
      if (target.key !== current.key) throw expired()
      const token = randomUUID(),
        ttl = 300_000,
        expires = Date.now() + ttl
      s.plan = { token, expires, target, items: new Map(entries.map((c) => [c.row.key, c])) }
      s.timer = setTimeout(() => {
        if (s === this.session) this.release()
      }, ttl)
      s.timer.unref()
      return {
        token,
        expires,
        source: s.source,
        board: target.board.name,
        assignee: target.name,
        zone: target.zone,
        excluded,
        rows: entries.map((c) => structuredClone(c.row))
      }
    } catch (error) {
      if (this.session === s) this.release()
      throw error
    }
  }

  private async apply(data: z.infer<typeof applySchema>): Promise<SekaiResult> {
    const s = this.session,
      original = s?.plan
    if (!s || !original || original.token !== data.token) throw expired()
    s.plan = undefined // consume before any I/O
    try {
      const seen = new Set<string>()
      const keys = data.rows.map(({ key, schedule }) => {
        const originalItem = original.items.get(key)
        if (!originalItem || seen.has(key) || !['new', 'resume'].includes(originalItem.row.status))
          throw expired()
        if (schedule && (!originalItem.row.slot || originalItem.row.slot.blocked)) throw expired()
        seen.add(key)
        return { ...originalItem, schedule }
      })
      if (
        original.expires <= Date.now() ||
        this.target((await this.tasks.invoke('tasks:get', {})) as TaskWorkspace).key !==
          original.target.key
      )
        throw expired()
      // Check only selected tickets against freshly read source values.
      const latest = await this.read(s)
      const fresh = new Map(latest.tickets.map((t) => [t.requestId, t]))
      const tickets = keys.map(({ ticket }) => {
        const current = fresh.get(ticket.requestId)
        if (!current || hash(ticket) !== hash(current)) throw expired()
        return current
      })
      const space = (await this.tasks.invoke('tasks:get', {})) as TaskWorkspace
      this.current(s)
      const target = this.target(space)
      if (original.expires <= Date.now() || target.key !== original.target.key) throw expired()
      const current = Array.from(this.plan(space, target, tickets))
      const chosen: SekaiRow[] = []
      const titles = new Set<string>()
      let additions = 0
      for (const [i, { ticket, row }] of current.entries()) {
        const before = keys[i]
        if (before.row.status !== row.status) throw expired()
        if (row.status === 'new') additions++
        if (titles.has(similar(ticket)))
          throw new SekaiError('제목과 마감일이 같은 할 일은 하나만 골라 주세요.')
        titles.add(similar(ticket))
        if (before.schedule) {
          if (!row.slot || row.slot.blocked || hash(row.slot) !== hash(before.row.slot))
            throw expired()
          if (chosen.some((previous) => overlaps(previous, row)))
            throw new SekaiError('같은 시간에 겹치는 일정은 하나만 골라 주세요.')
          chosen.push(row)
        }
      }
      if (space.tasks.length + additions > 1000)
        throw new SekaiError(
          '프로젝트당 최대 1,000개까지 보관할 수 있어요. 선택을 줄이거나 프로젝트를 바꿔 주세요.'
        )
      return this.commit(keys, target)
    } finally {
      if (this.session === s) this.release()
    }
  }

  // The task board and calendar have separate databases. Durable intent plus
  // a stable task receipt cover a crash between commits. Calendar + final
  // receipt are always written together. Never patch a previously edited copy.
  private commit(entries: (Candidate & { schedule: boolean })[], target: Destination): SekaiResult {
    const { store } = this.desk
    const { owner, board } = target
    const result: SekaiResult = {
      tasks: 0,
      events: 0,
      resumed: 0,
      remaining: entries.length,
      partial: false
    }
    for (const { ticket, row, schedule } of entries) {
      try {
        store.claim(intent(ticket, target.key), '1')
        const task = this.tasks.copyPersonal({
          requestId: ticket.requestId,
          board: board.id,
          revision: board.rev,
          column: destination(board, ticket.state).id,
          title: ticket.title,
          due: ticket.due || undefined,
          assignee: owner
        })
        if (row.status === 'new') result.tasks++
        store.tx(() => {
          if (!store.claim(receipt(ticket), hash(ticket))) throw expired()
          if (schedule) {
            const draft = toEvent(ticket, row.slot!, owner, task.id)
            const { event } = this.desk.planner.save({ draft })
            if (!event) throw expired()
            if (ticket.state === 'done') store.put('events', { ...event, done: [event.day] })
          }
        })
        if (row.status === 'resume') result.resumed++
        if (schedule) result.events++
        result.remaining--
      } catch {
        result.partial = true
        break
      }
    }
    return result
  }

  async invoke<T = unknown>(op: string, data: unknown = {}): Promise<T> {
    if (this.closed || this.desk.closed) throw expired()
    try {
      if (op === 'sekai:preview') return (await this.preview(previewSchema.parse(data))) as T
      if (op === 'sekai:apply') return (await this.apply(applySchema.parse(data))) as T
      if (op === 'sekai:discard') {
        const { requestId } = discardSchema.parse(data)
        if (this.session?.requestId === requestId) this.release()
        return undefined as T
      }
      throw new SekaiError('지원하지 않는 세카이 작업이에요.')
    } catch (error) {
      if (error instanceof SekaiError) throw error
      if (error instanceof z.ZodError)
        throw new SekaiError('가져올 항목을 선택하고 다시 확인해 주세요.')
      throw new SekaiError('세카이 사본을 준비하지 못했어요. 프로젝트와 저장 공간을 확인해 주세요.')
    }
  }
  release() {
    if (!this.session) return
    clearTimeout(this.session.timer)
    this.session.controller.abort()
    this.session = undefined
  }
  close() {
    this.closed = true
    this.release()
  }
}
