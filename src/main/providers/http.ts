import type { ModelMessage } from '../../shared/providers'
import { active, ProviderFault, record, type Reply } from './reply'

export interface HttpConnection {
  kind: 'ollama' | 'openai'
  endpoint: string
  model: string
}

const badAddress = '연결 주소를 확인해 주세요. 아이디, 비밀번호, 키, 쿼리는 주소에 넣을 수 없어요.'
const malformed = '모델의 응답 형식을 읽지 못했어요. 연결 방식과 주소를 확인해 주세요.'
const incomplete = '응답이 끝나기 전에 연결이 끊겼어요. 다시 시도해 주세요.'
const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]'])
const maxEvent = 2 * 1024 * 1024

export function canonicalEndpoint(kind: HttpConnection['kind'], input: string): string {
  if (
    input.length > 512 ||
    !/^https?:\/\/[a-z0-9.[\]:-]+(?:\/[a-z0-9./_~-]*)?$/i.test(input) ||
    /\/\.{1,2}(?:\/|$)|\/(?:sk-|ghp_|AIza)/i.test(input)
  ) {
    throw new ProviderFault(badAddress)
  }
  const url = URL.parse(input)
  if (!url || url.username || url.password || !url.hostname || url.port === '0') {
    throw new ProviderFault(badAddress)
  }
  const local = localHosts.has(url.hostname)
  if (kind === 'ollama' && !local) {
    throw new ProviderFault(
      'Ollama는 이 컴퓨터의 주소만 지원해요. 예를 들어 http://127.0.0.1:11434를 사용하세요.'
    )
  }
  if (!local && url.protocol !== 'https:')
    throw new ProviderFault('외부 서버는 HTTPS 주소가 필요해요.')
  let path = url.pathname.replace(/\/+$/, '')
  if (kind === 'ollama') path = path.replace(/\/api(?:\/(?:chat|tags))?$/, '')
  else path = path.replace(/\/(?:chat\/completions|models)$/, '')
  return url.origin + path
}

export function localEndpoint(endpoint: string): boolean {
  return localHosts.has(new URL(endpoint).hostname)
}

function httpFault(code: number): ProviderFault {
  const message =
    code === 401 || code === 403
      ? 'API 키와 모델 사용 권한을 확인해 주세요.'
      : code === 404
        ? '주소 또는 모델을 찾지 못했어요. 서버가 모델 목록 조회를 지원하지 않으면 모델 ID를 직접 입력하세요.'
        : code === 429
          ? '요청 한도에 도달했어요. 사용량과 한도를 확인해 주세요.'
          : code === 400
            ? '요청을 거절했어요. 모델 이름과 대화 길이를 확인해 주세요.'
            : '서버가 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.'
  return new ProviderFault(message + ' (HTTP ' + code + ')')
}

async function request(
  config: HttpConnection,
  key: string,
  signal: AbortSignal,
  messages?: ModelMessage[]
): Promise<Response> {
  active(signal)
  const suffix =
    config.kind === 'ollama'
      ? messages
        ? '/api/chat'
        : '/api/tags'
      : messages
        ? '/chat/completions'
        : '/models'
  let response: Response
  try {
    response = await fetch(config.endpoint + suffix, {
      method: messages ? 'POST' : 'GET',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal,
      headers: {
        ...(messages && { 'Content-Type': 'application/json' }),
        ...(key && { Authorization: 'Bearer ' + key }),
        Accept: 'application/json, application/x-ndjson, text/event-stream'
      },
      body: messages ? JSON.stringify({ model: config.model, messages, stream: true }) : undefined
    })
  } catch {
    active(signal)
    throw new ProviderFault(
      config.kind === 'ollama'
        ? '이 컴퓨터의 Ollama에 연결할 수 없어요. Ollama 실행 상태와 포트를 확인해 주세요.'
        : '서버에 연결할 수 없어요. 주소와 인증서를 확인해 주세요. 다른 주소로 이동하는 요청은 차단돼요.'
    )
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => {})
    throw httpFault(response.status)
  }
  return response
}

function decode(text: string): Record<string, unknown> {
  try {
    const value = record(JSON.parse(text))
    if (!Object.keys(value).length) throw new Error()
    return value
  } catch {
    throw new ProviderFault(malformed)
  }
}

