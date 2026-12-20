import {
  backoffMs,
  ClientEvent,
  Id,
  ServerEvent,
  type AiboClient,
  type InstructionResult
} from '@aibo/protocol'

export class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details: Record<string, unknown> = {}
  ) {
    super(code)
  }
}
function sameOrigin(path: string) {
  const url = new URL(path, location.origin)
  if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) throw Error('Invalid route')
  return url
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
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new RequestError(response.status, body?.code ?? 'request_failed', body)
  }
  if (response.status === 204 || response.headers.get('content-length') === '0') return undefined as T
  return response.json() as Promise<T>
}
export const workspacePath = (id: string) => '/api/workspaces/' + encodeURIComponent(id)
export const projectPath = (w: string, p: string) =>
  workspacePath(w) + '/projects/' + encodeURIComponent(p)
export const post = (payload: unknown = {}) => ({ method: 'POST', body: JSON.stringify(payload) })
type Instruction = { id: string; projectId: string; areaId?: string; prompt: string; blockIds: string[] }
type Pending = Instruction & { sending?: true }
const limit = 100
// Conservative offline filter only. Core remains responsible for access and approval.
const credentials = [
  /비밀\s*(?:번호|키)|암호|인증\s*(?:번호|코드|키)|토큰|일회용\s*번호|비번/u,
  /password|passwd|passphrase|passcode|secret|token\b|bearer\b|authorization\b|cookie\s*[:=]|(?:api|access|private)[ _-]?key|\b(?:otp|totp|2fa|mfa)\b|-----BEGIN/iu,
  /\b(?:sk|gh[pousr]|xox[baprs])[-_][\w-]+|github_pat_|AKIA[A-Z\d]{16}|AIza[\w-]{35}|eyJ[\w-]+\.[\w-]+\./iu,
  /:\/\/[^\s/]*@|[?&#](?:code|key|auth|sig|signature|session(?:id)?|x-amz-signature)=/iu
]
const approval = [
  /git\s+push\b.*(?:--force|-f\b)|\brm\s+-\w*(?:rf|fr)|(?:프로덕션|운영|production|prod)\s*(?:서버\s*)?(?:배포|deploy)|deploy\b.*\b(?:prod|production)\b/iu,
  /영구\s*삭제|permanently\s+delete|(?:메일|전체\s*공지).{0,32}(?:보내|발송|전송)|send\b.{0,32}\b(?:email|mail|announcement)/iu,
  /(?:승인|거절)\s*(?:해|처리|요청)|^(?:승인|거절)|\b(?:approve|reject)\b|\/(?:approvals|auth\/2fa)\//iu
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
    (/^turn-[a-f0-9]{64}$/.test(value) || !sensitive(value))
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
    item.blockIds.every(safeId)
  )
}
function queueable(item: Instruction) {
  return !sensitive(item.prompt) && !approval.some((pattern) => pattern.test(item.prompt))
}
function readQueue(raw: string | null): Pending[] {
  if (!raw) return []
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(data)) return []
  const items = new Map<string, Pending>()
  for (const item of data) {
    if (items.size === limit) break
    if (
      !item ||
      typeof item !== 'object' ||
      Object.keys(item).some(
        (k) => !['id', 'projectId', 'prompt', 'blockIds', 'areaId', 'sending'].includes(k)
      ) ||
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

export type NetState = 'connecting' | 'online' | 'offline' | 'expired'
export class WorkspaceClient implements AiboClient {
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
  constructor(
    readonly workspaceId: string,
    readonly userId: string
  ) {
    this.#key = 'aibo:queue:' + encodeURIComponent(userId) + ':' + encodeURIComponent(workspaceId)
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
    this.#notice('대기열을 저장할 수 없습니다. 기기 저장 공간과 브라우저 권한을 확인하세요.')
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
      this.#notice('지시를 보내지 못했습니다. 대기열에 보관하고 다시 연결되면 전송합니다.')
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
    requestId: string = crypto.randomUUID()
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
      blockIds: [...blockIds]
    }
    if (projectId === '') {
      if (blockIds.length || areaId || !valid({ ...item, projectId: 'workspace' }))
        throw new RequestError(400, 'invalid_instruction')
      await this.#profile(signal)
      signal.throwIfAborted()
      return this.request<InstructionResult & { queued?: false }>(
        workspacePath(this.workspaceId) + '/instructions',
        { ...post({ id: item.id, prompt: item.prompt }), signal }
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
    if (signal.aborted || !queueable(item)) throw new RequestError(409, 'cannot_queue')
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
  #deliver({ id, projectId, areaId, prompt, blockIds }: Instruction, signal: AbortSignal) {
    signal.throwIfAborted()
    return this.request<InstructionResult & { queued?: false }>(
      projectPath(this.workspaceId, projectId) +
        '/instructions' +
        (areaId ? '?area=' + encodeURIComponent(areaId) : ''),
      { ...post({ id, projectId, prompt, blockIds }), signal }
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
              '이전 지시의 전송 결과를 확인할 수 없습니다. 다시 보내기 전에 프로젝트를 확인하세요.'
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
          let failure: unknown
          try {
            await this.#deliver(claimed, signal)
          } catch (error) {
            failure = error
          }
          const keep = failure && (signal.aborted || transient(failure))
          await this.#edit((items) => {
            const index = items.findIndex((entry) => entry.id === item.id)
            if (index === -1) return
            if (keep) delete items[index].sending
            else items.splice(index, 1)
          })
          if (signal.aborted) return
          if (keep) {
            this.#later()
            return
          }
          this.#resetRetry()
          if (failure) {
            this.#notice(
              failure instanceof RequestError && failure.status === 409
                ? '대기 중인 지시가 기존 요청과 충돌했습니다. 프로젝트에서 처리 결과를 확인하세요.'
                : '대기 중인 지시를 보내지 못했습니다. 프로젝트와 접근 권한을 확인한 뒤 다시 입력하세요.'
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
  return /^스레드 위임: [0-9a-f-]{36}$/i.test(text) ? '이 대화에서 후속 작업을 정리해 줘.' : text
}
