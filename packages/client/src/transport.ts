import { observedRequest, streamInstruction, requiresOnline } from './instruction-stream.ts'
export {
  askDetail,
  askTitle,
  frame as progressFrame,
  observedRequest,
  watchInstruction,
  type InstructionProgress,
  type Delegation,
  type WorkStep
} from './instruction-stream.ts'
import {
  backoffMs,
  ClientEvent,
  Id,
  ServerEvent,
  type AiboClient,
  AssistantSubject,
  type InstructionResult
} from '@aibo/protocol'
import { language, tr } from '@aibo/words'

export class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details: Record<string, unknown> = {}
  ) {
    super(code)
  }
  /** The files it is about, a few of them, to stand behind the sentence that says what happened. */
  get files() {
    const { files } = this.details
    if (!Array.isArray(files) || !files.length) return ''
    return ` (${files.slice(0, 3).join(', ')}${files.length > 3 ? ' …' : ''})`
  }
  /** Something only the person can end stood in the way, such as a program that holds a file. */
  get theirs() {
    return ['merge_busy', 'merge_held'].includes(this.code)
  }
  /** Nothing was changed, and the same step works once what stood in the way is gone. */
  get again() {
    return this.theirs || ['merge_in_the_way', 'merge_other_branch', 'merge_failed'].includes(this.code)
  }
}
/** The way back from something that was just done. What stands in the way of it may be gone a moment
 * later, so the button for it stays then. */
export function wayBack(
  work: () => Promise<unknown>,
  notify: (text: string, act?: () => void) => void,
  failure: (error: unknown) => string,
  done?: () => void
) {
  const go = () =>
    void work().then(
      () => {
        done?.()
        notify(tr('Undone.'))
      },
      (error) => notify(failure(error), error instanceof RequestError && error.again ? go : undefined)
    )
  return go
}
function sameOrigin(path: string) {
  const url = new URL(path, location.origin)
  if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) throw Error('Invalid route')
  return url
}
/** Answers of Aibo that are still on their way to this page. */
let answers = 0
/** Somebody chose another language, here, in another window or at the PC. The page starts anew in it. */
async function follow(now: string | null) {
  if (!now || now === language()) return
  // Once for each. A page from before, kept by the phone, must not go round in circles.
  if (sessionStorage.getItem('aibo:language') === now) return
  sessionStorage.setItem('aibo:language', now)
  // Whoever asked Aibo for it hears her answer to the end.
  const speaking = () => document.documentElement.hasAttribute('data-speaking')
  for (let waited = 0; answers || (speaking() && waited < 240); waited += answers ? 0 : 1)
    await new Promise((resolve) => setTimeout(resolve, 250))
  location.reload()
}
export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (typeof init.body === 'string' && !headers.has('content-type'))
    headers.set('content-type', 'application/json')
  const response = await fetch(sameOrigin(path), {
    ...init,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error'
  })
  void follow(response.headers.get('content-language'))
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new RequestError(response.status, body?.code ?? 'request_failed', body)
  }
  if (response.status === 204 || response.headers.get('content-length') === '0') return undefined as T
  const id = headers.get('x-aibo-turn')
  if (id && response.headers.get('content-type')?.startsWith('application/x-ndjson')) {
    answers++
    try {
      return (await streamInstruction(
        response,
        id,
        (status, code) => new RequestError(status, code)
      )) as T
    } finally {
      answers--
    }
  }
  return response.json() as Promise<T>
}
export const workspacePath = (id: string) => '/api/workspaces/' + encodeURIComponent(id)
export const projectPath = (w: string, p: string) =>
  workspacePath(w) + '/projects/' + encodeURIComponent(p)
