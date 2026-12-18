import { backoffMs, ClientEvent, ServerEvent, type AiboClient } from '@aibo/protocol'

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
type Instruction = { id: string; projectId: string; prompt: string; blockIds: string[] }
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
  #flushing = false
  #state: NetState = 'connecting'
  #queue: Instruction[] = []
  #key: string
  constructor(
    readonly workspaceId: string,
    readonly userId: string
  ) {
    this.#key = 'aibo:queue:' + userId + ':' + workspaceId
    try {
      const raw = JSON.parse(localStorage.getItem(this.#key) ?? '[]')
      if (Array.isArray(raw))
        this.#queue = raw
          .filter(
            (item) =>
              item &&
              typeof item.id === 'string' &&
              typeof item.prompt === 'string' &&
              typeof item.projectId === 'string' &&
              Array.isArray(item.blockIds)
          )
          .slice(-100)
    } catch {}
  }
  get state() {
    return this.#state
  }
  get queued() {
    return this.#queue.length
  }
  request = <T>(path: string, init?: RequestInit) =>
    request<T>(path, init).catch((e) => {
      if (
        e instanceof RequestError &&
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
      if (ws !== this.#socket) return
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
          ws.close()
          return
        }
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
        this.#status('expired')
        return
      }
      this.#schedule()
    }
  }
  #offline = () => {
    this.#socket?.close()
    this.#status('offline')
  }
  start() {
    if (!this.#stopped) return
    this.#stopped = false
    window.addEventListener('online', this.#open)
    window.addEventListener('offline', this.#offline)
    this.#open()
  }
  stop() {
    this.#stopped = true
    window.removeEventListener('online', this.#open)
    window.removeEventListener('offline', this.#offline)
    clearTimeout(this.#timer)
    clearInterval(this.#heartbeat)
    this.#socket?.close()
    this.#socket = undefined
  }
  send(event: ClientEvent) {
    if (this.#socket?.readyState !== WebSocket.OPEN) throw new RequestError(0, 'offline')
    this.#socket.send(JSON.stringify(ClientEvent.parse(event)))
  }
  #saveQueue() {
    if (!this.#queue.length) localStorage.removeItem(this.#key)
    else localStorage.setItem(this.#key, JSON.stringify(this.#queue))
    this.#status(this.state)
  }
  // Only explicit assistant instructions are queued, never API calls, approvals, or codes.
  async instruct(projectId: string, prompt: string, blockIds: string[] = []) {
    const item = { id: crypto.randomUUID(), projectId, prompt: prompt.trim(), blockIds }
    if (!item.prompt || item.prompt.length > 32768 || /^\s*\d{6}\s*$/.test(item.prompt))
      throw new RequestError(400, 'invalid_instruction')
    if (this.state === 'online') {
      try {
        return await this.#deliver(item)
      } catch (e) {
        if (!(e instanceof TypeError)) throw e
      }
    }
    if (this.state === 'expired' || this.queued >= 100 || /(?:^|\D)\d{6}(?!\d)/.test(item.prompt))
      throw new RequestError(409, 'cannot_queue')
    this.#queue.push(item)
    this.#saveQueue()
    this.#socket?.close()
    return { queued: true, id: item.id } as const
  }
  #deliver(item: Instruction) {
    return this.request<{ id: string; text: string; anchorId?: string; queued?: false }>(
      projectPath(this.workspaceId, item.projectId) + '/instructions',
      post(item)
    )
  }
  async #flush() {
    if (this.#flushing) return
    this.#flushing = true
    try {
      while (this.state === 'online' && this.#queue.length && !this.#stopped) {
        await this.#deliver(this.#queue[0]!)
        this.#queue.shift()
        this.#saveQueue()
      }
    } catch (e) {
      if (e instanceof TypeError) this.#socket?.close()
    } finally {
      this.#flushing = false
    }
  }
}
export function instructionLabel(text: string) {
  return /^스레드 위임: [0-9a-f-]{36}$/i.test(text) ? '이 대화에서 후속 작업을 정리해 줘.' : text
}
