import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  connectorLimits,
  modernVersion,
  type ConnectorApproval,
  type ConnectorHit
} from '../../shared/connectors'
import type { Vault } from '../providers/storage'
import {
  active,
  closed,
  ConnectorError,
  ownerKey,
  parse,
  parseInput,
  ref,
  stale,
  uid,
  uncertain
} from './checks'
import { ConnectorStore, type Entry } from './store'
import { checkArguments, parameters, validate } from './schema'
import { pin, post, type Post, type ResolveHost } from './transport'
import { RpcClient } from './rpc'

type Dependencies = {
  vault?: Vault
  post?: Post
  resolve?: ResolveHost
  now?: () => number
  timeout?: number
}
type Request = { owner: string; controller: AbortController; signal: AbortSignal; sent: boolean }
type Review = {
  summary: ConnectorApproval
  server: string
  rev: number
  tool: string
  input: Record<string, unknown>
}
type Channel = { owner: string; binding: string; rpc: RpcClient }

const confirm = z.strictObject({ ...ref, approved: z.literal(true) })
const grant = z.strictObject({ ...ref, tool: uid, enabled: z.boolean() })
const argumentSchema = z.strictObject({
  ...ref,
  tool: uid,
  json: z.string().max(connectorLimits.arguments)
})
const grantError = '도구 목록에서 이 캐릭터에게 허용할 도구를 먼저 골라 주세요.'
const changed =
  '도구나 입력 규칙이 바뀌었어요. 호출하지 않았습니다. 목록을 새로 읽고 허용할 도구를 다시 골라 주세요.'