export const post = (payload: unknown = {}) => ({ method: 'POST', body: JSON.stringify(payload) })
type Instruction = {
  id: string
  projectId: string
  areaId?: string
  prompt: string
  blockIds: string[]
  subject?: AssistantSubject
}
type ReplayObserver = (
  item: Pick<Instruction, 'id' | 'projectId' | 'areaId' | 'prompt'>
) => void | (() => void)
type Pending = Instruction & { sending?: true }
type FailedInstruction = Instruction & { status: number }
const limit = 100
// Conservative offline filter only. Core remains responsible for access and approval.
const credentials = [
  /비밀\s*(?:번호|키)|암호|인증\s*(?:번호|코드|키)|토큰|일회용\s*번호|비번/u,
  /パスワード|パスコード|暗証|認証(?:番号|コード|キー)|確認コード|トークン|秘密鍵|ワンタイム|密码|口令|验证码|校验码|动态码|令牌|密钥|私钥/u,
  /password|passwd|passphrase|passcode|secret|token\b|bearer\b|authorization\b|cookie\s*[:=]|(?:api|access|private)[ _-]?key|\b(?:otp|totp|2fa|mfa)\b|-----BEGIN/iu,
  /\b(?:sk|gh[pousr]|xox[baprs])[-_][\w-]+|github_pat_|AKIA[A-Z\d]{16}|AIza[\w-]{35}|eyJ[\w-]+\.[\w-]+\./iu,
  /:\/\/[^\s/]*@|[?&#](?:code|key|auth|sig|signature|session(?:id)?|x-amz-signature)=/iu
]
const approval = [
  /git\s+push\b.*(?:--force|-f\b)|\brm\s+-\w*(?:rf|fr)|(?:프로덕션|운영|production|prod)\s*(?:서버\s*)?(?:배포|deploy)|deploy\b.*\b(?:prod|production)\b|本番.{0,16}(?:デプロイ|反映)|(?:部署|发布)到?.{0,8}生产|生产.{0,8}(?:部署|发布)/iu,
  /영구\s*삭제|permanently\s+delete|(?:메일|전체\s*공지).{0,32}(?:보내|발송|전송)|send\b.{0,32}\b(?:email|mail|announcement)|完全に(?:削除|消去)|(?:永久|彻底)删除|(?:メール|お知らせ).{0,32}(?:送|配信)|(?:发|寄).{0,32}(?:邮件|公告)|(?:邮件|公告).{0,32}发/iu,
  /(?:승인|거절)\s*(?:해|처리|요청)|^(?:승인|거절|承認|却下|拒否|批准|拒绝)|(?:承認|却下|拒否)(?:して|する|処理)|(?:批准|拒绝)(?:这|该|请求|申请)|\b(?:approve|reject)\b|\/(?:approvals|auth\/2fa)\//iu
]
function sensitive(text: string) {
  // Also check escaped URL parameters, full-width digits and spaced one-time codes.
  const normalized = text
    .replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
  const withoutIds = normalized.replace(/\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/gi, ' ')
  return (
    credentials.some((pattern) => pattern.test(normalized)) ||
    /(?:\p{Nd}[\s.-]*){6}/u.test(withoutIds) ||
    /(?:^|[^\w-])[\w-]{43}(?![\w-])/u.test(withoutIds)
  )
}
function safeId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    Id.safeParse(value).success &&
    // Fixed-format server references can contain six consecutive digits.
    (/^(?:(?:out-)?turn|companion)-[a-f0-9]{64}$/.test(value) || !sensitive(value))
  )
}
function valid(item: Pending) {
  return (
    safeId(item.id) &&
    safeId(item.projectId) &&
    (item.areaId === undefined || safeId(item.areaId)) &&
    typeof item.prompt === 'string' &&
    item.prompt.length <= 32768 &&
    !!item.prompt.trim() &&
    !item.prompt.includes('\0') &&
    !/^\d{6}$/.test(item.prompt.trim()) &&
    Array.isArray(item.blockIds) &&
    item.blockIds.length <= 256 &&
    item.blockIds.every(safeId) &&
    (item.subject === undefined ||
      (AssistantSubject.safeParse(item.subject).success &&
        (!item.blockIds.length ||
          (item.subject.kind !== 'report' && item.subject.kind !== 'document')) &&
        // Core creates posts with a fixed digest. Only a thread target may
        // carry that reference, even if its digest contains six digits.
        (safeId(item.subject.id) ||
          (item.subject.kind === 'thread' && /^post-[a-f0-9]{64}$/.test(item.subject.id)))))
  )
}
function queueable(item: Instruction) {
  return !sensitive(item.prompt) && !approval.some((pattern) => pattern.test(item.prompt))
}
function readQueue(raw: string | null): Pending[]
function readQueue(raw: string | null, failed: true): FailedInstruction[]
function readQueue(raw: string | null, failed = false) {
  if (!raw) return []
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(data)) return []
  const items = new Map<string, Pending | FailedInstruction>()
  const fields = [
    'id',
    'projectId',
    'prompt',
    'blockIds',
    'areaId',
    'subject',
    failed ? 'status' : 'sending'
  ]
  for (const item of data) {
    if (!failed && items.size === limit) break
    if (
      !item ||
      typeof item !== 'object' ||
      Object.keys(item).some((k) => !fields.includes(k)) ||
      (failed && !Number.isInteger(item.status)) ||
      ('sending' in item && item.sending !== true) ||
      !valid(item) ||
      !queueable(item)
    )
      continue
    if (!items.has(item.id)) items.set(item.id, item)
  }
  return [...items.values()]
}
function transient(error: unknown) {
  return (
    error instanceof TypeError ||
    (error instanceof RequestError && (error.status >= 500 || [408, 425, 429].includes(error.status)))
  )
}
// Web Locks coordinate tabs. In older browsers still serialize clients in this window.
const locks = new Map<string, Promise<unknown>>()
async function exclusive<T>(key: string, work: () => T | Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(key, work)
  const next = (locks.get(key) ?? Promise.resolve()).then(work, work)
  locks.set(key, next)
  try {
    return await next
  } finally {
    if (locks.get(key) === next) locks.delete(key)
  }
}

