import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { BlockList, isIP } from 'node:net'
import { SURFACE_LIMITS } from '../../../shared/surfaces'
import { denied, ensureActive, isPrivate, isRestricted, SurfaceError } from '../safety'

// A copied link may contain bearer credentials even when it is a GET. Keep the
// set of query keys narrow and display the entire ASCII request target before use.
const allowedKeys =
  /^(?:q|s|query|search|term|keywords?|text|title|page|p|lang|language|hl|start|offset|sort|limit|category|tag|v|id|year|month|day)$/i
const forbiddenDomain =
  /(?:^|\.)(?:localhost|local|test|example|invalid|internal|intranet|corp|lan|home|arpa|onion|alt|localdomain|nip\.io|sslip\.io)$/i
const rawControls = /[\s\\\u0000-\u001f\u007f]/
const badEscape = /%(?![\da-f]{2})/i

function inspectComponent(raw: string): void {
  let text: string
  try {
    text = decodeURIComponent(raw).normalize('NFKC')
  } catch {
    return denied()
  }
  if (/[\r\n\t\\@]|%[\da-f]{2}/i.test(text) || isRestricted(text)) denied()
}

export function webAddress(input: string, base?: string): string {
  const raw = input.trim()
  if (!raw || raw.length > SURFACE_LIMITS.url || rawControls.test(raw) || badEscape.test(raw))
    denied()
  // Reject fragments carrying secrets before dropping them from the actual GET.
  if (raw.includes('#')) inspectComponent(raw.slice(raw.indexOf('#') + 1))
  if (/^https?:[^/]|^https?:\/[^/]|^https?:\/\/\//i.test(raw) || raw.startsWith('#')) denied()
  const scheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[\w.-]+:443(?:[/?#]|$)/i.test(raw)
  const absolute = base || scheme ? raw : 'https://' + raw
  if (/^(?:https:)?\/\/[^/?#]*[@%]/i.test(absolute)) denied()
  let url: URL
  try {
    url = new URL(absolute, base)
  } catch {
    throw new SurfaceError('공개 웹사이트의 HTTPS 주소를 확인해 주세요.')
  }
  const host = url.hostname
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    isIP(host) ||
    !host.includes('.') ||
    host.length > 253 ||
    forbiddenDomain.test(host) ||
    !host.split('.').every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label)) ||
    !/[a-z]/i.test(host.split('.').at(-1) ?? '') ||
    isRestricted(host)
  ) {
    throw new SurfaceError('로그인 없이 볼 수 있는 공개 HTTPS 주소만 열 수 있습니다.')
  }
  inspectComponent(url.pathname)
  if (
    /\.(?:zip|rar|7z|exe|dmg|apk|msi|pkg|js|sh|ps1|bat|cmd|csv|xls[xm]?|doc[xm]?|pdf|bin|json|xml)$/i.test(
      decodeURIComponent(url.pathname)
    )
  )
    denied()
  const fields = url.search.slice(1).split('&').filter(Boolean)
  const seen = new Set<string>()
  if (fields.length > 8) denied()
  for (const field of fields) {
    const [key, value, overflow] = field.split('=')
    if (
      !allowedKeys.test(key) ||
      value === undefined ||
      overflow !== undefined ||
      seen.has(key.toLowerCase())
    )
      denied()
    seen.add(key.toLowerCase())
    inspectComponent(value.replaceAll('+', ' '))
    if (/(?:[:/\\@#?;&=]|%[\da-f]{2})/i.test(decodeURIComponent(value))) denied()
  }
  url.hash = ''
  if (url.href.length > SURFACE_LIMITS.url) denied()
  return url.href
}

export function searchAddress(action: string, name: string, value: string): string {
  const url = new URL(webAddress(action))
  if (
    url.search ||
    !/^(?:q|s|query|search|term|keywords?|text)$/i.test(name) ||
    !value.trim() ||
    value.length > SURFACE_LIMITS.search ||
    isPrivate(value)
  )
    denied()
  url.searchParams.set(name, value)
  return webAddress(url.href)
}

const deniedIp = new BlockList()
for (const cidr of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.31.196.0/24',
  '192.52.193.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '192.175.48.0/24',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/3',
  '2001::/23',
  '2001:db8::/32',
  '2002::/16',
  '3fff::/20'
]) {
  const [ip, size] = cidr.split('/')
  deniedIp.addSubnet(ip, Number(size), isIP(ip) === 4 ? 'ipv4' : 'ipv6')
}
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')

export function isPublicAddress(address: string): boolean {
  if (address.includes('%')) return false
  if (isIP(address) === 4) return !deniedIp.check(address, 'ipv4')
  return isIP(address) === 6 && globalV6.check(address, 'ipv6') && !deniedIp.check(address, 'ipv6')
}

export function pinPublicAddress(answers: readonly string[]): string {
  if (!answers.length || answers.some((ip) => !isPublicAddress(ip))) {
    throw new SurfaceError('공개 인터넷 주소인지 확인할 수 없습니다.')
  }
  return answers.find((ip) => isIP(ip) === 4) ?? answers[0]
}

export type WebResponse =
  { kind: 'redirect'; next: string } | { kind: 'html' | 'plain'; body: string }

export const MAX_BODY_BYTES = 2 * 1024 * 1024

export function readDocument(
  status: number,
  headers: NodeJS.Dict<string | string[]>,
  data: Buffer,
  source: string
): WebResponse {
  if ([301, 302, 303, 307, 308].includes(status) && typeof headers.location === 'string') {
    return { kind: 'redirect', next: webAddress(headers.location, source) }
  }
  if (status !== 200)
    throw new SurfaceError('사이트에서 문서를 제공하지 않았습니다. 응답 코드 ' + status)
  const type = String(headers['content-type'] ?? '')
  const mime = type.split(';')[0].trim().toLowerCase()
  if (
    !['text/html', 'text/plain'].includes(mime) ||
    /attachment|filename/i.test(String(headers['content-disposition'])) ||
    !/^identity$/i.test(String(headers['content-encoding'] ?? 'identity'))
  ) {
    throw new SurfaceError('HTML과 일반 텍스트만 읽습니다. 첨부파일은 열지 않습니다.')
  }
  if (data.length > MAX_BODY_BYTES) throw new SurfaceError('문서가 2MB를 초과합니다.')
  const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(type)?.[1]?.toLowerCase() ?? 'utf-8'
  if (!/^(?:utf-?8|us-ascii|euc-kr|cp949|windows-949|iso-8859-1|windows-1252)$/.test(charset))
    denied()
  const decoder = new TextDecoder(/949/.test(charset) ? 'euc-kr' : charset, { fatal: true })
  return { kind: mime === 'text/html' ? 'html' : 'plain', body: decoder.decode(data) }
}

/** Connect to the audited literal address, keeping HTTPS verification and SNI on the DNS name.
 * No browser cookie jar, environment proxy, credentials, referer or automatic redirect. */
export async function publicGet(input: string, cancellation: AbortSignal): Promise<WebResponse> {
  const source = webAddress(input)
  const url = new URL(source)
  const signal = AbortSignal.any([cancellation, AbortSignal.timeout(14_000)])
  ensureActive(signal)
  const interrupted = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(new SurfaceError('웹 요청을 중단했습니다.')), {
      once: true
    })
  })
  const addresses = await Promise.race([lookup(url.hostname, { all: true }), interrupted])
  const address = pinPublicAddress(addresses.map((result) => result.address))
  ensureActive(signal)
  return new Promise<WebResponse>((resolve, reject) => {
    const req = request(
      {
        hostname: address,
        port: 443,
        servername: url.hostname,
        rejectUnauthorized: true,
        method: 'GET',
        path: source.slice(url.origin.length),
        headers: {
          Host: url.hostname,
          Accept: 'text/html,text/plain',
          'Accept-Encoding': 'identity',
          'User-Agent': 'Aibo/1.0 (public document reader)'
        },
        agent: false,
        signal
      },
      (response) => {
        const status = response.statusCode ?? 0
        const chunks: Buffer[] = []
        let count = 0
        const finish = () => {
          try {
            resolve(readDocument(status, response.headers, Buffer.concat(chunks), source))
          } catch (error) {
            reject(error)
          }
        }
        response.on('error', reject)
        if (status !== 200) {
          finish()
          response.destroy()
          return
        }
        response.on('data', (chunk: Buffer) => {
          count += chunk.length
          if (count > MAX_BODY_BYTES) {
            response.destroy(new SurfaceError('문서가 2MB를 초과합니다.'))
          } else chunks.push(chunk)
        })
        response.once('end', finish)
      }
    )
    req.once('error', reject)
    req.end()
  })
}
