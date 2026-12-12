import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  DEVICE_MODEL,
  DEVICE_NAME,
  type AcpProfile,
  type CliChoice,
  type Generation,
  type ProviderInfo,
  type DeviceProgress
} from '../../shared/providers'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { WindowsDeviceStore, type DeviceStore } from './device-install'
import { runOnDevice } from './device-inference'
import { acp } from './acp'
import { chooseCli, resolveTarget, type CliTarget } from './cli'
import { join } from 'node:path'
import {
  canonicalEndpoint,
  chat,
  checkLocalModel,
  listModels,
  localEndpoint,
  validModel
} from './http'
import { active, cancelled, ProviderFault, Reply } from './reply'
import {
  cliSchema,
  keySchema,
  loadConnections,
  maxConnections,
  nameSchema,
  osVault,
  seal,
  unseal,
  writeConnections,
  type Connection,
  type SavedHttp,
  type Vault
} from './storage'

const draftSchema = z.strictObject({
  id: z.uuid().optional(),
  name: nameSchema.optional(),
  kind: z.enum(['acp', 'ollama', 'openai']),
  cli: cliSchema.optional(),
  ticket: z.uuid().optional(),
  approved: z.boolean().optional(),
  endpoint: z.string().trim().max(512).optional(),
  model: z.string().trim().max(256).optional(),
  apiKey: keySchema.optional(),
  clearKey: z.boolean().optional(),
  sessionKey: z.boolean().optional()
})
type Draft = z.infer<typeof draftSchema>
const pickSchema = z.strictObject({ cli: cliSchema, source: z.enum(['find', 'browse']) })
const byId = z.strictObject({ id: z.uuid() })
const messageSchema = z
  .array(
    z.strictObject({
      role: z.enum(['system', 'user', 'assistant']),
      content: z.string().max(1024 * 1024)
    })
  )
  .min(1)
  .max(1024)

function parse<T>(schema: z.ZodType<T>, args: unknown): T {
  const result = schema.safeParse(args)
  if (!result.success) throw new ProviderFault('모델 연결의 입력값을 확인해 주세요.')
  return result.data
}

function publicError(error: unknown): Error {
  return error instanceof ProviderFault
    ? error
    : new ProviderFault('연결을 처리하지 못했어요. 설정을 다시 확인해 주세요.')
}

interface Dependencies {
  vault: Vault
  choose: typeof chooseCli
  device: DeviceStore
  infer: typeof runOnDevice
}

export class Providers {
  private readonly connections = new Map<string, Connection>()
  private readonly tickets = new Map<
    string,
    { target: CliTarget; cli: AcpProfile; expires: number }
  >()
  private readonly secrets = new Map<string, string>()
  private readonly running = new Map<AbortController, string>()
  private readonly deviceQueue = new Map<string, Promise<void>>()
  private installing?: AbortController
  private progress?: DeviceProgress
  private readonly dependencies: Dependencies
  private damaged = false
  private closed = false

  constructor(
    private readonly root: string,
    options: Partial<Dependencies> = {}
  ) {
    this.dependencies = {
      vault: osVault,
      choose: chooseCli,
      device: new WindowsDeviceStore(root),
      infer: runOnDevice,
      ...options
    }
    try {
      for (const item of loadConnections(root)) this.connections.set(item.id, item)
    } catch {
      // Keep offline characters usable. Never silently replace an unreadable settings file.
      this.damaged = true
    }
  }

  private check(): void {
    if (this.closed) throw new ProviderFault('모델 연결을 종료했어요.')
    if (this.damaged)
      throw new ProviderFault(
        '모델 연결 설정 파일을 읽을 수 없어 원본을 보존했어요. providers.json을 확인해 주세요.'
      )
  }

  private get(id: string): Connection {
    this.check()
    const item = this.connections.get(id)
    if (!item) throw new ProviderFault('이 연결을 찾지 못했어요. 사용할 모델을 다시 선택해 주세요.')
    return item
  }

  private info(item: Connection): ProviderInfo {
    const { id, name, kind } = item
    if (kind === 'ondevice') return { id, name, kind, model: item.model, hasKey: false }
    if (kind === 'acp') {
      return {
        id,
        name,
        kind,
        cli: item.cli,
        model: '',
        executable: item.target.path,
        hasKey: false
      }
    }
    return {
      id,
      name,
      kind,
      model: item.model,
      endpoint: item.endpoint,
      hasKey: Boolean(item.encrypted || this.secrets.has(id)),
      ...(item.sessionKey && { sessionKey: true, needsKey: !this.secrets.has(id) })
    }
  }

  list(): ProviderInfo[] {
    return Array.from(this.connections.values(), (item) => this.info(item))
  }

  close(): void {
    this.closed = true
    this.installing?.abort()
    this.tickets.clear()
    this.secrets.clear()
    for (const controller of this.running.keys()) controller.abort()
  }

