import { z } from 'zod'
import { commandConflict, isDeskCommand, acceptsFiles } from '../shared/commands'
import type { RoomFile, RoomPreview } from '../shared/workroom'
import {
  templates,
  defaultSettings,
  idSchema,
  refSchema,
  profileSchema,
  settingsSchema,
  type AppEvent,
  type Character,
  type FileRef,
  type Message,
  type Snapshot,
  type JobDraft
} from '../shared/domain'
import {
  botMemoryDate,
  editBotMemoryFact,
  forgetBotMemoryFact,
  parseBotMemoryFacts,
  applyBotMemoryChange
} from '../shared/bot-memory-lines'
import { quickAddBotMemoryChange } from '../shared/bot-memory-quick-add'
import { runKeyedSerializedOperation } from '../shared/concurrency/keyed-serialized-operations'
import { sliceAtCodeUnitLimit as clip } from '../shared/text/surrogate-safe-text-slice'
import { type Context, type InputFile, command, contextMessages, finishReply } from './assistant'
import type { Generation, ProviderInfo } from '../shared/providers'
import { Store, brief } from './store'
import { Planner } from './planner'
import { Guide, type Services } from './guide'
import { Evidence } from './guide/evidence'
import type { EvidenceResult } from '../shared/evidence'
import { TimeBlocks } from './guide/blocks'
import { streamText } from '../shared/speech'
import { Team } from './team'

export type Models = {
  generate(req: Generation, signal: AbortSignal, onDelta: (delta: string) => void): Promise<string>
  list(): ProviderInfo[]
}
export type Room = {
  findText?(
    owner: string,
    term: string,
    bodies: boolean,
    signal?: AbortSignal
  ): Promise<{ hits: { file: RoomFile; excerpt: string }[]; partial: boolean }>
  list(owner: string): Promise<RoomFile[]>
  invoke(op: string, args: unknown): Promise<unknown>
  readText(owner: string, id: string, revision: number): Promise<string>
  saveText(
    owner: string,
    name: string,
    body: string,
    group?: string,
    requestId?: string
  ): Promise<RoomFile>
  saveArtifact?(
    owner: string,
    name: string,
    body: string,
    jobId: string,
    signal: AbortSignal
  ): Promise<RoomFile>
}
const text = z.string().max(32000)
const refs = z.array(refSchema).max(12)
const sendRequest = z.object({
  chatId: idSchema,
  requestId: idSchema,
  body: text,
  files: refs,
  providerId: idSchema,
  approved: z.boolean().optional()
})
const extractId = (data: unknown) => z.object({ id: idSchema }).parse(data).id
const checkProfileVersion = (p: Character, rev: number) => {
  if (p.rev !== rev) throw new Error('다른 창에서 캐릭터를 변경했어요. 다시 열어 확인해 주세요.')
}
export const asFile = ({ id, revision, name, kind }: RoomFile): FileRef => ({
  id,
  revision,
  name,
  kind
})
export const userError = (e: unknown) =>
  e instanceof z.ZodError
    ? e.issues[0]?.message.startsWith('Invalid')
      ? '입력한 내용의 형식이나 길이를 확인해 주세요.'
      : e.issues[0]?.message
    : e instanceof Error
      ? e.message
      : '작업을 마치지 못했어요.'
