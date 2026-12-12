import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { TaskError } from './schema'

export const responseLimit = 4 * 1024 * 1024
export const uncertain =
  'Plane 저장 결과를 확인하지 못했어요. 중복될 수 있으니 새로고침해서 확인하세요. 자동으로 다시 보내지 않아요.'
export function apiOrigin(value: string): string {
  const err = new TaskError(
    'Plane API의 HTTPS 주소만 입력해 주세요. 이 기기에서만 HTTP를 쓸 수 있어요. 경로와 계정 정보는 빼 주세요.'
  )
  if (!/^https?:\/\/[a-z0-9.:[\]-]+\/?$/i.test(value)) throw err
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw err
  }
  if (
    !url.hostname ||
    url.hostname.endsWith('.') ||
    url.pathname !== '/' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw err
  if (
    url.protocol === 'http:' &&
    !/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?\/?$/i.test(value)
  )
    throw err
  if (url.port === '0' || url.origin.toLowerCase() !== value.replace(/\/$/, '').toLowerCase())
    throw err
  return url.origin
}

export type PlaneCall = {
  url: string
  method: 'GET' | 'PATCH' | 'POST'
  key: string
  payload?: Record<string, string | null>
  match?: string
  signal: AbortSignal
}
export type PlaneResponse = { body: unknown; etag?: string }
export type PlaneTransport = (call: PlaneCall) => Promise<PlaneResponse>

function statusError(code: number, retry: string | undefined, write: boolean) {
  if (code >= 300 && code < 400)
    return new TaskError(
      '주소 이동 요청을 차단했어요. 설정에서 최종 Plane API 주소를 확인해 주세요.'
    )
  if (code === 401)
    return new TaskError('Plane API 키가 올바르지 않거나 만료됐어요. 설정에서 다시 입력해 주세요.')
  if (code === 403)
    return new TaskError(
      'Plane에서 허용하지 않은 동작이에요. 역할과 API 키 권한, 상태 전환 규칙을 확인해 주세요.'
    )
  if (code === 404)
    return new TaskError(
      'Plane에서 찾지 못했어요. 주소와 워크스페이스, API 버전, 프로젝트 접근 권한을 확인해 주세요.'
    )
  if (code === 409 || code === 412)
    return new TaskError('Plane의 변경 내용과 충돌했어요. 새로고침하고 확인해 주세요.')
  if (code === 429) {
    const delay = Number(retry)
    const when =
      Number.isSafeInteger(delay) && delay > 0 && delay < 86400 ? delay + '초 뒤' : '잠시 후'
    return new TaskError('Plane 요청 한도에 도달했어요. ' + when + ' 다시 시도해 주세요.')
  }
  if (code === 400 || code === 422)
    return new TaskError(
      'Plane에서 입력을 거절했어요. 필수 항목, 상태, 시작일과 마감일을 확인해 주세요.'
    )
  return new TaskError(
    write ? uncertain : 'Plane에서 응답을 받지 못했어요. 연결과 서버 상태를 확인해 주세요.'
  )
}

/** No Chromium cookies, redirects, proxies inherited from the desktop, retries or renderer URLs. */
export const planeHttp: PlaneTransport = async ({ url, method, key, payload, match, signal }) => {
  const target = new URL(url)
  apiOrigin(target.origin)
  const wire = payload ? JSON.stringify(payload) : undefined
  const secure = target.protocol === 'https:'
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Api-Key': key,
    'Accept-Encoding': 'identity'
  }
  if (wire) {
    headers['Content-Type'] = 'application/json'
    headers['Content-Length'] = String(Buffer.byteLength(wire))
  }
  if (match) headers['If-Match'] = match
  // A hosts file or DNS suffix cannot redirect a plaintext localhost credential.
  if (!secure && target.hostname === 'localhost') {
    headers.Host = target.host
    target.hostname = '127.0.0.1'
  }
  const failure = new TaskError(
    method === 'GET'
      ? 'Plane에 연결할 수 없어요. 주소와 인증서, 네트워크를 확인해 주세요.'
      : uncertain
  )
  return new Promise((resolve, reject) => {
    const stop = AbortSignal.any([signal, AbortSignal.timeout(14000)])
    const request = (secure ? httpsRequest : httpRequest)(
      target,
      {
        method,
        headers,
        signal: stop,
        agent: false,
        rejectUnauthorized: true
      },
      (res) => {
        res.on('error', () => reject(failure))
        const code = res.statusCode ?? 0
        if (code < 200 || code > 299) {
          reject(statusError(code, res.headers['retry-after'], method !== 'GET'))
          res.destroy()
          return
        }
        if (
          !/^application\/(?:[\w.+-]+\+)?json(?:;|$)/i.test(res.headers['content-type'] ?? '') ||
          Number(res.headers['content-length']) > responseLimit
        ) {
          reject(failure)
          res.destroy()
          return
        }
        let size = 0
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > responseLimit) {
            reject(method === 'GET' ? new TaskError('Plane 응답이 너무 커서 중단했어요.') : failure)
            res.destroy()
          } else chunks.push(chunk)
        })
        res.once('end', () => {
          try {
            if (!res.complete) throw failure
            const body: unknown = JSON.parse(
              new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
            )
            const etag = res.headers.etag
            resolve({
              body,
              etag: etag && /^"[\x21\x23-\x7e]{1,256}"$/.test(etag) ? etag : undefined
            })
          } catch {
            reject(failure)
          }
        })
      }
    )
    request.once('error', () => reject(failure))
    request.end(wire)
  })
}