  private stop(id: string): void {
    for (const [controller, current] of this.running) if (current === id) controller.abort()
  }

  private async run<T>(
    id: string,
    ms: number,
    task: (signal: AbortSignal) => Promise<T>,
    parent?: AbortSignal
  ): Promise<T> {
    this.check()
    if (this.running.size >= 16)
      throw new ProviderFault('진행 중인 연결이 많아요. 잠시 후 다시 시도해 주세요.')
    const controller = new AbortController()
    const deadline = AbortSignal.timeout(ms)
    const signal = AbortSignal.any([controller.signal, deadline, ...(parent ? [parent] : [])])
    this.running.set(controller, id)
    try {
      active(signal)
      const result = await task(signal)
      active(signal)
      return result
    } catch (error) {
      if (deadline.aborted)
        throw new ProviderFault('응답 시간이 초과됐어요. 연결 상태를 확인해 주세요.')
      if (signal.aborted) throw cancelled()
      throw publicError(error)
    } finally {
      this.running.delete(controller)
    }
  }

  private async choose(args: unknown): Promise<CliChoice | null> {
    const { cli, source } = parse(pickSchema, args)
    const target = await this.dependencies.choose(cli, source)
    this.check()
    if (!target) return null
    return this.rememberTarget(cli, target)
  }