export class Desk {
  planner: Planner
  guide?: Guide
  evidence?: Evidence
  blocks?: TimeBlocks
  team: Team
  filesRevision = 0
  closed = false
  private runs = new Map<string, { response: Message; control: AbortController }>()
  private drafts = new Map<string, { body: string; files: FileRef[]; timer: NodeJS.Timeout }>()
  private queues = new Map<string, Promise<void>>()
  private decisions = new Set<string>()
  constructor(
    readonly store: Store,
    readonly room: Room,
    readonly models: Models,
    readonly emit: (e: AppEvent) => void,
    readonly services?: Services
  ) {
    if (services) this.guide = new Guide(store, room, services)
    this.planner = new Planner(store, emit, services?.deadlines)
    if (this.guide) {
      this.blocks = new TimeBlocks(this.guide, this.planner)
      this.evidence = new Evidence(this.guide)
    }
    this.team = new Team(this)
  }
  /** Only the current appearance, status and a timer reach the transparent window. */
  companionState(version: string, core: boolean): Snapshot {
    const s = this.store
    const { id, name, outfit, bindings, assetId, asset, zoom, rise } = s.profile(s.active)
    const { theme, motion, timezone, companionSize } = s.settings
    const defaults = defaultSettings()
    const profile: Character = {
      ...templates[0],
      id,
      name,
      outfit,
      bindings,
      assetId,
      asset,
      zoom,
      rise,
      rev: 0,
      created: 0,
      memory: '',
      soul: '',
      greeting: '',
      archived: false,
      tools: []
    }
    const chat = s.require('chats', s.activeChat)
    const timer = s.timer
    return {
      version,
      core,
      active: id,
      activeChat: chat.id,
      profiles: [profile],
      companion: true,
      settings: {
        ...defaults,
        theme,
        motion,
        timezone,
        companionSize,
        workspace: { ...defaults.workspace, accent: s.settings.workspace.accent }
      },
      chats: [
        {
          id: chat.id,
          owner: id,
          title: '',
          created: 0,
          updated: 0,
          pinned: false,
          archived: false,
          draft: '',
          files: [],
          unread: false,
          running: chat.running,
          providerId: 'local'
        }
      ],
      focus: timer ? { ...timer, title: '' } : null,
      call: false,
      filesRevision: 0,
      providers: [],
      schedule: [],
      alerts: [],
      jobs: [],
      history: []
    }
  }
  /** A snapshot omits message bodies and never contains provider credentials. */
  snapshot(version: string, core: boolean, companion: boolean): Snapshot {
    const s = this.store
    return {
      version,
      active: s.active,
      activeChat: s.activeChat,
      profiles: s.list('characters').reverse(),
      settings: s.settings,
      providers: this.models.list(),
      chats: s
        .list('chats')
        .map((chat) => ({ ...chat, ...this.draftFor(chat) }))
        .sort((a, b) => b.updated - a.updated),
      schedule: s.list('events'),
      focus: s.timer,
      history: s.list('focus', undefined, 120).filter((f) => f.finished),
      alerts: s
        .list('alerts', undefined, 500)
        .filter((a) => a.at <= Date.now())
        .sort((a, b) => b.at - a.at),
      jobs: s.list('jobs', undefined, 300).map((job) =>
        job.owner === s.active
          ? job
          : {
              ...job,
              brief: '담당 캐릭터에게 맡긴 작업',
              files: [],
              artifact: undefined,
              saveError: undefined,
              steps: job.steps.map((step) => ({
                ...step,
                body: '',
                instruction: undefined,
                error: undefined,
                binding: undefined
              }))
            }
      ),
      core,
      filesRevision: this.filesRevision,
      call: this.planner.call,
      companion
    }
  }
  refresh() {
    if (!this.closed) this.emit({ kind: 'refresh' })
  }
  private draftFor(chat: { id: string; draft: string; files: FileRef[] }) {
    const pending = this.drafts.get(chat.id)
    return pending
      ? { draft: pending.body, files: pending.files }
      : { draft: chat.draft, files: chat.files }
  }
  private discardPending(key: string) {
    const pending = this.drafts.get(key)
    if (pending) clearTimeout(pending.timer)
    this.drafts.delete(key)
  }
  private commitDraft(key: string) {
    const chat = this.store.find('chats', key)
    if (chat) this.store.put('chats', { ...chat, ...this.draftFor(chat) })
    this.discardPending(key)
  }
  filesChanged() {
    this.filesRevision++
    this.refresh()
  }
  requireProvider(key: string) {
    if (key !== 'local' && !this.models.list().some((p) => p.id === key))
      throw new Error('선택한 모델 연결이 없어요. 연결 탭에서 다시 확인해 주세요.')
  }
  canRemoveProvider(key: string) {
    if (
      this.store.list('characters').some((p) => p.providerId === key) ||
      this.store.list('chats').some((c) => c.running && c.providerId === key) ||
      this.store
        .list('jobs')
        .some(
          (j) =>
            ['review', 'running'].includes(j.state) && j.steps.some((s) => s.providerId === key)
        )
    )
      throw new Error(
        '이 연결을 사용 중이에요. 진행 중인 작업을 마치고 제작소에서 캐릭터의 모델을 먼저 변경해 주세요.'
      )
  }
  context(who: Character, files: InputFile[]): Context {
    const s = this.store
    return {
      who,
      settings: s.settings,
      people: s
        .list('characters')
        .reverse()
        .filter((p) => !p.archived),
      events: s.list('events'),
      now: Date.now(),
      files
    }
  }
  async inputs(owner: string, requested: FileRef[], signal: AbortSignal): Promise<InputFile[]> {
    if (!requested.length) return []
    if (!this.store.profile(owner).tools.includes('files'))
      throw new Error('제작소에서 보관함 도구를 켜 주세요.')
    const list = await this.room.list(owner)
    const result: InputFile[] = []
    for (const r of requested) {
      signal.throwIfAborted()
      const f = list.find(
        (f) =>
          f.id === r.id &&
          f.revision === r.revision &&
          f.name === r.name &&
          f.kind === r.kind &&
          !f.trashedAt
      )
      if (!f) throw new Error('첨부 파일이 변경됐어요. 최신 내용을 확인하고 다시 첨부해 주세요.')
      let content = '',
        summary = ''
      if (f.canAttach) {
        if (f.kind === 'table') {
          const p = (await this.room.invoke('files:preview', {
            characterId: owner,
            id: f.id,
            revision: f.revision
          })) as RoomPreview
          if (p.file.revision !== f.revision)
            throw new Error('표가 변경됐어요. 다시 첨부해 주세요.')
          if (!p.file.canAttach || !p.text.trim())
            throw new Error(p.warnings[0] || '표 내용을 확인해 주세요.')
          content = p.text
          summary = (p.table?.totals ?? [])
            .slice(0, 20)
            .map((t) => t.column + ' 합계 ' + t.sum + ' (' + t.count + '개)')
            .join(' · ')
        } else content = await this.room.readText(owner, f.id, f.revision)
      }
      result.push({ ...asFile(f), text: clip(content, 36000), summary })
    }
    signal.throwIfAborted()
    return result
  }
  remember(owner: string, value: string) {
    const p = this.store.profile(owner)
    if (!p.tools.includes('memory')) throw new Error('기억 도구가 꺼져 있어요.')
    const add = quickAddBotMemoryChange(p.memory, value, botMemoryDate(new Date()))
    if (add.stated) return p
    const memory = applyBotMemoryChange(p.memory, add.change)
    if (memory.length > 100000)
      throw new Error('기억 공간이 가득 찼어요. 오래된 기억을 정리해 주세요.')
    return this.store.saveProfile({ ...p, memory })
  }
  character(op: string, data: unknown) {
    const s = this.store
    if (op === 'character:save') {
      const {
        id: key,
        rev,
        profile
      } = z
        .object({
          id: idSchema.optional(),
          rev: z.number().int().optional(),
          profile: profileSchema
        })
        .parse(data)
      this.requireProvider(profile.providerId)
      const p = key ? s.require('characters', key) : null
      if (p) checkProfileVersion(p, rev ?? -1)
      return s.tx(() => {
        const result = p ? s.saveProfile({ ...p, ...profile }) : s.newProfile(profile)
        if (p && p.providerId !== profile.providerId) {
          // A new model must not silently receive the former model's conversation.
          s.activate(p.id, s.createChat(p.id).id)
        } else if (!p) s.activate(result.id)
        return result
      })
    }
    const p = s.require('characters', extractId(data))
    if (op === 'character:select') return s.tx(() => s.activate(p.id))
    if (op === 'character:archive') {
      if (!p.archived) {
        const others = s.list('characters').filter((x) => x.id !== p.id && !x.archived)
        if (!others.length) throw new Error('마지막 캐릭터는 보관할 수 없어요.')
        if (
          s.timer?.owner === p.id ||
          s.list('chats', p.id).some((c) => c.running) ||
          s
            .list('jobs')
            .some(
              (j) =>
                ['running', 'review'].includes(j.state) &&
                (j.owner === p.id || j.members.includes(p.id))
            )
        )
          throw new Error('진행 중인 작업이나 집중 시간을 먼저 마쳐 주세요.')
        if (p.id === s.active) s.activate(others[0].id)
      }
      return s.saveProfile({ ...p, archived: !p.archived })
    }
    if (op === 'character:memory') {
      const req = z
        .object({
          rev: z.number().int(),
          action: z.enum(['add', 'forget', 'edit']),
          line: z.number().int().optional(),
          value: z.string().trim().max(500).default('')
        })
        .parse(data)
      checkProfileVersion(p, req.rev)
      if (req.action === 'add') return this.remember(p.id, req.value)
      const fact = parseBotMemoryFacts(p.memory).find((f) => f.line === req.line)
      if (!fact) throw new Error('수정할 기억을 찾을 수 없어요.')
      const memory =
        req.action === 'forget'
          ? forgetBotMemoryFact(p.memory, fact)
          : editBotMemoryFact(p.memory, fact, req.value)
      return s.saveProfile({ ...p, memory })
    }
    throw new Error('등록되지 않은 캐릭터 기능이에요.')
  }
  private send(payload: unknown) {
    const req = sendRequest.parse(payload)
    const s = this.store
    const chat = s.require('chats', req.chatId)
    const previous = s.claimed('submit:' + req.requestId)
    if (previous) return previous
    if (s.activeChat !== chat.id || s.active !== chat.owner || chat.archived)
      throw Error('대화가 바뀌었어요. 보내려던 대화를 다시 확인해 주세요.')
    const who = s.profile(chat.owner)
    if (chat.running || this.runs.has(chat.id))
      throw new Error('이 대화에서 답변을 작성하고 있어요.')
    if (!req.body.trim() && !req.files.length) throw new Error('내용을 입력해 주세요.')
    if (chat.providerId !== req.providerId)
      throw new Error('모델이 변경됐어요. 다시 확인해 주세요.')
    this.requireProvider(chat.providerId)
    const conflict = commandConflict(req.body, req.files.length > 0)
    if (conflict) throw Error(conflict)
    if (chat.providerId !== 'local' && req.files.length && !req.approved && !acceptsFiles(req.body))
      throw new Error('첨부 내용을 선택한 모델과 공유할지 확인해 주세요.')
    const control = new AbortController()
    const message = s.tx(() => {
      const input = s.append(chat.id, {
        role: 'user',
        body: req.body.trim(),
        files: req.files,
        references: s.links(chat.owner, req.files),
        sender: 'me'
      })
      s.claim('submit:' + req.requestId, input.id)
      const response = s.append(chat.id, {
        role: 'assistant',
        sender: who.id,
        body: '',
        state: 'stream',
        parent: input.id
      })
      s.put('chats', { ...s.require('chats', chat.id), running: true, files: [], draft: '' })
      return { input, response }
    })
    this.discardPending(chat.id)
    this.runs.set(chat.id, { response: message.response, control })
    this.emit({ kind: 'gesture', owner: who.id, mood: 'think' })
    void runKeyedSerializedOperation(this.queues, chat.id, async () => {
      const { response, input } = message
      const signal = control.signal
      let last = 0
      const live = () =>
        !this.closed && !signal.aborted && this.runs.get(chat.id)?.response === response
      try {
        const files = await this.inputs(chat.owner, req.files, signal)
        if (!live()) return
        const ctx = this.context(who, files)
        const local = await this.guide?.localReply(input.body, ctx, signal, input.id)
        if (!live()) return
        if (s.profile(who.id).rev !== who.rev)
          throw Error('캐릭터 설정이 바뀌었어요. 다시 요청해 주세요.')
        const reply = local ?? command(input.body, ctx, chat.providerId !== 'local')
        if (reply) Object.assign(response, reply)
        else {
          if (isDeskCommand(input.body))
            throw Error('작업실 명령의 입력을 확인해 주세요. /도움에서 예시를 볼 수 있어요.')
          if (files.length) {
            const current = await this.room.list(chat.owner)
            if (!live()) return
            if (
              files.some(
                (f) =>
                  !current.some(
                    (item) =>
                      !item.trashedAt &&
                      f.id === item.id &&
                      f.name === item.name &&
                      f.kind === item.kind &&
                      f.revision === item.revision
                  )
              )
            )
              throw Error(
                '읽는 중에 첨부 파일이 변경됐어요. 최신 사본을 확인한 뒤 다시 첨부해 주세요.'
              )
          }
          const latest = s.profile(chat.owner)
          if (
            latest.rev !== who.rev ||
            (files.length && !latest.tools.includes('files')) ||
            s.require('chats', chat.id).providerId !== chat.providerId
          )
            throw Error(
              '대화 설정이나 권한이 바뀌어 모델로 보내지 않았어요. 변경 사항을 확인해 주세요.'
            )
          // Explicit provenance only. Local commands, job reports, stopped turns and
          // declined proposals must not become context for a later model request.
          const history = s
            .history(chat.id, input.id, 60)
            .filter(
              (m) =>
                m.provider === chat.providerId && m.state === 'ready' && !m.jobId && !m.proposal
            )
            .slice(-30)
          let accumulated = ''
          const raw = await this.models.generate(
            {
              providerId: chat.providerId,
              sessionId: chat.id,
              messages: contextMessages(
                ctx,
                input.body || '첨부한 자료의 핵심을 정리해 주세요.',
                history
              )
            },
            signal,
            (delta) => {
              if (!live()) return
              accumulated += delta
              const now = Date.now()
              if (now - last >= 40) {
                last = now
                response.body = streamText(accumulated)
                this.emit({ kind: 'chunk', message: { ...response } })
              }
            }
          )
          if (!live()) return
          const action =
            s.profile(chat.owner).rev === who.rev
              ? await this.guide?.fromModel(raw, ctx, signal)
              : undefined
          if (action) Object.assign(response, action)
          else if (/(?:^|\n)[ \t]*\[aibo\]/.test(raw)) {
            response.body =
              '도구 제안이 꺼져 있거나 요청 형식을 확인할 수 없어 실행하지 않았어요. /도움에서 사용할 수 있는 명령을 확인해 주세요.'
          } else Object.assign(response, finishReply(raw, who.voice), { provider: chat.providerId })
        }
        if (!live()) return
        response.state = 'ready'
      } catch (e) {
        if (!live()) return
        response.state = 'error'
        response.mood = 'sad'
        response.body = userError(e)
      } finally {
        if (live()) {
          let saved = response
          const finish = (m: Message) =>
            s.tx(() => {
              if (m.state === 'ready' && m.provider) {
                s.put('messages', { ...s.require('messages', input.id), provider: m.provider })
              }
              s.put('messages', m)
              s.put('chats', {
                ...s.require('chats', chat.id),
                updated: Date.now(),
                running: false,
                unread: chat.id !== s.activeChat
              })
            })
          try {
            finish(saved)
          } catch {
            // Do not persist the provider link, proposal, or a success notification on storage failure.
            saved = {
              ...s.require('messages', response.id),
              state: 'error',
              mood: 'sad',
              body: '답변을 저장하지 못했어요. 디스크 공간을 확인한 뒤 다시 요청해 주세요.'
            }
            try {
              finish(saved)
            } catch {
              // Keep this run stoppable after storage recovers.
              this.emit({ kind: 'draft-error', chatId: chat.id })
              return
            }
          }
          this.runs.delete(chat.id)
          this.refresh()
          this.emit({ kind: 'reply', message: saved })
        }
      }
    }).catch(() => this.refresh())
    return message.input.id
  }
  private stop(chatId: string) {
    const job = this.runs.get(chatId)
    if (!job) return
    job.control.abort()
    const s = this.store
    s.tx(() => {
      const m = s.require('messages', job.response.id)
      s.put('messages', { ...m, state: 'stopped', body: job.response.body || '답변을 중단했어요.' })
      s.put('chats', { ...s.require('chats', chatId), running: false })
    })
    this.runs.delete(chatId)
  }
  private async decide(data: unknown) {
    const { id: key, accept } = z.object({ id: idSchema, accept: z.boolean() }).parse(data)
    const s = this.store
    const m = s.require('messages', key)
    const proposal = m.proposal
    if (!proposal || m.decision || this.decisions.has(key))
      throw new Error('이 제안은 이미 처리했어요.')
    const p = s.profile(m.sender)
    if (s.active !== p.id || s.activeChat !== m.chatId)
      throw Error('제안을 받은 캐릭터와 대화로 돌아가 확인해 주세요.')
    this.decisions.add(key)
    try {
      if (!accept) return s.put('messages', { ...m, decision: 'dismissed' })
      if (
        proposal.action === 'task' ||
        proposal.action === 'knowledge' ||
        proposal.action === 'lookup'
      ) {
        if (!this.guide) throw Error('작업실 도구가 연결되지 않았어요.')
        const result = await this.guide.apply(p, m, proposal, this.context(p, []))
        if (this.closed) return
        if (proposal.action !== 'lookup' && result.createdId) {
          proposal.createdId = result.createdId
          this.emit({ kind: 'records', view: proposal.action === 'task' ? 'tasks' : 'knowledge' })
        }
        return s.tx(() => {
          if (result.reply) {
            if (s.profile(p.id).rev !== p.rev)
              throw Error('도구 설정을 확인하고 다시 시도해 주세요.')
            s.append(m.chatId, { ...result.reply, role: 'assistant', sender: p.id, parent: m.id })
          }
          return s.put('messages', {
            ...s.require('messages', key),
            proposal,
            decision: 'accepted'
          })
        })
      }
      let files = m.files
      if (proposal.action === 'note') {
        if (!p.tools.includes('files')) throw new Error('보관함 도구가 꺼져 있어요.')
        const f = await this.room.saveText(p.id, proposal.name, proposal.text, '대화 노트', m.id)
        if (this.closed) return
        files = [asFile(f)]
        this.filesChanged()
      }
      return s.tx(() => {
        if (!s.find('messages', key)) throw new Error('원래 대화를 찾을 수 없어요.')
        if (proposal.action === 'focus') {
          if (!p.tools.includes('focus')) throw new Error('집중 도구가 꺼져 있어요.')
          this.planner.start({ ...proposal, owner: p.id })
        } else if (proposal.action === 'memory') this.remember(p.id, proposal.text)
        else if (proposal.action === 'event') {
          if (!p.tools.includes('schedule')) throw new Error('일정 도구가 꺼져 있어요.')
          const req = savePayload(data)
          const saved = this.planner.save({ ...req, draft: { ...req.draft, owner: p.id } }, key)
          if (!saved.event) return saved
          proposal.createdId = saved.event.id
        } else if (proposal.action === 'team') {
          const draft = z.object({ draft: z.unknown() }).parse(data).draft as JobDraft
          this.team.start({ ...draft, owner: p.id, chatId: m.chatId })
        } else if (proposal.action !== 'note')
          throw new Error('이 제안은 작업실에서 직접 열어 주세요.')
        return s.put('messages', {
          ...s.require('messages', key),
          proposal,
          files,
          decision: 'accepted'
        })
      })
    } finally {
      this.decisions.delete(key)
    }
  }
  private chat(op: string, data: unknown) {
    const s = this.store
    if (op === 'chat:send') return this.send(data)
    if (op === 'chat:decide') return this.decide(data)
    if (op === 'chat:new') {
      const { owner } = z.object({ owner: idSchema }).parse(data)
      return s.tx(() => s.activate(owner, s.createChat(owner).id))
    }
    if (op === 'chat:search') {
      const r = z.object({ query: z.string().max(500), stars: z.boolean().optional() }).parse(data)
      return s.search(r.query, r.stars)
    }
    const key = extractId(data)
    if (op === 'chat:branch') return s.fork(key)
    if (op === 'chat:star') {
      const m = s.require('messages', key)
      return s.put('messages', { ...m, star: !m.star })
    }
    if (op === 'chat:save') {
      const m = s.require('messages', key)
      const owner = s.require('chats', m.chatId).owner
      if (!s.profile(owner).tools.includes('files') || m.state !== 'ready')
        throw new Error('현재 이 메시지를 보관할 수 없어요.')
      return this.room
        .saveText(
          owner,
          brief(s.require('chats', m.chatId).title, 45).replace(/[\\/:*?"<>|]/g, ' ') + ' 메모.md',
          m.body,
          '대화 노트'
        )
        .then((f) => {
          this.filesChanged()
          return f
        })
    }
    const c = s.require('chats', key)
    if (op === 'chat:around')
      return s.around(key, z.object({ message: idSchema }).parse(data).message)
    if (op === 'chat:messages' || op === 'chat:read') {
      const { before } = z.object({ before: idSchema.optional() }).parse(data)
      const live = this.runs.get(key)?.response
      const messages = s
        .history(key, before)
        .map((m) => (live && m.id === live.id ? { ...live } : m))
      return op === 'chat:read' ? { messages, ...this.draftFor(c) } : messages
    }
    if (op === 'chat:stop') return this.stop(key)
    if (op === 'chat:select') return s.activate(c.owner, key)
    if (op === 'chat:draft') {
      const req = z.object({ body: text, files: refs, defer: z.boolean().optional() }).parse(data)
      this.discardPending(key)
      if (req.defer) {
        // Coalesce fsyncs in the main process. View changes and normal quit see the last keystroke.
        const timer = setTimeout(() => {
          try {
            this.commitDraft(key)
          } catch {
            this.emit({ kind: 'draft-error', chatId: key })
          }
        }, 180)
        this.drafts.set(key, { body: req.body, files: req.files, timer })
        return
      }
      return s.put('chats', { ...c, draft: req.body, files: req.files })
    }
    if (op === 'chat:pin') return s.put('chats', { ...c, pinned: !c.pinned })
    if (op === 'chat:rename')
      return s.put('chats', {
        ...c,
        title: z.object({ title: z.string().trim().min(1).max(100) }).parse(data).title
      })
    if (op === 'chat:archive') {
      if (c.running) throw new Error('답변을 마친 다음 대화를 보관해 주세요.')
      s.tx(() => {
        s.put('chats', { ...c, archived: !c.archived })
        if (s.activeChat === key) s.activate(c.owner)
      })
      return
    }
    if (op === 'chat:delete') {
      if (this.decisions.size) throw new Error('제안 처리 중이에요. 잠시 뒤 다시 시도해 주세요.')
      const result = s.deleteChat(key)
      this.discardPending(key)
      return result
    }
    throw new Error('알 수 없는 대화 기능이에요.')
  }
  async invoke(op: string, data: unknown) {
    if (this.closed) throw new Error('작업실을 닫는 중이에요.')
    try {
      if (op.startsWith('evidence:') && this.evidence) {
        const owner = this.store.active
        const saved = await this.evidence.invoke(op, data)
        if (op === 'evidence:save' && !this.closed) {
          const { file, hits } = saved as EvidenceResult
          try {
            this.store.rememberLinks(owner, file, hits)
          } catch {
            throw new Error(
              '보관함에 문서는 저장했지만 원본 링크를 연결하지 못했어요. 보관함을 확인해 주세요.'
            )
          } finally {
            this.filesChanged()
          }
        }
        return saved
      }
      if (op.startsWith('guide:') && this.guide) return await this.guide.invoke(op, data)
      if (op.startsWith('character:')) return this.character(op, data)
      if (op.startsWith('chat:')) return await this.chat(op, data)
      if (op === 'settings:save') return this.store.set('settings', settingsSchema.parse(data))
      if ((op === 'calendar:propose' || op === 'calendar:arrange') && this.blocks)
        return await this.blocks.invoke(op, data)
      if (op === 'calendar:save') return this.planner.save(data)
      if (op === 'calendar:delete' || op === 'calendar:toggle') return this.planner.change(op, data)
      if (op.startsWith('focus:')) return this.planner.focusAction(op, data)
      if (op.startsWith('alert:')) return this.planner.alerts(op, data)
      if (op.startsWith('team:')) return await this.team.invoke(op, data)
      throw new Error('지원하지 않는 기능이에요.')
    } finally {
      if (
        !op.startsWith('guide:') &&
        !op.startsWith('evidence:') &&
        !['chat:messages', 'chat:read', 'chat:around', 'chat:search', 'chat:draft'].includes(op)
      )
        this.refresh()
    }
  }
  /** Persist stopped states before closing sqlite; late provider completions cannot write. */
  close() {
    if (this.closed) return
    for (const key of this.drafts.keys()) this.commitDraft(key)
    for (const key of this.runs.keys()) this.stop(key)
    this.evidence?.close()
    this.guide?.close()
    this.team.close()
    this.closed = true
  }
}
function savePayload(data: unknown) {
  return z
    .object({
      draft: z.record(z.string(), z.unknown()),
      conflicts: z.string().max(100000).optional()
    })
    .parse(data)
}
