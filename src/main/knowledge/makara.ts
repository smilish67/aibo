import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  WIKI_EDIT_LIMIT,
  type ConnectedWiki,
  type WikiCard,
  type WikiConnection,
  type WikiDocument,
  type WikiList,
  type WikiReview,
  type WikiSource
} from '../../shared/knowledge'
import { sliceAtCodeUnitLimit as clip } from '../../shared/text/surrogate-safe-text-slice'
import { excerptOf } from './local'
import {
  callMakara,
  loadCredential,
  MakaraFailure,
  uncertain,
  type MakaraRuntime
} from './transport'

const id = z.string().uuid()
const scope = z
  .string()
  .max(220)
  .regex(/^(?:me|projects\/[a-zA-Z0-9_-]+)$/)
const key = z
  .string()
  .max(210)
  .regex(/^(?:knowledge\/)?[a-zA-Z0-9_-]+$/)
const version = z.string().regex(/^[0-9a-f]{64}$/)
const field = z
  .string()
  .max(128)
  .refine((str) => !/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/u.test(str))
const date = field.nullish()
const status = z.object({
  ready: z.literal(true),
  identity: field,
  provider: field,
  scopes: z.array(scope).max(3000),
  memory_enabled: z.boolean()
})
const wikiDoc = z.object({
  scope,
  key,
  version,
  authority: z.literal('canonical_markdown'),
  body: z.string().max(2 * 1024 * 1024),
  stale: z.boolean(),
  corrections: z.array(z.unknown()),
  modified_at: date,
  body_truncated: z.boolean().optional(),
  metadata: z.object({
    kind: z.enum(['fact', 'interest', 'goal', 'inference', 'state', 'decision', 'preference']),
    confirmation: z.enum(['observed', 'user_confirmed', 'unverified']),
    sources: z.array(id).max(2000),
    reason: z.string().max(16000).optional(),
    occurred_at: date,
    uttered_at: date,
    recorded_at: date,
    proposal_id: id.optional()
  })
})
const source = z.object({
  id,
  scope,
  text: z.string(),
  recorded_at: date,
  occurred_at: date,
  uttered_at: date,
  memory_retired: z.unknown().optional()
})
const searchResult = z.object({ documents: z.array(wikiDoc).max(100), truncated: z.boolean() })
const applied = z.object({
  applied: z.literal(true),
  id,
  version,
  queued: z.literal(false).optional()
})

const request = z.object({ sessionId: id })
const docRef = request.extend({ key })
const revision = docRef.extend({ version })
const validateText = (n: number) =>
  z
    .string()
    .max(n)
    .refine((s) => !!s.trim() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff]/u.test(s))
const proposal = revision
  .extend({ body: validateText(WIKI_EDIT_LIMIT), reason: validateText(500) })
  .strict()
const approved = request.extend({ reviewId: id, approved: z.literal(true) }).strict()
const conflict = '다른 곳에서 내용이 바뀌었어요. 내 원고를 복사한 뒤 최신 문서를 다시 열어 주세요.'
const inactive = 'Makara 연결이나 조회 범위가 변경됐어요. 연결 상태를 확인해 주세요.'
const corrected = '정정된 출처가 있는 문서예요. Makara에서 정정 내용을 확인해 주세요.'
const malformed = '지원하는 Makara 응답 형식인지 확인해 주세요.'
function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const parsed = schema.safeParse(data)
  if (!parsed.success) throw Error(malformed)
  return parsed.data
}

type RawDoc = z.infer<typeof wikiDoc>
function card(doc: RawDoc): WikiCard {
  const first = doc.body.trimStart().split('\n', 1)[0]
  const title = /^#{1,6}\s+/.test(first) ? clip(first.replace(/^#{1,6}\s+/, ''), 130) : doc.key
  return {
    scope: doc.scope,
    key: doc.key,
    title,
    excerpt: excerptOf(doc.body.slice(0, 900)),
    modified: doc.modified_at ?? '',
    kind: doc.metadata.kind,
    confirmation: doc.metadata.confirmation,
    stale: doc.stale,
    corrected: doc.corrections.length > 0,
    truncated: !!doc.body_truncated
  }
}
function document(doc: RawDoc): WikiDocument {
  const meta = doc.metadata
  return {
    ...card(doc),
    version: doc.version,
    body: doc.body,
    sources: meta.sources,
    reason: meta.reason ?? '',
    occurred: meta.occurred_at ?? '',
    uttered: meta.uttered_at ?? '',
    recorded: meta.recorded_at ?? ''
  }
}
type Session = {
  info: ConnectedWiki
  token: string
  control: AbortController
  proposal?: { view: WikiReview; expires: number }
  submitting: boolean
}

/** The Makara service owns all permissions, records and provider policies. */
export class Makara {
  private session?: Session
  private opening?: AbortController
  constructor(private readonly runtime: MakaraRuntime) {}