/** Bound decompressed bytes too. Keep a split UTF-8 code point across network packets. */
async function* chunks(
  response: Response,
  signal: AbortSignal,
  limit: number
): AsyncGenerator<string> {
  if (!response.body) throw new ProviderFault(incomplete)
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  try {
    for (;;) {
      active(signal)
      const { value, done } = await reader.read()
      if (done) break
      limit -= value.byteLength
      if (limit < 0) throw new ProviderFault('서버 응답이 제한 크기를 초과했어요.')
      yield decoder.decode(value, { stream: true })
    }
    const tail = decoder.decode()
    if (tail) yield tail
  } catch (error) {
    active(signal)
    if (error instanceof ProviderFault) throw error
    throw new ProviderFault(incomplete)
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export function validModel(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 256 &&
    !/[\s\p{Cc}\p{Cf}]/u.test(value)
  )
}

function cloudModel(name: string): boolean {
  return /(?:^|[-:])cloud(?:$|[-:])/i.test(name)
}

export function checkLocalModel(name: string): void {
  if (cloudModel(name))
    throw new ProviderFault('로컬 Ollama에서는 클라우드 모델을 선택할 수 없어요.')
}

export async function listModels(
  config: HttpConnection,
  key: string,
  signal: AbortSignal
): Promise<string[]> {
  const response = await request(config, key, signal)
  let body = ''
  for await (const text of chunks(response, signal, 4 * 1024 * 1024)) body += text
  const data = decode(body)
  const ollama = config.kind === 'ollama'
  const items = ollama ? data.models : data.data
  if (!Array.isArray(items)) throw new ProviderFault(malformed)
  const names = new Set<string>()
  for (const value of items) {
    const item = record(value)
    const id = ollama ? (item.name ?? item.model) : item.id
    if (!validModel(id) || (key && id.includes(key))) continue
    if (ollama && (cloudModel(id) || item.remote_model || item.remote_host)) continue
    names.add(id)
    if (names.size === 1000) break
  }
  return [...names].sort()
}

async function* events(
  response: Response,
  signal: AbortSignal,
  ollama: boolean
): AsyncGenerator<string> {
  let tail = ''
  let event = ''
  // Some compatible servers ignore stream:true and return a single JSON response.
  const json = !ollama && response.headers.get('content-type')?.includes('application/json')
  for await (const text of chunks(response, signal, 16 * 1024 * 1024)) {
    tail += text
    if (!json) {
      const lines = tail.split('\n')
      tail = lines.pop() ?? ''
      for (const raw of lines) {
        const line = raw.trimEnd()
        if (line.length > maxEvent) throw new ProviderFault(malformed)
        if (ollama) {
          if (line) yield line
        } else if (line === '') {
          if (event) yield event.trim()
          event = ''
        } else if (line.startsWith('data:')) {
          event += line.slice(5).trimStart() + '\n'
          if (event.length > maxEvent) throw new ProviderFault(malformed)
        } else if (line.startsWith('{')) {
          yield line
        }
      }
    }
    if (tail.length > maxEvent) throw new ProviderFault(malformed)
  }
  if (json || ollama || tail.startsWith('{')) {
    if (tail.trim()) yield tail.trim()
  } else {
    if (tail.startsWith('data:')) event += tail.slice(5)
    if (event.trim()) yield event.trim()
  }
}

export async function chat(
  config: HttpConnection,
  messages: ModelMessage[],
  key: string,
  signal: AbortSignal,
  reply: Reply
): Promise<void> {
  const response = await request(config, key, signal, messages)
  const ollama = config.kind === 'ollama'
  for await (const raw of events(response, signal, ollama)) {
    active(signal)
    if (!ollama && raw === '[DONE]') return
    const item = decode(raw)
    if (item.error != null)
      throw new ProviderFault('모델이 요청을 처리하지 못했어요. 모델과 서버 상태를 확인해 주세요.')
    const choices = item.choices
    if (!ollama && !Array.isArray(choices)) throw new ProviderFault(malformed)
    const first = Array.isArray(choices)
      ? record(choices.find((c) => (record(c).index ?? 0) === 0))
      : {}
    const message = record(ollama ? item.message : (first.delta ?? first.message))
    if (message.tool_calls != null || message.function_call != null) {
      throw new ProviderFault(
        '연결된 모델이 별도 도구 호출을 요청했어요. 이 연결은 텍스트 응답만 받아요.'
      )
    }
    if (typeof message.content === 'string') reply.append(message.content)
    const reason = ollama ? item.done_reason : first.finish_reason
    if (reason && reason !== 'stop') {
      throw new ProviderFault(
        reason === 'length'
          ? '모델의 출력 한도에 도달했어요. 요청을 나눠 주세요.'
          : '모델이 답변을 완료하지 못했어요.'
      )
    }
    if (ollama ? item.done === true : reason === 'stop' || first.message != null) return
  }
  throw new ProviderFault(incomplete)
}
