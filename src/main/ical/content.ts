import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { extname, isAbsolute, normalize } from 'node:path'
import { calendarImportMaximum } from '../../shared/ical'

const bytesLimit = 2 * 1024 * 1024
const tooLarge = '일정 파일은 2 MiB까지 열 수 있어요. 기간을 나누어 내보내 주세요.'
const localOnly = '직접 선택한 이 기기의 일반 .ics 파일만 열 수 있어요.'
const malformed =
  'iCalendar 파일 구조를 확인해 주세요. 하나의 일정표가 담긴 .ics 파일을 선택해 주세요.'
const fields = new Set([
  'UID',
  'SUMMARY',
  'DESCRIPTION',
  'LOCATION',
  'DTSTART',
  'DTEND',
  'DURATION',
  'STATUS',
  'RRULE',
  'EXDATE',
  'RDATE',
  'EXRULE',
  'RECURRENCE-ID',
  'TRANSP'
])
const calendarFields = new Set(['X-WR-TIMEZONE', 'METHOD', 'VERSION', 'CALSCALE'])

export class CalendarError extends Error {}
export function invalid(message: string): never {
  throw new CalendarError(message)
}
export function ensure(check: unknown, message = malformed): asserts check {
  if (!check) invalid(message)
}

export function validatePath(path: string) {
  ensure(
    isAbsolute(path) &&
      extname(path).toLowerCase() === '.ics' &&
      !/^(?:[/\\]{2}|[/\\](?:proc|sys|dev)[/\\])/i.test(path) &&
      !/[\u0000-\u001f]/.test(path) &&
      !path.replace(/^[A-Za-z]:[/\\]/, '').includes(':'),
    localOnly
  )
}
export async function readCalendar(path: string): Promise<Buffer> {
  validatePath(path)
  const file = normalize(path)
  validatePath(file)
  const info = await lstat(file)
  ensure(info.isFile(), localOnly)
  ensure(info.size <= bytesLimit, tooLarge)
  const absolute = await realpath(file)
  validatePath(absolute)
  const flags =
    constants.O_RDONLY |
    (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK)
  const handle = await open(file, flags)
  try {
    const before = await handle.stat()
    ensure(
      before.isFile() &&
        before.dev === info.dev &&
        before.ino === info.ino &&
        before.size === info.size,
      localOnly
    )
    const bytes = Buffer.alloc(before.size + 1)
    let offset = 0
    while (offset < bytes.length) {
      const next = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (!next.bytesRead) break
      offset += next.bytesRead
    }
    const after = await handle.stat()
    ensure(
      offset === before.size && after.size === before.size && after.mtimeMs === before.mtimeMs,
      '파일을 여는 동안 내용이 바뀌었어요. 다시 선택해 주세요.'
    )
    return bytes.subarray(0, offset)
  } finally {
    await handle.close()
  }
}

type Raw = { line: number; raw: string }
export interface Component {
  line: number
  fields: Map<string, string[]>
  bad?: string
}

// Unfold the original octets first. A line break can interrupt a multi-byte UTF-8 character.
function lines(bytes: Buffer): Raw[] {
  ensure(bytes.length <= bytesLimit, tooLarge)
  const decoder = new TextDecoder('utf8', { fatal: true })
  const logical: Raw[] = []
  let line = 0,
    offset = 0,
    start = 1
  let chunks: Buffer[] = []
  const flush = () => {
    if (!chunks.length) return
    let raw = ''
    try {
      raw = decoder.decode(Buffer.concat(chunks))
    } catch {
      invalid('UTF-8로 내보낸 .ics 파일을 선택해 주세요.')
    }
    ensure(!/[\u0000-\u0008\u000a-\u001f\u007f]/.test(raw))
    if (raw) logical.push({ line: start, raw })
    chunks = []
  }
  while (offset < bytes.length) {
    ensure(++line <= 50000, '파일에 줄이 너무 많아요. 기간을 나누어 내보내 주세요.')
    const newline = bytes.indexOf(10, offset)
    const end = newline < 0 ? bytes.length : newline
    const part = bytes.subarray(offset, end > offset && bytes[end - 1] === 13 ? end - 1 : end)
    if (part[0] === 9 || part[0] === 32) {
      ensure(chunks.length)
      chunks.push(part.subarray(1))
    } else {
      flush()
      start = line
      chunks = [part]
    }
    offset = end + 1
  }
  flush()
  return logical
}

