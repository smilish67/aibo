import { inflateRawSync } from 'node:zlib'

// The words in a .hwp file, which is what offices in Korea write in. It is an old kind of container
// with a small file system inside, and each section is a list of records. After the format that
// Hancom published ("한글문서파일형식 5.0").

/** The files inside, by path. */
export function streams(data: Buffer) {
  const sector = 1 << data.readUInt16LE(30)
  const small = 1 << data.readUInt16LE(32)
  const most = Math.ceil(data.length / sector)
  const at = (n: number) => data.subarray((n + 1) * sector, (n + 2) * sector)
  const link = (part: Buffer, n: number) => (n * 4 + 4 <= part.length ? part.readUInt32LE(n * 4) : ends)
  const ends = 0xfffffffa
  const chain = (first: number, next: Buffer, limit: number) => {
    const found = new Set<number>()
    for (let n = first; n < ends; n = link(next, n)) {
      // A chain that comes back to itself would repeat what was read already.
      if (found.has(n) || found.size > limit) throw Error('damaged')
      found.add(n)
    }
    return [...found]
  }
  // Where the lists of sectors themselves lie: 109 places in the head, and more behind it.
  const lists = Array.from({ length: 109 }, (_, i) => data.readUInt32LE(76 + i * 4))
  for (let n = data.readUInt32LE(68), i = 0; n < ends && i < most; i++) {
    const more = at(n)
    for (let k = 0; k < sector / 4 - 1; k++) lists.push(link(more, k))
    n = link(more, sector / 4 - 1)
  }
  const fat = Buffer.concat(lists.filter((n) => n < ends).map(at))
  const whole = (first: number) => Buffer.concat(chain(first, fat, most).map(at))
  const entries = whole(data.readUInt32LE(48))
  const smallFat = whole(data.readUInt32LE(60))
  const cutoff = data.readUInt32LE(56)
  const entry = (n: number) => {
    const row = entries.subarray(n * 128, n * 128 + 128)
    if (row.length < 128) return
    return {
      name: row.toString('utf16le', 0, Math.max(0, Math.min(64, row.readUInt16LE(64)) - 2)),
      type: row[66],
      left: row.readUInt32LE(68),
      right: row.readUInt32LE(72),
      child: row.readUInt32LE(76),
      first: row.readUInt32LE(116),
      size: row.readUInt32LE(120)
    }
  }
  const root = entry(0)
  if (!root) return
  const tiny = whole(root.first)
  const files = new Map<string, Buffer>()
  const seen = new Set<number>()
  const visit = (n: number, folder: string) => {
    if (n >= ends || seen.has(n) || seen.size > 5000) return
    seen.add(n)
    const e = entry(n)
    if (!e) return
    visit(e.left, folder)
    if (e.type === 1) visit(e.child, folder + e.name + '/')
    if (e.type === 2) {
      const pieces =
        e.size < cutoff
          ? chain(e.first, smallFat, tiny.length / small).map((k) =>
              tiny.subarray(k * small, (k + 1) * small)
            )
          : [whole(e.first)]
      files.set(folder + e.name, Buffer.concat(pieces).subarray(0, e.size))
    }
    visit(e.right, folder)
  }
  visit(root.child, '')
  return files
}

/** Letters with signs between them that stand for tabs, tables and pictures, eight places each. */
function words(body: Buffer) {
  let text = ''
  for (let i = 0; i + 1 < body.length; i += 2) {
    const code = body.readUInt16LE(i)
    if (code >= 32) text += String.fromCharCode(code)
    else if (code === 10) text += '\n'
    else if (code === 24) text += '-'
    else if (code === 30 || code === 31) text += ' '
    else if (code && code !== 13 && (code < 25 || code > 29)) {
      if (code === 9) text += '\t'
      i += 14
    }
  }
  return text.trimEnd()
}

const tags = { paragraph: 67, control: 71, list: 72 }
const tableControl = 0x74626c20
function section(data: Buffer) {
  const out: string[] = []
  type Table = { level: number; rows: string[][][]; cell?: string[] }
  const tables: Table[] = []
  const put = (line: string) => (tables.at(-1)?.cell ?? out).push(line)
  const finish = () => {
    const lines = tables
      .pop()!
      .rows.map((row) => Array.from(row, (cell) => (cell ?? []).filter(Boolean).join(' / ')))
      .filter((row) => row.some(Boolean))
      .map((row) => `| ${row.map((cell) => cell.replace(/\s*\n\s*/g, ' / ')).join(' | ')} |`)
    if (lines.length) put(lines.join('\n'))
  }
  for (let at = 0; at + 4 <= data.length;) {
    const head = data.readUInt32LE(at)
    at += 4
    const tag = head & 0x3ff
    const level = (head >>> 10) & 0x3ff
    let size = head >>> 20
    if (size === 0xfff) {
      if (at + 4 > data.length) break
      size = data.readUInt32LE(at)
      at += 4
    }
    if (at + size > data.length) throw Error('damaged')
    const body = data.subarray(at, at + size)
    at += size
    while (tables.length && level <= tables.at(-1)!.level) finish()
    const table = tables.at(-1)
    if (tag === tags.control && body.length >= 4 && body.readUInt32LE(0) === tableControl)
      tables.push({ level, rows: [] })
    else if (tag === tags.list && table && level === table.level + 1 && body.length >= 12) {
      const column = body.readUInt16LE(8)
      const row = body.readUInt16LE(10)
      if (column < 512 && row < 20000) (table.rows[row] ??= [])[column] = table.cell = []
    } else if (tag === tags.paragraph) put(words(body))
  }
  while (tables.length) finish()
  return out.join('\n')
}

/** Undefined for another program's file in the same kind of container. */
export function hangul(data: Buffer): string | undefined {
  try {
    const files = streams(data)
    const head = files?.get('FileHeader')
    if (!files || head?.toString('latin1', 0, 17) !== 'HWP Document File') return
    const flags = head.readUInt32LE(36)
    const parts = [...files]
      .filter(([name]) => /^BodyText\/Section\d+$/.test(name))
      .sort(([a], [b]) => Number(/\d+$/.exec(a)) - Number(/\d+$/.exec(b)))
    // A locked one only shows its first lines, the way a folder does.
    if (flags & 6 || !parts.length) return files.get('PrvText')?.toString('utf16le')
    let left = 48 * 1024 * 1024
    return parts
      .map(([, part]) => {
        const body = flags & 1 ? inflateRawSync(part, { maxOutputLength: left }) : part
        left = Math.max(1, left - body.length)
        return section(body)
      })
      .join('\n\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  } catch {
    return
  }
}
