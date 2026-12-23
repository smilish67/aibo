import { createHash } from 'node:crypto'
import { tr } from '@aibo/words'

const scopes = [
  'https://www.googleapis.com/auth/calendar.events.readonly',
  'https://www.googleapis.com/auth/drive.metadata.readonly'
]
export type Config = { clientId: string; clientSecret: string; redirect: string; timeZone: string }
export type Tokens = { access: string; refresh: string; expires: number }
export class Reauthorize extends Error {}

export function authorize(config: Config, state: string, verifier: string) {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirect,
    response_type: 'code',
    state,
    access_type: 'offline',
    prompt: 'consent',
    scope: scopes.join(' '),
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url')
  })
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + params
}

export async function exchange(
  config: Config,
  grant: { code: string; verifier: string } | { refresh: string }
): Promise<Tokens> {
  const params = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    ...('code' in grant
      ? {
          grant_type: 'authorization_code',
          code: grant.code,
          code_verifier: grant.verifier,
          redirect_uri: config.redirect
        }
      : { grant_type: 'refresh_token', refresh_token: grant.refresh })
  })
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: params,
    redirect: 'error',
    signal: AbortSignal.timeout(10000)
  })
  if (!response.ok) {
    if (response.status === 400 || response.status === 401) throw new Reauthorize()
    throw Error('google_unavailable')
  }
  const token = await response.json()
  const refresh = token.refresh_token ?? ('refresh' in grant ? grant.refresh : undefined)
  if (
    !token.access_token ||
    typeof token.access_token !== 'string' ||
    typeof refresh !== 'string' ||
    !refresh ||
    !Number.isFinite(token.expires_in) ||
    token.expires_in <= 0 ||
    (token.scope && !scopes.every((scope) => token.scope.split(' ').includes(scope)))
  )
    throw new Reauthorize()
  return { access: token.access_token, refresh, expires: Date.now() + token.expires_in * 1000 }
}

async function read(
  path: string,
  params: URLSearchParams,
  access: string,
  signal = AbortSignal.timeout(10000)
) {
  const response = await fetch('https://www.googleapis.com/' + path + '?' + params, {
    headers: { Authorization: 'Bearer ' + access },
    redirect: 'error',
    signal
  })
  if (response.status === 401) throw new Reauthorize()
  if (!response.ok) throw Error('google_unavailable')
  return response.json()
}

// Locate each local midnight separately so a DST boundary can change the duration.
export function calendarRange(range: 'today' | 'week', timeZone: string, instant = Date.now()) {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  })
  function day(at: number) {
    const parts = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, p.value]))
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day)
  }
  const ms = 86400000
  function boundary(target: number) {
    let low = target - ms,
      high = target + ms
    while (low < high) {
      const midpoint = Math.floor((low + high) / 2)
      if (day(midpoint) < target) low = midpoint + 1
      else high = midpoint
    }
    return new Date(low).toISOString()
  }
  const today = day(instant)
  const start = range === 'week' ? today - ((new Date(today).getUTCDay() + 6) % 7) * ms : today
  return { timeMin: boundary(start), timeMax: boundary(start + (range === 'week' ? 7 : 1) * ms) }
}

function link(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('https://')) return
  const url = new URL(value)
  if (
    (url.hostname === 'google.com' || url.hostname.endsWith('.google.com')) &&
    !url.username &&
    !url.password
  )
    return url.href
}

export async function calendar(access: string, range: 'today' | 'week', timeZone: string) {
  const params = new URLSearchParams({
    ...calendarRange(range, timeZone),
    timeZone,
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '2500',
    fields: 'nextPageToken,items(id,summary,start,end,htmlLink,status)'
  })
  const events: { id: string; title: string; start: string; end: string; url?: string }[] = []
  for (let page = 0; page < 20; page++) {
    const result = await read('calendar/v3/calendars/primary/events', params, access)
    for (const event of result.items ?? []) {
      const start = event.start?.dateTime
        ? new Date(event.start.dateTime).toISOString()
        : event.start?.date
      const end = event.end?.dateTime ? new Date(event.end.dateTime).toISOString() : event.end?.date
      if (event.status === 'cancelled' || !event.id || !start || !end) continue
      events.push({
        id: event.id,
        title: event.summary || tr('Untitled'),
        start,
        end,
        url: link(event.htmlLink)
      })
    }
    if (!result.nextPageToken) return events
    params.set('pageToken', result.nextPageToken)
  }
  throw Error('google_unavailable')
}

export type DriveFile = { id: string; name: string; url: string; modifiedTime?: string }

export function driveId(value: unknown): value is string {
  // Exclude the user-relative alias and the sibling Drive RPC at /files/generateIds.
  return (
    typeof value === 'string' &&
    /^[A-Za-z0-9_-]{1,256}$/.test(value) &&
    value !== 'root' &&
    value !== 'generateIds'
  )
}

function driveLink(id: string, value: unknown) {
  if (typeof value === 'string' && value.length <= 4096 && URL.canParse(value)) {
    const url = new URL(value)
    if (
      url.protocol === 'https:' &&
      ['https://drive.google.com', 'https://docs.google.com'].includes(url.origin) &&
      !url.username &&
      !url.password &&
      (url.pathname.split('/').includes(id) ||
        (url.pathname === '/open' && url.searchParams.get('id') === id))
    )
      return url.href
  }
  return 'https://drive.google.com/open?id=' + encodeURIComponent(id)
}

function metadata(file: Record<string, unknown> | null): DriveFile | undefined {
  if (!file || !driveId(file.id) || typeof file.name !== 'string' || !file.name.trim() || file.trashed)
    return
  const { id, name, modifiedTime } = file
  return {
    id,
    name,
    url: driveLink(id, file.webViewLink),
    modifiedTime:
      typeof modifiedTime === 'string' && Number.isFinite(Date.parse(modifiedTime))
        ? new Date(modifiedTime).toISOString()
        : undefined
  }
}

export async function drive(access: string) {
  const params = new URLSearchParams({
    q: 'trashed = false',
    spaces: 'drive',
    orderBy: 'modifiedTime desc',
    pageSize: '20',
    fields: 'files(id,name,webViewLink,modifiedTime)'
  })
  const result = await read('drive/v3/files', params, access)
  const files: DriveFile[] = []
  for (const file of result.files ?? []) {
    const item = metadata(file)
    if (item) files.push(item)
  }
  return files
}

// A board may contain duplicates or references far outside the recent list.
// Share a deadline across the entire queue. A missing file affects only that card.
export async function driveFiles(access: string, ids: string[], signal: AbortSignal) {
  const queue = new Set(ids.filter(driveId)).values()
  const files: DriveFile[] = []
  const params = new URLSearchParams({
    fields: 'id,name,webViewLink,modifiedTime,trashed',
    supportsAllDrives: 'true'
  })
  let revoked = false
  async function worker() {
    while (!revoked && !signal.aborted) {
      const { value: id, done } = queue.next()
      if (done) return
      try {
        const item = metadata(
          await read('drive/v3/files/' + encodeURIComponent(id), params, access, signal)
        )
        if (item?.id === id) files.push(item)
      } catch (err) {
        if (err instanceof Reauthorize) revoked = true
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, ids.length) }, worker))
  if (revoked) throw new Reauthorize()
  return files
}