  disconnect() {
    this.opening?.abort()
    this.opening = undefined
    if (this.session) {
      this.session.control.abort()
      this.session.token = ''
      this.session.proposal = undefined
      this.session = undefined
    }
  }

  private info(): WikiConnection {
    return this.session ? structuredClone(this.session.info) : { connected: false }
  }
  private current(sessionId: string, scoped = true): Session {
    const session = this.session
    if (!session || session.info.sessionId !== sessionId || (scoped && !session.info.scope))
      throw Error(inactive)
    return session
  }

  private async connect(data: unknown): Promise<WikiConnection> {
    z.object({ approved: z.literal(true) })
      .strict()
      .parse(data)
    if (this.opening || this.session) throw Error('현재 Makara 연결을 먼저 끊어 주세요.')
    const control = new AbortController()
    this.opening = control
    try {
      const selected = await this.runtime.chooseTokenFile().catch(() => {
        throw Error('인증 파일 선택 창을 열 수 없어요.')
      })
      if (!selected) return this.info()
      if (control.signal.aborted) throw Error(inactive)
      const token = await loadCredential(selected)
      const state = parse(
        status,
        await callMakara(this.runtime, control.signal, token, 'status', {})
      )
      if (control.signal.aborted) throw Error(inactive)
      if (!state.identity || !state.provider || state.identity.toLowerCase() === 'owner')
        throw Error('소유자 계정 대신 접근 범위가 제한된 전용 연결을 선택해 주세요.')
      this.session = {
        control,
        token,
        submitting: false,
        info: {
          connected: true,
          sessionId: randomUUID(),
          identity: state.identity,
          provider: state.provider,
          scopes: state.scopes,
          scope: '',
          allowEdit: false,
          memoryEnabled: state.memory_enabled
        }
      }
      return this.info()
    } finally {
      if (this.opening === control) this.opening = undefined
    }
  }

  private async call(session: Session, action: Parameters<typeof callMakara>[3], data: object) {
    try {
      const result = await callMakara(
        this.runtime,
        session.control.signal,
        session.token,
        action,
        data
      )
      if (this.session !== session) throw Error(action === 'propose' ? uncertain : inactive)
      return result
    } catch (error) {
      if (this.session === session && error instanceof MakaraFailure && error.status === 401)
        this.disconnect()
      throw error
    }
  }

  private async verify(session: Session, target: string) {
    const state = parse(status, await this.call(session, 'status', {}))
    if (
      state.identity !== session.info.identity ||
      state.provider !== session.info.provider ||
      !state.scopes.includes(target)
    ) {
      this.disconnect()
      throw Error(inactive)
    }
    return state
  }

  private async permissions(input: unknown) {
    const options = request
      .extend({ scope, allowEdit: z.boolean(), approved: z.literal(true) })
      .strict()
      .parse(input)
    const current = this.current(options.sessionId, false)
    if (current.submitting) throw Error('문서 수정이 끝난 뒤 변경해 주세요.')
    if (!current.info.scopes.includes(options.scope))
      throw Error('이 연결에 허용된 범위를 선택해 주세요.')
    const state = await this.verify(current, options.scope)
    if (this.session !== current || current.submitting) throw Error(inactive)
    current.control.abort()
    this.session = {
      control: new AbortController(),
      token: current.token,
      submitting: false,
      info: {
        ...current.info,
        sessionId: randomUUID(),
        scope: options.scope,
        allowEdit: options.allowEdit,
        scopes: state.scopes,
        memoryEnabled: state.memory_enabled
      }
    }
    current.token = ''
    current.proposal = undefined
    return this.info()
  }

  private async search(input: unknown): Promise<WikiList> {
    const req = request
      .extend({ query: z.string().trim().max(500) })
      .strict()
      .parse(input)
    const session = this.current(req.sessionId)
    const result = parse(
      searchResult,
      await this.call(session, 'search', {
        scopes: [session.info.scope],
        query: req.query,
        limit: 100,
        max_chars: 100000
      })
    )
    if (result.documents.some((doc) => doc.scope !== session.info.scope)) throw Error(inactive)
    return {
      items: result.documents.filter((doc) => !doc.corrections.length).map(card),
      truncated: result.truncated
    }
  }

  private async read(session: Session, key: string, version?: string) {
    const doc = parse(wikiDoc, await this.call(session, 'read', { scope: session.info.scope, key }))
    if (doc.scope !== session.info.scope || doc.key !== key) throw Error(inactive)
    if (doc.corrections.length) throw Error(corrected)
    if (doc.body_truncated)
      throw Error('본문 전체를 읽지 못했어요. Makara에서 원문을 확인해 주세요.')
    if (version && doc.version !== version) throw Error(conflict)
    return doc
  }

