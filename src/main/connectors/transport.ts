import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { request as plainRequest } from 'node:http'
import { request as tlsRequest } from 'node:https'
import { isPublicAddress } from '../surfaces/web/origin'
import { record } from '../../shared/connectors'
import { active, ConnectorError, invalid } from './checks'

const invalidEndpoint =
  '공개 HTTPS 주소나 이 기기의 127.0.0.1, localhost 주소를 사용하세요. 계정, 쿼리, #은 제외해 주세요.'
const timeout = '서버에서 응답을 받지 못했어요. 주소와 네트워크, 인증서를 확인해 주세요.'
const maxBytes = 4 * 1024 * 1024
const badHost =
  /(?:^|\.)(?:localhost|local|test|example|invalid|internal|intranet|corp|lan|home|arpa|onion|alt|localdomain|nip\.io|sslip\.io)$/i

/** Only URLs entered as server settings are accepted. A DNS answer cannot opt into loopback. */
export function endpoint(raw: string): string {
  const fail = new ConnectorError(invalidEndpoint)
  const m = raw.match(/^(https?):\/\/([a-z0-9.-]+)(?::([1-9]\d{0,4}))?(\/[a-z0-9/._~+%-]*)?$/i)
  if (!m || raw.length > 1024 || /[\s\\]/.test(raw)) throw fail
  let url: URL
  try {
    url = new URL(raw)
    const path = decodeURIComponent(url.pathname)
    if (
      /[\p{Cc}\p{Cf}\s\\@?%#:]/u.test(path) ||
      url.pathname !== (m[4] || '/') ||
      /%2f/i.test(url.pathname)
    )
      throw fail
  } catch {
    throw fail
  }
  const host = url.hostname
  if (host !== m[2].toLowerCase() || url.username || url.password || url.search || url.hash)
    throw fail
  if (host === '127.0.0.1' || host === 'localhost') return url.href
  if (
    url.protocol !== 'https:' ||
    badHost.test(host) ||
    isIP(host) ||
    host.length > 253 ||
    !host.includes('.') ||
    !/[a-z]/.test(host.split('.').at(-1)!) ||
    host.split('.').some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
  )
    throw fail
  return url.href
}

export type ResolveHost = (host: string) => Promise<string[]>
const resolveSystem: ResolveHost = async (host) =>
  (await lookup(host, { all: true })).map((ip) => ip.address)
export async function pin(
  endpointUrl: string,
  signal: AbortSignal,
  resolve: ResolveHost = resolveSystem
) {
  active(signal)
  const url = new URL(endpoint(endpointUrl))
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return '127.0.0.1'
  let abort: (() => void) | undefined
  const stopped = new Promise<never>((_, reject) => {
    abort = () => reject(new ConnectorError('서버 주소 확인을 중단했어요.'))
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    const answers = await Promise.race([resolve(url.hostname), stopped])
    active(signal)
    if (!answers.length || answers.some((ip) => !isPublicAddress(ip)))
      throw new ConnectorError(
        '공개 인터넷 주소만 연결할 수 있어요. 내부 주소가 포함되어 중단했어요.'
      )
    return answers.find((ip) => isIP(ip) === 4) ?? answers[0]
  } catch (e) {
    if (e instanceof ConnectorError) throw e
    throw new ConnectorError(timeout)
  } finally {
    if (abort) signal.removeEventListener('abort', abort)
  }
}

export type Wire = {
  endpoint: string
  address: string
  message?: Record<string, unknown>
  headers: Record<string, string>
  signal: AbortSignal
}
export type Answer = { status: number; value?: unknown; session?: string }
export type Post = (wire: Wire) => Promise<Answer>
export function statusError(code: number) {
  if (code >= 300 && code < 400)
    return new ConnectorError('서버 이동 요청을 차단했어요. 실제 MCP 주소를 직접 등록해 주세요.')
  if (code === 401 || code === 403)
    return new ConnectorError('이 서버의 접근 권한이나 Bearer 토큰을 확인해 주세요.')
  if (code === 429)
    return new ConnectorError('서버 요청 한도를 넘겼어요. 잠시 뒤에 다시 시도해 주세요.')
  if (code === 404)
    return new ConnectorError(
      'MCP 주소를 찾을 수 없거나 세션이 만료됐어요. 주소를 확인하고 도구 목록을 새로 읽어 주세요.'
    )
  return new ConnectorError('MCP 서버가 요청을 받지 않았어요. 응답 코드 ' + code)
}

function decodeJson(text: string) {
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new ConnectorError(invalid)
  }
}

/** Standalone stream reader, no EventSource auto-reconnect or server-supplied URLs. */
class Events {
  private line = ''
  private data: string[] = []
  private afterCR = false
  private count = 0
  feed(chunk: string, finish = false) {
    let start = 0
    for (let i = 0; i < chunk.length; i++) {
      const char = chunk[i]
      if (char === '\n' && this.afterCR) {
        this.afterCR = false
        start = i + 1
        continue
      }
      this.afterCR = char === '\r'
      if (!this.afterCR && char !== '\n') continue
      const line = this.line + chunk.slice(start, i)
      this.line = ''
      start = i + 1
      if (line === '') {
        const result = this.event()
        if (result !== undefined) return result
      } else this.collect(line)
    }
    this.line += chunk.slice(start)
    if (finish) {
      this.collect(this.line)
      return this.event()
    }
  }
  private collect(line: string) {
    if (line.startsWith('data:')) this.data.push(line.slice(5).replace(/^ /, ''))
    if (this.data.length > 16000) throw new ConnectorError(invalid)
  }
  private event() {
    if (!this.data.length) return
    if (++this.count > 1024) throw new ConnectorError(invalid)
    const text = this.data.join('\n')
    this.data = []
    if (!text.trim()) return
    const v = decodeJson(text)
    if (!record(v) || v.jsonrpc !== '2.0') throw new ConnectorError(invalid)
    if (
      !Object.hasOwn(v, 'id') &&
      typeof v.method === 'string' &&
      v.method.startsWith('notifications/')
    ) {
      if (v.method === 'notifications/tools/list_changed')
        throw new ConnectorError('조회 중 도구 목록이 바뀌었어요. 목록을 다시 읽어 주세요.')
      return
    }
    return v
  }
}

export const post: Post = async ({ endpoint: endpointUrl, address, message, headers, signal }) => {
  active(signal)
  const url = new URL(endpoint(endpointUrl))
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (local ? address !== '127.0.0.1' : !isPublicAddress(address))
    throw new ConnectorError(invalidEndpoint)
  const secure = url.protocol === 'https:'
  const body = message ? JSON.stringify(message) : undefined
  const wireHeaders: Record<string, string> = {
    Host: url.host,
    Accept: 'application/json, text/event-stream',
    'Accept-Encoding': 'identity',
    ...headers
  }
  if (body) {
    wireHeaders['Content-Type'] = 'application/json'
    wireHeaders['Content-Length'] = String(Buffer.byteLength(body))
  }
  const request = secure ? tlsRequest : plainRequest
  return new Promise<Answer>((resolve, reject) => {
    const req = request(
      {
        hostname: address,
        port: Number(url.port) || (secure ? 443 : 80),
        servername: isIP(url.hostname) ? undefined : url.hostname,
        rejectUnauthorized: true,
        path: url.pathname,
        agent: false,
        headers: wireHeaders,
        method: message ? 'POST' : 'DELETE',
        signal
      },
      (res) => {
        let done = false
        const stop = (value?: Answer, failure?: unknown) => {
          if (done) return
          done = true
          if (value) resolve(value)
          else reject(failure instanceof ConnectorError ? failure : new ConnectorError(invalid))
          res.destroy()
        }
        const status = res.statusCode ?? 0
        res.on('error', () => stop(undefined, new ConnectorError(timeout)))
        const session = res.headers['mcp-session-id']
        if (
          session !== undefined &&
          (typeof session !== 'string' || !/^[!-~]{1,1024}$/.test(session))
        )
          return stop()
        if (status >= 300 && status < 400) return stop(undefined, statusError(status))
        if (status < 200 || status > 299) {
          if (message?.method !== 'server/discover' || ![400, 404, 405, 406, 415].includes(status))
            return stop(undefined, statusError(status))
        }
        if (!message || status === 202) return stop({ status, session })
        const type = String(res.headers['content-type'] ?? '')
          .split(';')[0]
          .toLowerCase()
          .trim()
        const sse = type === 'text/event-stream'
        if (type !== 'application/json' && !sse) return stop({ status, session })
        if (
          Number(res.headers['content-length']) > maxBytes ||
          !/^identity$/i.test(res.headers['content-encoding'] ?? 'identity')
        )
          return stop()
        const decoder = new TextDecoder('utf-8', { fatal: true })
        const events = new Events()
        const chunks: string[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          if (done) return
          try {
            if ((size += chunk.length) > maxBytes)
              throw new ConnectorError('서버 응답이 4MB를 넘어 연결을 중단했어요.')
            const value = decoder.decode(chunk, { stream: true })
            if (sse) {
              const answer = events.feed(value)
              if (answer !== undefined) stop({ status, session, value: answer })
            } else chunks.push(value)
          } catch (e) {
            stop(undefined, e)
          }
        })
        res.once('end', () => {
          if (done) return
          try {
            if (!res.complete) throw new ConnectorError(timeout)
            const final = decoder.decode()
            const body = sse ? '' : chunks.join('') + final
            const value = sse
              ? events.feed(final, true)
              : status >= 400 && !body.trim()
                ? undefined
                : decodeJson(body)
            stop({ status, session, value })
          } catch (e) {
            stop(undefined, e)
          }
        })
      }
    )
    req.on('error', () => reject(new ConnectorError(timeout)))
    req.end(body)
  })
}
