import { fromBufferPromise } from 'yauzl'
import { language, type Language } from '@aibo/words'
import { hangul } from './hangul-file.ts'

// The words in a file, whatever program wrote it: notes, tables, code, Word, Excel, PowerPoint,
// Hangul and OpenDocument. For Aibo, who reads along with the person. Pictures and PDFs are looked
// at instead. A file is only data here: nothing in it runs, and nothing it names is fetched.

const mostUnpacked = 48 * 1024 * 1024
const mostText = 24_000_000

/** The text of a file, or undefined when it holds none that can be read. What had to be left out
 * is named in `lost`, so that a part never passes for the whole. */
export async function textOf(data: Buffer, lost: string[] = []): Promise<string | undefined> {
  if (data.subarray(0, 4).equals(Buffer.from('504b0304', 'hex'))) return fromZip(data, lost)
  if (data.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'))) return hangul(data)
  return plain(data)
}

// ---- Text without a program around it ---------------------------------------------------------

// What people still save tables and notes in, when it isn't Unicode. Read in the wrong one, a text
// has letters too, but hardly any of those that every text in that language is full of.
const older: { name: string; of: Language; usual: RegExp }[] = [
  { name: 'euc-kr', of: 'ko', usual: /[이다는을의에가은하고를로지한]/g },
  { name: 'shift_jis', of: 'ja', usual: /[のにはをたがでてとしれさいる]/g },
  { name: 'gb18030', of: 'zh', usual: /[的一是了不在有人我和中大为上个国这年，。]/g }
]
export function plain(data: Buffer): string | undefined {
  const head = data.subarray(0, 4 * 1024 * 1024)
  let chosen = 'utf-8'
  const decode = (name: string) => {
    try {
      // A cut can go through the middle of a letter.
      const text = new TextDecoder(name, { fatal: true }).decode(head, {
        stream: head.length < data.length
      })
      chosen = name
      return text
    } catch {
      return
    }
  }
  const mark =
    head[0] === 0xff && head[1] === 0xfe
      ? 'utf-16le'
      : head[0] === 0xfe && head[1] === 0xff
        ? 'utf-16be'
        : unmarked(head.subarray(0, 8000))
  let text = mark && decode(mark)
  if (!text) {
    if (head.includes(0)) return
    const old = () =>
      older
        .map((way) => ({ ...way, text: decode(way.name) ?? '' }))
        .map(({ text, usual, of, name }) => ({
          text,
          name,
          fits: (text.match(usual)?.length ?? 0) / (text.match(/[^\x00-\x7f]/g)?.length || 1),
          own: Number(of === language())
        }))
        .filter(({ fits }) => fits > 0)
        .sort((a, b) => b.fits - a.fits || b.own - a.own)[0]
    text = decode('utf-8')
    if (!text) {
      const best = old()
      text = best?.text ?? decode('windows-1252')
      if (best) chosen = best.name
    }
  }
  if (!text) return
  // Letters only. A program or a sound has signs in it that no text has.
  const odd = text.slice(0, 20000).match(/[\x00-\x08\x0e-\x1a\x1c-\x1f\ufffd]/g)?.length ?? 0
  if (odd > text.slice(0, 20000).length / 200) return
  return head.length < data.length ? new TextDecoder(chosen).decode(data) : text
}
/** Two bytes for each letter, without the mark at the start: every second byte of plain signs is 0. */
function unmarked(head: Buffer) {
  const zeros = [0, 0]
  for (let i = 0; i < head.length; i++) if (!head[i]) zeros[i % 2]++
  const [even, odd] = zeros
  if (Math.max(even, odd) < head.length / 10 || Math.min(even, odd)) return
  return odd ? 'utf-16le' : 'utf-16be'
}

// ---- Documents that are a zip of XML ----------------------------------------------------------

type Mark = { open?: string; close?: string; attrs?: string; text?: string }
const entities: { [name: string]: string } = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unescape = (text: string) =>
  text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, dec, hex, name) => {
    const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : undefined
    if (code !== undefined) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    return entities[name] ?? whole
  })
function* marks(xml: string): Generator<Mark> {
  const part =
    /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<([/?!]?)([\w:.-]+)((?:"[^"]*"|'[^']*'|[^'">])*?)(\/?)>|([^<]+)/g
  for (const [, raw, kind, name, attrs, single, text] of xml.matchAll(part)) {
    if (raw !== undefined) yield { text: raw }
    else if (text !== undefined) yield { text: unescape(text) }
    else if (!name || kind === '?' || kind === '!') continue
    else if (kind === '/') yield { close: name }
    else {
      yield { open: name, attrs }
      if (single) yield { close: name }
    }
  }
}
const attr = (attrs: string | undefined, name: string) => {
  const found = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs ?? '')
  return found ? unescape(found[1] ?? found[2]) : undefined
}