export interface Property {
  value: string
  params: Map<string, string>
}
export function property(line: string): Property {
  const error = '속성 이름이나 매개변수 형식을 확인해 주세요.'
  let quoted = false,
    first = 0
  const parts: string[] = []
  for (let i = 0; i < line.length && i < 4096; i++) {
    const c = line[i]
    if (c === '"') quoted = !quoted
    if (quoted || (c !== ';' && c !== ':')) continue
    parts.push(line.slice(first, i))
    first = i + 1
    if (c !== ':') continue
    const params = new Map<string, string>()
    for (const part of parts.slice(1)) {
      const at = part.indexOf('='),
        name = part.slice(0, at).toUpperCase()
      ensure(at > 0 && /^[A-Z0-9-]+$/.test(name) && !params.has(name), error)
      const raw = part.slice(at + 1)
      const text = raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw
      ensure(text && !text.includes('"'), error)
      params.set(name, text)
    }
    ensure(
      !params.has('ENCODING') &&
        (!params.has('CHARSET') || params.get('CHARSET')?.toUpperCase() === 'UTF-8'),
      '인코딩한 일정 정보는 지원하지 않아요. UTF-8 형식으로 내보내 주세요.'
    )
    return { value: line.slice(first), params }
  }
  invalid(error)
}
export function one(c: Component, key: string) {
  const values = c.fields.get(key) ?? []
  ensure(values.length <= 1, '같은 속성이 여러 번 들어 있어요.')
  return values.length ? property(values[0]) : undefined
}

export function calendarComponents(bytes: Buffer) {
  const calendar: Component = { fields: new Map(), line: 1 }
  const events: Component[] = []
  const stack: string[] = []
  let ended = false
  for (const { line, raw } of lines(bytes)) {
    ensure(!ended)
    const name = /^([A-Za-z0-9-]+)[:;]/.exec(raw)?.[1].toUpperCase()
    const direct = stack.length === 2 && stack[1] === 'VEVENT'
    if (!name && direct) {
      events.at(-1)!.bad = '속성 이름이나 줄 구분을 확인해 주세요.'
      continue
    }
    ensure(name)
    if (name === 'BEGIN' || name === 'END') {
      const part = /^[A-Za-z]+:([A-Za-z0-9-]{1,80})$/.exec(raw)?.[1].toUpperCase()
      ensure(part)
      if (name === 'END') {
        ensure(stack.pop() === part)
        ended = !stack.length
      } else {
        if (!stack.length) ensure(part === 'VCALENDAR')
        else ensure(part !== 'VCALENDAR')
        ensure(stack.length < 6)
        if (part === 'VEVENT') {
          ensure(stack.length === 1)
          ensure(
            events.length < calendarImportMaximum,
            '한 파일에 일정이 500개까지 들어갈 수 있어요. 기간을 나누어 내보내 주세요.'
          )
          events.push({ line, fields: new Map() })
        } else if (direct && part !== 'VALARM')
          events.at(-1)!.bad = '지원하지 않는 하위 일정이 포함돼 있어요.'
        stack.push(part)
      }
      continue
    }
    ensure(stack.length)
    const entry =
      direct && fields.has(name)
        ? events.at(-1)
        : stack.length === 1 && calendarFields.has(name)
          ? calendar
          : undefined
    if (entry) {
      const prior = entry.fields.get(name) ?? []
      prior.push(raw)
      entry.fields.set(name, prior)
    }
  }
  ensure(ended && !stack.length)
  ensure(
    one(calendar, 'VERSION')?.value === '2.0',
    'iCalendar 2.0 형식으로 내보낸 파일을 선택해 주세요.'
  )
  ensure(
    (one(calendar, 'CALSCALE')?.value ?? 'GREGORIAN').toUpperCase() === 'GREGORIAN',
    '양력 일정만 가져올 수 있어요.'
  )
  ensure(
    ['PUBLISH', 'REQUEST'].includes((one(calendar, 'METHOD')?.value ?? 'PUBLISH').toUpperCase()),
    '취소·응답·변경 요청 파일은 처리하지 않아요. 기존 캘린더에서 일정표를 내보내 주세요.'
  )
  ensure(events.length, '가져올 일정이 없어요. 일정이 포함된 .ics 파일을 선택해 주세요.')
  return { events, zone: one(calendar, 'X-WR-TIMEZONE')?.value }
}