export type Region = { x: number; y: number; width: number; height: number }
export type NetState = 'connecting' | 'online' | 'offline' | 'expired'
export class WorkspaceClient implements AiboClient {
  /** The part of the canvas that is in front of the person, so that something new finds its place
   * there. */
  inView?: (projectId: string, areaId: string) => Region | undefined
  #replay?: ReplayObserver
  // A reloaded shell can answer source access requests for its own pending turns.
  // Register only after mounting. Delivery is still possible without an interactive shell.
  observeReplay(listener: ReplayObserver) {
    this.#replay = listener
    return () => {
      if (this.#replay === listener) this.#replay = undefined
    }
  }
  #listeners = new Set<(event: ServerEvent) => void>()
  #watch = new Set<() => void>()
  #socket?: WebSocket
  #timer?: ReturnType<typeof setTimeout>
  #heartbeat?: ReturnType<typeof setInterval>
  #stopped = true
  #failures = 0
  #lastReply = 0
  #session = new AbortController()
  #retry?: ReturnType<typeof setTimeout>
  #attempts = 0
  #state: NetState = 'connecting'
  #queued = 0
  #key: string
  #failed: FailedInstruction[] = []
  #retrying = new Set<string>()
  constructor(
    readonly workspaceId: string,
    readonly userId: string
  ) {
    this.#key = 'aibo:queue:' + encodeURIComponent(userId) + ':' + encodeURIComponent(workspaceId)
    try {
      this.#failed = readQueue(globalThis.sessionStorage?.getItem(this.#key + ':failed'), true)
    } catch {
      // Recovery still works in memory if tab storage is unavailable.
    }
    try {
      this.#queued = readQueue(localStorage.getItem(this.#key)).length
    } catch {
      // start() repeats the read after the interface can receive storage notices.
    }
  }
  get state() {
    return this.#state
  }
  get queued() {
    return this.#queued
  }
  get failed(): readonly FailedInstruction[] {
    return this.#failed
  }
  request = <T>(path: string, init?: RequestInit) =>
    request<T>(path, init).catch((e) => {
      if (
        e instanceof RequestError &&
        !init?.signal?.aborted &&
        e.status === 401 &&
        e.code !== 'google_reauth' &&
        !path.startsWith('/api/google/')
      ) {
        this.stop()
        this.#status('expired')
      }
      throw e
    })
  watch = (fn: () => void) => {
    this.#watch.add(fn)
    return () => {
      this.#watch.delete(fn)
    }
  }
  subscribe = (fn: (event: ServerEvent) => void) => {
    this.#listeners.add(fn)
    return () => {
      this.#listeners.delete(fn)
    }
  }
  #status(s: NetState) {
    this.#state = s
    for (const fn of this.#watch) fn()
  }
  #schedule() {
    if (this.#stopped) return
    this.#resetRetry()
    this.#status('offline')
    clearTimeout(this.#timer)
    this.#timer = setTimeout(this.#open, backoffMs[Math.min(this.#failures++, backoffMs.length - 1)])
  }
  #open = () => {
    if (this.#stopped || this.#socket) return
    clearTimeout(this.#timer)
    const url = sameOrigin('/api/ws?workspaceId=' + encodeURIComponent(this.workspaceId))
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = (this.#socket = new WebSocket(url))
    this.#lastReply = Date.now()
    this.#heartbeat = setInterval(() => {
      if (Date.now() - this.#lastReply > 35000) {
        ws.close()
        return
      }
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ws:ping' }))
    }, 15000)
    ws.onmessage = ({ data }) => {
      if (ws !== this.#socket || ws.readyState !== WebSocket.OPEN) return
      let payload: unknown
      try {
        payload = JSON.parse(data)
      } catch {
        return
      }
      const validated = ServerEvent.safeParse(payload)
      if (!validated.success) return
      this.#lastReply = Date.now()
      const event = validated.data
      if (event.type === 'aibo:reply' && event.requestId && this.state === 'online') {
        const matches = (item: Instruction) =>
          item.id === event.requestId &&
          item.projectId === event.projectId &&
          (item.areaId ?? 'main') === (event.areaId ?? 'main')
        if (this.#failed.some(matches)) this.dismissFailed(event.requestId)
        // The socket can acknowledge a committed POST before its HTTP response is lost.
        if (this.queued)
          void this.#edit((items) => {
            const index = items.findIndex(matches)
            if (index !== -1) items.splice(index, 1)
          }).catch(() => this.#storageFailure())
      }
      if (event.type === 'ws:ready') {
        if (event.userId !== this.userId || event.workspaceId !== this.workspaceId) {
          this.stop()
          this.#status('expired')
          return
        }
        if (this.state === 'online') return
        this.#failures = 0
        this.#status('online')
        void this.#flush()
      }
      for (const fn of this.#listeners) fn(event)
    }
    ws.onclose = ({ code }) => {
      if (ws !== this.#socket) return
      this.#socket = undefined
      clearInterval(this.#heartbeat)
      if ([1008, 4001, 4401].includes(code)) {
        this.stop()
        this.#status('expired')
        return
      }
      this.#schedule()
    }
  }
  #offline = () => {
    this.#resetRetry()
    this.#socket?.close()
    this.#status('offline')
  }
  start() {
    if (!this.#stopped) return
    if (this.#session.signal.aborted) this.#session = new AbortController()
    this.#stopped = false
    this.#status('connecting')
    window.addEventListener('online', this.#open)
    window.addEventListener('offline', this.#offline)
    window.addEventListener('storage', this.#storage)
    // Remove invalid legacy entries even if we remain offline.
    void this.#edit().catch(() => this.#storageFailure())
    this.#open()
  }
  stop() {
    this.#stopped = true
    this.#session.abort()
    this.#resetRetry()
    window.removeEventListener('online', this.#open)
    window.removeEventListener('offline', this.#offline)
    window.removeEventListener('storage', this.#storage)
    clearTimeout(this.#timer)
    clearInterval(this.#heartbeat)
    const socket = this.#socket
    this.#socket = undefined
    socket?.close()
  }
  send(event: ClientEvent) {
    if (this.#socket?.readyState !== WebSocket.OPEN) throw new RequestError(0, 'offline')
    this.#socket.send(JSON.stringify(ClientEvent.parse(event)))
  }
  #notice(label: string) {
    if (this.#stopped) return
    for (const fn of this.#listeners) fn({ type: 'auth:notice', label })
  }
  #count(count: number) {
    if (count === this.#queued) return
    this.#queued = count
    this.#status(this.state)
  }
  #storage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== this.#key) return
    try {
      const count = readQueue(localStorage.getItem(this.#key)).length
      const added = count > this.queued
      this.#count(count)
      if (added && this.state === 'online') void this.#flush()
    } catch {
      this.#storageFailure()
    }
  }
  #storageFailure() {
    this.#notice(
      tr("Can't save the queue. Check the storage space of this device and the browser's permissions.")
    )
  }
  // Failed sends belong to this tab, separate from the shared automatic replay queue.
  #saveFailed(items: FailedInstruction[]) {
    this.#failed = items
    try {
      const key = this.#key + ':failed'
      if (items.length) globalThis.sessionStorage?.setItem(key, JSON.stringify(items))
      else globalThis.sessionStorage?.removeItem(key)
    } catch {
      this.#notice(tr("Couldn't record that sending failed. Check it before you reload."))
    }
    for (const fn of this.#watch) fn()
  }
  dismissFailed(id: string) {
    if (this.#failed.some((item) => item.id === id))
      this.#saveFailed(this.#failed.filter((item) => item.id !== id))
  }
  // Explicit recovery is a single attempt, even if another send is queued or connectivity drops.
  async retryFailed(id: string) {
    const item = this.#failed.find((entry) => entry.id === id)
    const signal = this.#session.signal
    if (!item || this.#retrying.has(id) || signal.aborted || this.state !== 'online')
      throw new RequestError(409, 'cannot_retry')
    this.#retrying.add(id)
    try {
      await this.#profile(signal)
      if (this.state !== 'online' || !this.#failed.includes(item))
        throw new RequestError(0, 'cannot_retry')
      const result = await this.#deliver(item, signal)
      this.dismissFailed(id)
      return result
    } catch (error) {
      if (!signal.aborted && this.#failed.includes(item)) {
        const status = error instanceof RequestError ? error.status : 0
        this.#saveFailed(this.#failed.map((entry) => (entry === item ? { ...entry, status } : entry)))
      }
      throw error
    } finally {
      this.#retrying.delete(id)
    }
  }
  // Always edit the latest snapshot. Never hold this short lock across an HTTP request.
  #edit<T = void>(change?: (items: Pending[]) => T) {
    return exclusive(this.#key, () => {
      const raw = localStorage.getItem(this.#key)
      const items = readQueue(raw)
      const result = change?.(items)
      const value = items.length ? JSON.stringify(items) : null
      if (raw !== value) {
        if (value === null) localStorage.removeItem(this.#key)
        else localStorage.setItem(this.#key, value)
      }
      this.#count(items.length)
      return result
    })
  }
  #resetRetry() {
    clearTimeout(this.#retry)
    this.#retry = undefined
    this.#attempts = 0
  }
  #later() {
    if (this.#retry || this.#stopped || this.state !== 'online') return
    const delay = backoffMs[this.#attempts++]
    if (delay === undefined) {
      this.#notice(tr("Couldn't send it. It is kept and goes out when the connection is back."))
      return
    }
    this.#retry = setTimeout(() => {
      this.#retry = undefined
      void this.#flush()
    }, delay)
  }
  // Only explicit assistant instructions are queued, never API calls, approvals, or codes.
  async instruct(
    projectId: string,
    prompt: string,
    blockIds: string[] = [],
    areaId?: string,
    requestId: string = crypto.randomUUID(),
    subject?: AssistantSubject
  ) {
    const signal = this.#session.signal
    if (signal.aborted || this.state === 'expired') throw new RequestError(409, 'cannot_queue')
    if (typeof prompt !== 'string' || !Array.isArray(blockIds))
      throw new RequestError(400, 'invalid_instruction')
    const item = {
      id: requestId,
      projectId,
      ...(areaId && areaId !== 'main' ? { areaId } : {}),
      prompt: prompt.trim(),
      blockIds: [...blockIds],
      ...(subject ? { subject: AssistantSubject.parse(subject) } : {})
    }
    if (projectId === '') {
      if (subject || blockIds.length || areaId || !valid({ ...item, projectId: 'workspace' }))
        throw new RequestError(400, 'invalid_instruction')
      await this.#profile(signal)
      signal.throwIfAborted()
      return this.request<InstructionResult & { queued?: false }>(
        workspacePath(this.workspaceId) + '/instructions',
        { ...observedRequest(item.id, { id: item.id, prompt: item.prompt }), signal }
      )
    }
    if (!valid(item)) throw new RequestError(400, 'invalid_instruction')
    const immediate = this.state === 'online' && !this.queued
    if (immediate) {
      try {
        await this.#profile(signal)
        return await this.#deliver(item, signal)
      } catch (error) {
        if (!transient(error)) throw error
      }
    }
    if (signal.aborted || requiresOnline(item.id) || !queueable(item))
      throw new RequestError(409, 'cannot_queue')
    try {
      await this.#edit((items) => {
        if (signal.aborted || items.length >= limit) throw new RequestError(409, 'cannot_queue')
        items.push(item)
      })
    } catch (error) {
      if (error instanceof RequestError) throw error
      this.#storageFailure()
      throw new RequestError(409, 'cannot_queue')
    }
    if (this.state === 'online' && !signal.aborted) {
      if (immediate) this.#later()
      else void this.#flush()
    }
    return { queued: true, id: item.id } as const
  }
  async #profile(signal: AbortSignal) {
    // Cookies can change in another tab while an older WebSocket is still open.
    const me = await this.request<{ user: { id: string } }>('/api/auth/me', { signal })
    signal.throwIfAborted()
    if (me?.user?.id !== this.userId) {
      this.stop()
      this.#status('expired')
      throw new RequestError(401, 'profile_changed')
    }
  }
  #deliver({ id, projectId, areaId, prompt, blockIds, subject }: Instruction, signal: AbortSignal) {
    signal.throwIfAborted()
    const inView = this.inView?.(projectId, areaId ?? 'main')
    const about = { ...(subject && { subject }), ...(inView && { inView }) }
    return this.request<InstructionResult & { queued?: false }>(
      projectPath(this.workspaceId, projectId) +
        '/instructions' +
        (areaId ? '?area=' + encodeURIComponent(areaId) : ''),
      {
        ...observedRequest(id, { id, projectId, prompt, blockIds, ...about }),
        signal
      }
    )
  }
  async #flush() {
    const signal = this.#session.signal
    const online = () => !signal.aborted && this.state === 'online' && !this.#stopped
    try {
      await exclusive(this.#key + ':replay', async () => {
        while (online() && !this.#retry && this.#attempts <= backoffMs.length) {
          const item = await this.#edit((items) => {
            const head = items[0]
            if (online() && head?.sending) items.shift()
            return head
          })
          if (!item || !online()) return
          if (item.sending) {
            // An interrupted POST or a failed acknowledgement write has an unknown outcome.
            // Do not replay it after the server's idempotency cache may have expired.
            this.#notice(
              tr(
                "Can't tell whether the earlier message arrived. Check the project before sending it again."
              )
            )
            continue
          }
          try {
            await this.#profile(signal)
          } catch {
            if (online()) this.#later()
            return
          }
          if (!online()) return
          // Persist the claim before POST. Failed writes must not leave a deliverable copy.
          const claimed = await this.#edit((items) => {
            const head = items[0]
            if (!online() || !head || head.sending || head.id !== item.id) return
            head.sending = true
            return head
          })
          if (!claimed) continue
          const { id, projectId, areaId, prompt } = claimed
          let finish: ReturnType<ReplayObserver> = undefined
          let interactive = false
          let failure: unknown
          try {
            finish = this.#replay?.({ id, projectId, areaId, prompt })
            await this.#deliver(claimed, signal)
          } catch (error) {
            interactive = requiresOnline(id)
            failure = error
          } finally {
            // A view closing after a receipt must not trigger a second POST.
            try {
              finish?.()
            } catch {}
          }
          const rejected =
            failure instanceof RequestError && failure.status !== 401 && !transient(failure)
          const keep = failure && !interactive && !rejected && (signal.aborted || transient(failure))
          const pending = await this.#edit((items) => {
            const index = items.findIndex((entry) => entry.id === item.id)
            if (index === -1) return false // Already acknowledged over the socket.
            if (keep) delete items[index].sending
            else {
              items.splice(index, 1)
              if (failure) {
                const status = failure instanceof RequestError ? failure.status : 0
                this.#saveFailed([...this.#failed, { ...item, status }])
              }
            }
            return true
          })
          if (signal.aborted) return
          if (pending && keep) {
            this.#later()
            return
          }
          this.#resetRetry()
          if (pending && failure) {
            this.#notice(
              failure instanceof RequestError && failure.status === 409
                ? tr(
                    'A waiting message clashed with an earlier request. Check the result in the project.'
                  )
                : tr("Couldn't send a waiting message. Check the project and your access.")
            )
          }
        }
      })
    } catch {
      if (!signal.aborted) this.#storageFailure()
    }
  }
}
export function instructionLabel(text: string) {
  return text
}