type Format = {
  paragraph: string[]
  words: string[]
  table: string
  row: string
  cell: string
  /** What a part without words stands for. */
  signs: { [name: string]: string }
  /** Parts that repeat something, or that were deleted. */
  skip?: string[]
  prefix?: (open: string, attrs?: string) => string | undefined
}
const cellText = (text: string) =>
  text
    .trim()
    .replace(/\s*\n\s*/g, ' / ')
    .replaceAll('|', '\\|')

/** Paragraphs line by line, tables as rows with | between the cells. */
function flow(xml: string, format: Format, lost?: string[]) {
  const out: string[] = []
  const tables: { rows: string[][]; cell?: string[] }[] = []
  let text = ''
  let prefix = ''
  let words = 0
  let skipped: string | undefined
  let depth = 0
  let length = 0
  const put = (line: string) => {
    const cell = tables.at(-1)?.cell
    if (cell) cell.push(line)
    else out.push(line)
    length += line.length
  }
  for (const { open, close, attrs, text: letters } of marks(xml)) {
    if (length > mostText) {
      lost?.push('end')
      break
    }
    if (skipped) {
      if (open === skipped) depth++
      if (close === skipped && !--depth) skipped = undefined
      continue
    }
    if (open) {
      if (format.skip?.includes(open)) {
        skipped = open
        depth = 1
      } else if (format.words.includes(open)) words++
      else if (format.signs[open]) text += format.signs[open]
      else if (open === format.table) tables.push({ rows: [] })
      else if (open === format.row) tables.at(-1)?.rows.push([])
      else if (open === format.cell && tables.length) tables.at(-1)!.cell = []
      prefix ||= format.prefix?.(open, attrs) ?? ''
    } else if (close) {
      if (format.words.includes(close)) words--
      if (format.paragraph.includes(close)) {
        if (text.trim() || !tables.length) put(text.trim() && prefix + text.trimEnd())
        text = prefix = ''
      } else if (close === format.cell && tables.at(-1)?.cell) {
        const table = tables.at(-1)!
        table.rows.at(-1)?.push(cellText(table.cell!.join('\n')))
        table.cell = undefined
      } else if (close === format.table) {
        const { rows } = tables.pop() ?? { rows: [] }
        const lines = rows.filter((row) => row.some(Boolean)).map((row) => `| ${row.join(' | ')} |`)
        if (lines.length > 1) lines.splice(1, 0, '|' + ' --- |'.repeat(rows[0].length))
        put(lines.join('\n'))
      }
    } else if (letters && words > 0) text += letters
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
const word = (headings: Map<string, number>): Format => ({
  paragraph: ['w:p'],
  words: ['w:t'],
  table: 'w:tbl',
  row: 'w:tr',
  cell: 'w:tc',
  signs: { 'w:tab': '\t', 'w:br': '\n', 'w:cr': '\n', 'w:noBreakHyphen': '-' },
  skip: ['mc:Fallback', 'w:del', 'w:pPrChange', 'w:tabs'],
  prefix(open, attrs) {
    if (open === 'w:numPr') return '- '
    const level = open === 'w:pStyle' ? headings.get(attr(attrs, 'w:val') ?? '') : undefined
    return level ? '#'.repeat(level) + ' ' : undefined
  }
})
const slide: Format = {
  paragraph: ['a:p'],
  words: ['a:t'],
  table: 'a:tbl',
  row: 'a:tr',
  cell: 'a:tc',
  signs: { 'a:tab': '\t', 'a:br': '\n' },
  skip: ['mc:Fallback']
}
const hwpx: Format = {
  paragraph: ['hp:p'],
  words: ['hp:t'],
  table: 'hp:tbl',
  row: 'hp:tr',
  cell: 'hp:tc',
  signs: { 'hp:tab': '\t', 'hp:lineBreak': '\n', 'hp:nbSpace': ' ', 'hp:fwSpace': ' ' }
}
const openDocument: Format = {
  paragraph: ['text:p', 'text:h'],
  words: ['text:p', 'text:h'],
  table: 'table:table',
  row: 'table:table-row',
  cell: 'table:table-cell',
  signs: { 'text:tab': '\t', 'text:s': ' ', 'text:line-break': '\n' },
  skip: ['office:annotation', 'text:tracked-changes', 'office:forms']
}

async function fromZip(data: Buffer, lost: string[]): Promise<string | undefined> {
  const zip = await fromBufferPromise(data, { validateEntrySizes: true, strictFileNames: false }).catch(
    () => undefined
  )
  if (!zip || zip.entryCount > 20000) return
  const parts = new Map<string, string>()
  let total = 0
  try {
    for await (const entry of zip.eachEntry()) {
      if (!/\.(xml|rels|hpf)$/i.test(entry.fileName) || entry.isEncrypted()) continue
      if (total + entry.uncompressedSize > mostUnpacked) {
        lost.push(entry.fileName)
        continue
      }
      total += entry.uncompressedSize
      const chunks: Buffer[] = []
      for await (const chunk of await zip.openReadStreamPromise(entry)) chunks.push(chunk as Buffer)
      parts.set(entry.fileName, Buffer.concat(chunks).toString('utf8'))
    }
  } catch {
    // What could be read so far may be all there is to a damaged file.
    lost.push('rest')
  } finally {
    zip.close()
  }
  const document = parts.get('word/document.xml')
  if (document) return wordText(document, parts, lost)
  if (parts.has('xl/workbook.xml')) return sheets(parts, lost)
  if (parts.has('ppt/presentation.xml')) return slides(parts, lost)
  const sections = [...parts.keys()]
    .filter((name) => /^Contents\/section\d+\.xml$/i.test(name))
    .sort((a, b) => Number(/\d+/.exec(a)) - Number(/\d+/.exec(b)))
  if (sections.length) return sections.map((name) => flow(parts.get(name)!, hwpx, lost)).join('\n\n')
  const content = parts.get('content.xml')
  return content && flow(content, openDocument, lost)
}

function wordText(document: string, parts: Map<string, string>, lost: string[]) {
  // In a Word of another language the number of the style is all that is left of "heading 1".
  const headings = new Map<string, number>()
  let style = ''
  for (const { open, attrs } of marks(parts.get('word/styles.xml') ?? '')) {
    if (open === 'w:style') style = attr(attrs, 'w:styleId') ?? ''
    const level = open === 'w:name' && /^heading (\d)$/i.exec(attr(attrs, 'w:val') ?? '')
    if (level) headings.set(style, Number(level[1]))
  }
  const read = (xml: string) => flow(xml, word(headings), lost)
  const notes = read(parts.get('word/footnotes.xml') ?? '')
  const remarks = [
    ...(parts.get('word/comments.xml') ?? '').matchAll(/<w:comment\s([^>]*)>[\s\S]*?<\/w:comment>/g)
  ]
    .map(([xml, attrs]) => `> ${attr(attrs, 'w:author') ?? ''}: ${read(xml)}`)
    .join('\n')
  return [
    read(document),
    ...(notes ? ['Footnotes:\n' + notes] : []),
    ...(remarks ? ['Comments in the margin:\n' + remarks] : [])
  ].join('\n\n')
}

/** What a part of the document calls its neighbours. */
function relations(parts: Map<string, string>, name: string) {
  const at = name.lastIndexOf('/')
  const xml = parts.get(`${name.slice(0, at)}/_rels/${name.slice(at + 1)}.rels`) ?? ''
  const found = new Map<string, string>()
  for (const { open, attrs } of marks(xml)) {
    if (open !== 'Relationship') continue
    const target = attr(attrs, 'Target') ?? ''
    const path = target.startsWith('/')
      ? target.slice(1)
      : new URL(target, 'file:///' + name).pathname.slice(1)
    found.set(attr(attrs, 'Id') ?? '', decodeURIComponent(path))
  }
  return found
}

function slides(parts: Map<string, string>, lost: string[]) {
  const names = relations(parts, 'ppt/presentation.xml')
  const pages: string[] = []
  for (const { open, attrs } of marks(parts.get('ppt/presentation.xml')!)) {
    if (open !== 'p:sldId') continue
    const name = names.get(attr(attrs, 'r:id') ?? '') ?? ''
    const xml = parts.get(name)
    if (!xml) continue
    const said = [...relations(parts, name).values()].find((path) => path.includes('/notesSlides/'))
    const notes =
      said &&
      flow(parts.get(said) ?? '', slide)
        .replace(/^\d+$/m, '')
        .trim()
    pages.push(
      `## ${pages.length + 1}\n${flow(xml, slide, lost)}` + (notes ? '\nSpeaker notes: ' + notes : '')
    )
  }
  return pages.join('\n\n')
}

const day = 86400000
/** Excel keeps a date as the number of days since 1900, and only its look tells that it is one. */
function asDate(value: number, since1904: boolean) {
  const days = since1904 ? value + 1462 : value
  const at = new Date(Math.round((days - 25569) * day))
  if (Number.isNaN(at.getTime())) return String(value)
  const text = at.toISOString()
  const time = text.slice(11, 19).replace(/:00$/, '')
  if (days < 1) return time
  return days % 1 ? text.slice(0, 10) + ' ' + time : text.slice(0, 10)
}
const datelike = (format: string) =>
  /[ymdhs]/i.test(format.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')) && !/^general$/i.test(format)
function dateStyles(xml: string) {
  const own = new Map<number, string>()
  const dates: boolean[] = []
  let cells = false
  for (const { open, close, attrs } of marks(xml)) {
    if (open === 'numFmt') own.set(Number(attr(attrs, 'numFmtId')), attr(attrs, 'formatCode') ?? '')
    if (open === 'cellXfs') cells = true
    if (close === 'cellXfs') break
    if (cells && open === 'xf') {
      const id = Number(attr(attrs, 'numFmtId') ?? 0)
      const format = own.get(id)
      dates.push(
        format !== undefined
          ? datelike(format)
          : (id >= 14 && id <= 22) ||
              (id >= 27 && id <= 36) ||
              (id >= 45 && id <= 47) ||
              (id >= 50 && id <= 58)
      )
    }
  }
  return dates
}
const columnOf = (ref: string) =>
  [...(/^[A-Z]+/.exec(ref)?.[0] ?? '')].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1
function columnName(index: number): string {
  return (
    (index >= 26 ? columnName(Math.floor(index / 26) - 1) : '') + String.fromCharCode(65 + (index % 26))
  )
}

function sheets(parts: Map<string, string>, lost: string[]) {
  const shared: string[] = []
  let text = ''
  let reading = false
  let aside = false
  for (const { open, close, text: letters } of marks(parts.get('xl/sharedStrings.xml') ?? '')) {
    if (open === 'si') text = ''
    else if (open === 'rPh') aside = true
    else if (close === 'rPh') aside = false
    else if (open === 't') reading = !aside
    else if (close === 't') reading = false
    else if (close === 'si') shared.push(text)
    else if (letters && reading) text += letters
  }
  const dates = dateStyles(parts.get('xl/styles.xml') ?? '')
  const names = relations(parts, 'xl/workbook.xml')
  const book = [...marks(parts.get('xl/workbook.xml')!)]
  const since1904 = book.some(
    ({ open, attrs }) => open === 'workbookPr' && /^(1|true)$/.test(attr(attrs, 'date1904') ?? '')
  )
  const out: string[] = []
  let length = 0
  for (const { open, attrs } of book) {
    if (open !== 'sheet') continue
    if (length > mostText) {
      lost.push('sheet')
      continue
    }
    const xml = parts.get(names.get(attr(attrs, 'r:id') ?? '') ?? '')
    if (!xml) continue
    const rows: string[] = []
    let row: string[] = []
    let number = 0
    let cell: { at: number; type?: string; date: boolean; value: string } | undefined
    let value = false
    let widest = 0
    for (const mark of marks(xml)) {
      if (length > mostText) {
        lost.push('rows')
        break
      }
      if (mark.open === 'row') {
        number = Number(attr(mark.attrs, 'r')) || number + 1
        row = []
      } else if (mark.open === 'c') {
        const ref = attr(mark.attrs, 'r')
        cell = {
          at: ref ? columnOf(ref) : row.length,
          type: attr(mark.attrs, 't'),
          date: !!dates[Number(attr(mark.attrs, 's') ?? -1)],
          value: ''
        }
      } else if (mark.open === 'v' || mark.open === 't') value = true
      else if (mark.close === 'v' || mark.close === 't') value = false
      else if (mark.text && value && cell) cell.value += mark.text
      else if (mark.close === 'c' && cell) {
        const { type, date, value: raw } = cell
        const shown =
          type === 's'
            ? (shared[Number(raw)] ?? '')
            : type === 'b'
              ? raw === '1'
                ? 'TRUE'
                : 'FALSE'
              : date && raw && !type?.match(/str|e/) && Number.isFinite(Number(raw))
                ? asDate(Number(raw), since1904)
                : raw
        if (shown && cell.at >= 0 && cell.at < 16384) row[cell.at] = shown.replace(/\s*\n\s*/g, ' / ')
        cell = undefined
      } else if (mark.close === 'row' && row.some(Boolean)) {
        widest = Math.max(widest, row.length)
        const line = number + '\t' + Array.from(row, (value) => value ?? '').join('\t')
        rows.push(line)
        length += line.length
      }
    }
    const hidden = attr(attrs, 'state') ? ' (hidden)' : ''
    const top = '\t' + Array.from({ length: Math.min(widest, 200) }, (_, i) => columnName(i)).join('\t')
    out.push(
      `## ${attr(attrs, 'name') ?? ''}${hidden}\n` +
        (rows.length ? [top, ...rows].join('\n') : '(empty)')
    )
  }
  return out.join('\n\n')
}