  private async inspect(input: unknown): Promise<WikiSource> {
    const req = revision.extend({ id }).strict().parse(input)
    const session = this.current(req.sessionId)
    const doc = await this.read(session, req.key, req.version)
    if (!doc.metadata.sources.includes(req.id))
      throw Error('이 문서에 등록된 출처만 확인할 수 있어요.')
    const result = parse(source, await this.call(session, 'inspect-source', { id: req.id }))
    if (result.scope !== doc.scope || result.id !== req.id) throw Error(inactive)
    if (result.memory_retired) throw Error(corrected)
    return {
      id: req.id,
      text: clip(result.text, 60000),
      truncated: result.text.length > 60000,
      recorded: result.recorded_at ?? '',
      occurred: result.occurred_at ?? '',
      uttered: result.uttered_at ?? ''
    }
  }

  private editor(sessionId: string) {
    const session = this.current(sessionId)
    if (!session.info.allowEdit)
      throw Error('설정에서 이 범위의 기존 위키 문서 수정을 허용해 주세요.')
    if (session.submitting) throw Error('이미 수정 요청을 처리하고 있어요.')
    return session
  }

  private async prepare(input: unknown): Promise<WikiReview> {
    const req = proposal.parse(input)
    const session = this.editor(req.sessionId)
    const before = document(await this.read(session, req.key, req.version))
    if (!before.sources.length || before.body.length > WIKI_EDIT_LIMIT)
      throw Error('출처가 있는 60,000자 이내의 문서만 수정할 수 있어요.')
    const after = req.body.replace(/\r\n?/g, '\n')
    if (before.body === after) throw Error('수정한 내용이 없어요.')
    const view = { reviewId: randomUUID(), before, after, reason: req.reason.trim() }
    session.proposal = { view, expires: Date.now() + 10 * 60_000 }
    return structuredClone(view)
  }

  private async publish(input: unknown): Promise<WikiDocument> {
    const req = approved.parse(input)
    const session = this.editor(req.sessionId)
    const prepared = session.proposal
    if (!prepared || prepared.expires < Date.now() || prepared.view.reviewId !== req.reviewId)
      throw Error('이 수정안은 만료됐어요. 변경 내용을 다시 확인해 주세요.')
    session.submitting = true
    session.proposal = undefined
    try {
      const { before, after, reason } = prepared.view
      await this.verify(session, before.scope)
      const latest = await this.read(session, before.key, before.version)
      if (
        latest.body !== before.body ||
        JSON.stringify(latest.metadata.sources) !== JSON.stringify(before.sources) ||
        latest.metadata.kind !== before.kind ||
        latest.metadata.confirmation !== before.confirmation
      )
        throw Error(conflict)
      const result = await this.call(session, 'propose', {
        scope: before.scope,
        key: before.key,
        body: after,
        kind: before.kind,
        confirmation: before.confirmation,
        sources: before.sources,
        base_version: before.version,
        reason,
        request_id: req.reviewId,
        occurred_at: latest.metadata.occurred_at ?? null,
        uttered_at: latest.metadata.uttered_at ?? null
      })
      const receipt = applied.safeParse(result)
      if (!receipt.success) throw Error(uncertain)
      try {
        const saved = await this.read(session, before.key)
        if (
          saved.body !== after ||
          saved.version !== receipt.data.version ||
          saved.version === before.version ||
          saved.metadata.proposal_id !== receipt.data.id ||
          saved.metadata.kind !== before.kind ||
          saved.metadata.confirmation !== before.confirmation ||
          JSON.stringify(saved.metadata.sources) !== JSON.stringify(before.sources)
        )
          throw Error(uncertain)
        return document(saved)
      } catch {
        throw Error(uncertain)
      }
    } finally {
      session.submitting = false
    }
  }

  async invoke(op: string, data: unknown): Promise<unknown> {
    switch (op) {
      case 'knowledge:status':
        return this.info()
      case 'knowledge:connect':
        return this.connect(data)
      case 'knowledge:permissions':
        return this.permissions(data)
      case 'knowledge:disconnect': {
        const req = request.strict().parse(data)
        this.current(req.sessionId, false)
        this.disconnect()
        return this.info()
      }
      case 'knowledge:wikiSearch':
        return this.search(data)
      case 'knowledge:wikiRead': {
        const req = docRef.strict().parse(data)
        return document(await this.read(this.current(req.sessionId), req.key))
      }
      case 'knowledge:wikiSource':
        return this.inspect(data)
      case 'knowledge:prepareWiki':
        return this.prepare(data)
      case 'knowledge:discardWiki': {
        const req = request.extend({ reviewId: id }).strict().parse(data)
        const session = this.current(req.sessionId)
        if (session.proposal?.view.reviewId === req.reviewId) session.proposal = undefined
        return { discarded: true }
      }
      case 'knowledge:publishWiki':
        return this.publish(data)
      default:
        throw Error('지원하지 않는 Makara 요청이에요.')
    }
  }
}