  /** Resolve only the standard Windows installation, regardless of PATH order. */
  async installedAgy() {
    if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) return null
    const file = join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe')
    const target = await resolveTarget('agy', file).catch(() => null)
    this.check()
    if (!target || target.binary.toLowerCase() !== file.toLowerCase()) return null
    const current = this.list().find(
      (p) =>
        p.kind === 'acp' && p.cli === 'agy' && p.executable?.toLowerCase() === file.toLowerCase()
    )
    return { existing: current?.id, ...this.rememberTarget('agy', target) }
  }
  private rememberTarget(cli: AcpProfile, target: CliTarget) {
    const ticket = randomUUID()
    for (const [id, item] of this.tickets) if (item.expires < Date.now()) this.tickets.delete(id)
    if (this.tickets.size >= 32) this.tickets.delete(this.tickets.keys().next().value!)
    this.tickets.set(ticket, { cli, target, expires: Date.now() + 15 * 60_000 })
    return { ticket, executable: target.path }
  }

  private async key(item: SavedHttp): Promise<string> {
    if (item.sessionKey) {
      const key = this.secrets.get(item.id)
      if (!key)
        throw new ProviderFault('이번 실행에 사용할 API 키를 연결 설정에서 다시 입력해 주세요.')
      return key
    }
    return unseal(this.dependencies.vault, item)
  }

  private prior(draft: Draft): Connection | undefined {
    if (!draft.id) return undefined
    const item = this.get(draft.id)
    if (item.kind !== draft.kind)
      throw new ProviderFault('다른 연결 방식은 새 연결로 추가해 주세요.')
    return item
  }

  private httpDraft(draft: Draft, old: Connection | undefined, saving: boolean): SavedHttp {
    if (
      old?.kind === 'ondevice' ||
      draft.kind === 'acp' ||
      draft.cli ||
      draft.ticket ||
      old?.kind === 'acp' ||
      (draft.kind === 'ollama' && (draft.apiKey || draft.sessionKey)) ||
      (draft.apiKey && draft.clearKey)
    )
      throw new ProviderFault('서버 연결 설정을 확인해 주세요.')
    const endpoint = canonicalEndpoint(draft.kind, draft.endpoint ?? '')
    if (!localEndpoint(endpoint) && !draft.approved) {
      throw new ProviderFault('외부 서버에 전송하기 전에 연결 주소와 제공자를 확인해 주세요.')
    }
    if (saving && !validModel(draft.model))
      throw new ProviderFault('사용할 모델 ID를 입력해 주세요.')
    const model = draft.model ?? ''
    if (draft.kind === 'ollama') checkLocalModel(model)
    const item: SavedHttp = {
      id: old?.id ?? randomUUID(),
      name: draft.name ?? '',
      kind: draft.kind,
      endpoint,
      model
    }
    if (old && !draft.apiKey && !draft.clearKey && (old.encrypted || old.sessionKey)) {
      if (endpoint !== old.endpoint) {
        throw new ProviderFault(
          '새 주소로 기존 키를 보낼 수 없어요. 새 키를 입력하거나 기존 키를 지워 주세요.'
        )
      }
      item.encrypted = old.encrypted
      item.sessionKey = old.sessionKey
    }
    if (old && (old.endpoint !== endpoint || (saving && old.model !== model))) {
      throw new ProviderFault(
        '기존 대화를 보호하기 위해 다른 주소나 모델은 새 연결로 추가해 주세요.'
      )
    }
    if (saving && old && (draft.apiKey || draft.clearKey) && !draft.approved) {
      throw new ProviderFault('기존 대화에 적용할 계정 변경을 확인해 주세요.')
    }
    return item
  }

  private async save(draft: Draft): Promise<ProviderInfo> {
    const old = this.prior(draft)
    if (!draft.name) throw new ProviderFault('연결 이름을 입력해 주세요.')
    let item: Connection
    if (draft.kind === 'acp') {
      if (
        !draft.approved ||
        !draft.cli ||
        draft.apiKey ||
        draft.endpoint ||
        draft.model ||
        draft.sessionKey
      ) {
        throw new ProviderFault('CLI 종류와 권한 안내를 확인해 주세요.')
      }
      const pick = draft.ticket && this.tickets.get(draft.ticket)
      const target = draft.ticket
        ? pick && pick.cli === draft.cli && pick.expires > Date.now()
          ? pick.target
          : undefined
        : old?.kind === 'acp' && old.cli === draft.cli
          ? old.target
          : undefined
      if (!target) throw new ProviderFault('CLI의 실행 파일을 다시 선택해 주세요.')
      if (
        old &&
        (old.kind !== 'acp' ||
          old.cli !== draft.cli ||
          old.target.path !== target.path ||
          old.target.binary !== target.binary ||
          old.target.script !== target.script)
      ) {
        throw new ProviderFault(
          '기존 대화를 보호하기 위해 다른 실행 파일은 새 연결로 추가해 주세요.'
        )
      }
      item = { id: old?.id ?? randomUUID(), name: draft.name, kind: 'acp', cli: draft.cli, target }
    } else {
      item = this.httpDraft(draft, old, true)
      if (draft.apiKey) {
        if ([item.name, item.model, item.endpoint].some((field) => field.includes(draft.apiKey!))) {
          throw new ProviderFault('키는 API 키 칸에만 입력해 주세요.')
        }
        if (draft.sessionKey) item.sessionKey = true
        else item.encrypted = await seal(this.dependencies.vault, item, draft.apiKey)
      }
    }
    this.check()
    if (old !== this.connections.get(item.id))
      throw new ProviderFault('연결이 이미 변경됐어요. 목록을 새로고침해 주세요.')
    if (!old && this.connections.size >= maxConnections)
      throw new ProviderFault('저장할 수 있는 모델 연결 수를 초과했어요.')
    if (
      this.list().some(
        (p) =>
          p.id !== item.id &&
          p.name.normalize().toLowerCase() === item.name.normalize().toLowerCase()
      )
    ) {
      throw new ProviderFault('이미 같은 연결 이름이 있어요. 구분하기 쉬운 이름을 사용해 주세요.')
    }
    const next = new Map(this.connections).set(item.id, item)
    writeConnections(this.root, [...next.values()])
    this.connections.set(item.id, item)
    if (draft.ticket) this.tickets.delete(draft.ticket)
    if (item.kind === 'acp' || !item.sessionKey) this.secrets.delete(item.id)
    else if (draft.apiKey) this.secrets.set(item.id, draft.apiKey)
    this.stop(item.id)
    return this.info(item)
  }

  private installedDevice(): ProviderInfo | undefined {
    return this.list().find((item) => item.kind === 'ondevice')
  }

  private async installDevice(args: unknown): Promise<ProviderInfo> {
    const input = parse(
      z.strictObject({
        approved: z.literal(true),
        model: z.literal(DEVICE_MODEL),
        cache: z.boolean().optional()
      }),
      args
    )
    if (this.installing) throw new ProviderFault('이미 이 PC에 모델을 설치하고 있어요.')
    if (this.installedDevice()) throw new ProviderFault('이 PC의 모델은 이미 연결되어 있어요.')
    if (this.connections.size >= maxConnections)
      throw new ProviderFault('연결 수를 줄인 후 다시 시도하세요.')
    const control = (this.installing = new AbortController())
    const timeout = AbortSignal.timeout(60 * 60_000)
    const signal = AbortSignal.any([control.signal, timeout])
    try {
      await this.dependencies.device.install(
        signal,
        (value) => {
          this.progress = value
        },
        input.cache
      )
      active(signal)
      this.check()
      let name = DEVICE_NAME
      for (let suffix = 2; this.list().some((p) => p.name === name); suffix++)
        name = DEVICE_NAME + ' ' + suffix
      const item: Connection = { id: randomUUID(), name, kind: 'ondevice', model: DEVICE_MODEL }
      writeConnections(this.root, [...this.connections.values(), item])
      this.connections.set(item.id, item)
      return this.info(item)
    } catch (error) {
      if (control.signal.aborted) throw new ProviderFault('모델 설치를 취소했어요.')
      if (timeout.aborted)
        throw new ProviderFault('모델 다운로드 시간이 초과됐어요. 연결 상태를 확인해 주세요.')
      throw error
    } finally {
      this.installing = undefined
      this.progress = undefined
    }
  }

  private async onDevice(input: Generation, stop: AbortSignal, reply: Reply): Promise<void> {
    // Team work may arrive concurrently. Keep only one copy of the model in memory.
    const pending = runKeyedSerializedOperation(this.deviceQueue, 'cpu', async () => {
      active(stop)
      const files = await this.dependencies.device.verify(stop)
      active(stop)
      await this.dependencies.infer(files, input.messages, stop, reply)
    })
    let abort!: () => void
    const stopped = new Promise<never>((_, reject) => {
      abort = () => reject(cancelled())
      stop.addEventListener('abort', abort, { once: true })
    })
    try {
      await Promise.race([pending, stopped])
    } finally {
      stop.removeEventListener('abort', abort)
    }
  }

  async invoke(op: string, args?: unknown): Promise<unknown> {
    this.check()
    try {
      switch (op) {
        case 'provider:list':
          return this.list()
        case 'provider:device-status':
          return { ...this.dependencies.device.status(), progress: this.progress }
        case 'provider:install':
          return await this.installDevice(args)
        case 'provider:cancel-install':
          this.installing?.abort()
          return true
        case 'provider:clear-install':
          parse(z.strictObject({ approved: z.literal(true) }), args)
          if (this.installing || this.installedDevice())
            throw new ProviderFault('설치가 끝나면 연결 목록에서 삭제하세요.')
          this.dependencies.device.remove()
          return true
        case 'provider:storage':
          return { available: await this.dependencies.vault.available() }
        case 'provider:choose-cli':
          return await this.choose(args)
        case 'provider:save':
          return await this.save(parse(draftSchema, args))
        case 'provider:remove': {
          const item = this.get(parse(byId, args).id)
          if (item.kind === 'ondevice') {
            if (this.deviceQueue.size || [...this.running.values()].includes(item.id))
              throw new ProviderFault('이 PC에서 진행 중인 답변이나 연결 확인을 먼저 마쳐 주세요.')
            this.dependencies.device.remove()
          }
          writeConnections(
            this.root,
            [...this.connections.values()].filter((p) => p.id !== item.id)
          )
          this.connections.delete(item.id)
          this.secrets.delete(item.id)
          this.stop(item.id)
          return true
        }
        case 'provider:models': {
          const draft = parse(draftSchema, args)
          const item = this.httpDraft(draft, this.prior(draft), false)
          return await this.run(item.id, 20_000, async (signal) =>
            listModels(item, draft.apiKey || (await this.key(item)), signal)
          )
        }
        case 'provider:test': {
          const item = this.get(parse(byId, args).id)
          return await this.run(
            item.id,
            item.kind === 'ondevice' ? 120_000 : 30_000,
            async (signal) => {
              if (item.kind === 'ondevice') {
                await this.dependencies.device.verify(signal)
                return '이 PC의 모델과 실행 파일을 확인했어요. 캐릭터를 선택해 대화를 시작하세요.'
              }
              if (item.kind === 'acp') {
                await acp(item, signal)
                return 'ACP 통신을 확인했어요. 로그인과 응답은 첫 대화에서 확인할 수 있어요.'
              }
              const models = await listModels(item, await this.key(item), signal)
              return models.includes(item.model)
                ? '서버의 모델 목록에서 선택한 모델을 확인했어요.'
                : '서버가 응답했지만 목록에 선택한 모델이 없어요. 모델 ID를 확인해 주세요.'
            }
          )
        }
        default:
          throw new ProviderFault('지원하지 않는 모델 연결 기능이에요.')
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw cancelled()
      throw publicError(error)
    }
  }

  async generate(
    input: Generation,
    signal: AbortSignal,
    onDelta: (text: string) => void
  ): Promise<string> {
    active(signal)
    const item = this.get(input.providerId)
    const messages = parse(messageSchema, input.messages)
    if (Buffer.byteLength(JSON.stringify(messages)) > 1024 * 1024) {
      throw new ProviderFault('보낼 대화가 너무 길어요. 새 대화에서 요청을 나눠 주세요.')
    }
    // Applications own session IDs. Do not leak a conversation identifier into HTTP or process arguments.
    return this.run(
      item.id,
      300_000,
      async (stop) => {
        const key = item.kind === 'acp' || item.kind === 'ondevice' ? '' : await this.key(item)
        const reply = new Reply(stop, onDelta, key)
        if (item.kind === 'ondevice') await this.onDevice({ ...input, messages }, stop, reply)
        else if (item.kind === 'acp') await acp(item, stop, { messages, reply })
        else await chat(item, messages, key, stop, reply)
        return reply.finish()
      },
      signal
    )
  }
}