/** Owner identity comes exclusively from the active desktop character. No background requests. */
export class Connectors {
  private storage: ConnectorStore
  private request?: Request
  private review?: Review
  private channels = new Map<string, Channel>()
  private stopped = false
  private now: () => number
  private lifetime = new AbortController()
  constructor(
    root: string,
    private options: Dependencies = {}
  ) {
    this.storage = new ConnectorStore(root, options.vault)
    this.now = options.now ?? Date.now
  }
  release() {
    this.lifetime.abort()
    this.lifetime = new AbortController()
    this.channels.clear()
    this.request = undefined
    this.review = undefined
  }
  close() {
    if (this.stopped) return
    this.release()
    this.storage.close()
    this.stopped = true
  }
  private channel(e: Entry) {
    const value = this.channels.get(e.id)
    return value?.owner === e.owner && value.binding === e.binding ? value.rpc : undefined
  }
  private publicServer(e: Entry) {
    return this.storage.info(e, !!this.channel(e))
  }
  private async connect(e: Entry, signal: AbortSignal) {
    const open = this.channel(e)
    if (open) return open
    const bearer = await this.storage.token(e)
    active(signal)
    const address = await pin(e.endpoint, signal, this.options.resolve)
    active(signal)
    const rpc = new RpcClient({
      endpoint: e.endpoint,
      address,
      bearer,
      mode: e.mode,
      post: this.options.post ?? post
    })
    await rpc.discover(signal)
    active(signal)
    this.channels.set(e.id, { owner: e.owner, binding: e.binding, rpc })
    return rpc
  }
  private async update(e: Entry, signal: AbortSignal) {
    const rpc = await this.connect(e, signal)
    try {
      const next = await rpc.list(signal)
      active(signal)
      return this.publicServer(this.storage.catalogUpdate(e, next, this.now()))
    } catch (error) {
      if (this.channel(e) === rpc) this.channels.delete(e.id)
      throw error
    }
  }
  private allowed(e: Entry, id: string) {
    const t = e.tools.find((tool) => tool.id === id)
    if (!t?.enabled || !e.version) throw new ConnectorError(grantError)
    return t
  }
  private async preview(owner: string, data: unknown, signal: AbortSignal) {
    const input = parse(argumentSchema, data)
    const e = this.storage.get(owner, input.id, input.rev)
    const t = this.allowed(e, input.tool)
    if (!this.publicServer(e).ready)
      throw new ConnectorError('설정에서 사용할 토큰을 입력해 주세요.')
    const args = parseInput(input.json)
    checkArguments(args)
    await validate(t.input, args, signal)
    active(signal)
    const summary: ConnectorApproval = {
      token: randomUUID(),
      owner,
      expires: this.now() + 120000,
      endpoint: e.endpoint,
      server: e.label,
      version: e.version!,
      credential: e.credential !== 'none',
      tool: t.name,
      json: JSON.stringify(args, null, 2),
      headers: e.version === modernVersion ? parameters(t.input, args) : {}
    }
    this.review = { server: e.id, rev: e.rev, tool: t.id, input: args, summary }
    return summary
  }
  private async commit(data: unknown, req: Request) {
    const { token } = parse(
      z.strictObject({ token: uid, approved: z.literal(true) }),
      data,
      '서버, 도구와 입력을 검토하고 승인해 주세요.'
    )
    const approval = this.review
    if (!approval || approval.summary.owner !== req.owner || approval.summary.token !== token)
      throw new ConnectorError(stale)
    this.review = undefined
    const live = () => {
      active(req.signal)
      if (this.now() >= approval.summary.expires)
        throw new ConnectorError('승인 시간이 지나 호출하지 않았어요. 다시 검토해 주세요.')
    }
    live()
    const e = this.storage.get(req.owner, approval.server, approval.rev)
    const t = this.allowed(e, approval.tool)
    const rpc = await this.connect(e, req.signal)
    let list
    try {
      list = await rpc.list(req.signal)
    } catch (error) {
      if (this.channel(e) === rpc) this.channels.delete(e.id)
      throw error
    }
    live()
    const next = list.tools.find((x) => x.name === t.name)
    if (!next || next.fingerprint !== t.fingerprint || list.version !== approval.summary.version) {
      this.storage.catalogUpdate(e, list, this.now())
      throw new ConnectorError(changed)
    }
    if (this.channel(e) !== rpc || this.storage.get(req.owner, e.id, e.rev).binding !== e.binding)
      throw new ConnectorError(stale)
    req.sent = true
    return rpc.run(t, approval.input, req.signal, e.label, this.now)
  }
  private async action(op: string, data: unknown, r: Request) {
    const { owner, signal } = r
    switch (op) {
      case 'connectors:save': {
        const e = await this.storage.save(owner, data, signal)
        this.channels.delete(e.id)
        return this.publicServer(e)
      }
      case 'connectors:grant': {
        const input = parse(grant, data)
        return this.publicServer(
          this.storage.permit(
            this.storage.get(owner, input.id, input.rev),
            input.tool,
            input.enabled
          )
        )
      }
      case 'connectors:remove':
      case 'connectors:disconnect':
      case 'connectors:discover':
      case 'connectors:refresh': {
        const { id, rev } = parse(confirm, data, '서버 주소와 요청 내용을 확인해 주세요.')
        const e = this.storage.get(owner, id, rev)
        if (op === 'connectors:remove') {
          this.storage.remove(e)
          this.channels.delete(id)
          return
        }
        if (op === 'connectors:disconnect') {
          const rpc = this.channel(e)
          this.channels.delete(id)
          if (rpc?.hasSession) {
            try {
              await rpc.disconnect(signal)
            } catch {
              throw new ConnectorError(
                '기기에서 연결을 닫았어요. 서버 세션 종료는 확인할 수 없어요.'
              )
            }
          }
          return this.publicServer(e)
        }
        return this.update(e, signal)
      }
      case 'connectors:preview':
        return this.preview(owner, data, signal)
      case 'connectors:commit':
        return this.commit(data, r)
      default:
        throw new ConnectorError('지원하지 않는 외부 도구 동작이에요.')
    }
  }
  invoke(op: 'connectors:catalog', data: unknown, owner: string): Promise<ConnectorHit[]>
  invoke(op: string, data: unknown, owner: string): Promise<unknown>
  async invoke(op: string, data: unknown, owner: string): Promise<unknown> {
    if (this.stopped) throw new ConnectorError(closed)
    parse(ownerKey, owner)
    let ticket: Request | undefined
    try {
      if (op === 'connectors:catalog') return this.storage.catalog(owner)
      if (op === 'connectors:list')
        return await this.storage.directory(
          owner,
          (id) => this.channels.get(id)?.owner === owner,
          this.lifetime.signal
        )
      if (op === 'connectors:cancel') {
        if (this.request?.owner === owner) this.request.controller.abort()
        if (this.review?.summary.owner === owner) this.review = undefined
        return
      }
      if (op === 'connectors:discard') {
        const { token } = parse(z.strictObject({ token: uid }), data)
        if (this.review?.summary.owner === owner && token === this.review.summary.token)
          this.review = undefined
        return
      }
      if (this.request)
        throw new ConnectorError('진행 중인 외부 도구 요청을 먼저 마치거나 취소해 주세요.')
      if (op !== 'connectors:commit' && this.review?.summary.owner === owner)
        this.review = undefined
      const controller = new AbortController()
      const signal = AbortSignal.any([
        controller.signal,
        this.lifetime.signal,
        AbortSignal.timeout(this.options.timeout ?? 45000)
      ])
      ticket = { owner, controller, signal, sent: false }
      this.request = ticket
      const value = await this.action(op, data, ticket)
      active(signal)
      return structuredClone(value)
    } catch (error) {
      if (ticket?.signal.aborted) {
        if (ticket.sent) throw new ConnectorError(uncertain)
        active(ticket.signal)
      }
      if (error instanceof ConnectorError) throw error
      throw new ConnectorError(
        ticket?.sent ? uncertain : '외부 도구 연결을 확인해 주세요. 요청을 마치지 못했어요.'
      )
    } finally {
      if (ticket && this.request === ticket) this.request = undefined
    }
  }
}
