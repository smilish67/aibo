import { zipSync, strToU8 } from 'fflate'
import type { Nodes, Root } from 'mdast'
import { parsePublish, type DocumentFormat } from '../../shared/publish'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'

// ECMA-376 Transitional packages. Only internal relationships are created.
// https://ecma-international.org/publications-and-standards/standards/ecma-376/

const ACCENT = 'C34C2C',
  INK = '222F40',
  BODY = '334356',
  MUTED = '637187'
const SOFT = 'FAF4EF',
  LINE = 'E4E8EE',
  CLOUD = 'F4F6F9',
  WHITE = 'FFFFFF'
const KOREAN = 'Malgun Gothic',
  LATIN = 'Aptos',
  MONO = 'Consolas'
const PACK = 'http://schemas.openxmlformats.org/package/2006'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const MEDIA = 'application/vnd.openxmlformats-officedocument.'
const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const PPT = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const DRAW = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const XLS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const LIMIT = '문서가 너무 길어요. 항목을 나누어 내보내 주세요.'

type Face = { bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean }
type Run = Face & { text: string }
type Rich = Run[]
type Item = { id: number; start: number; ordered: boolean; index: number; checked?: boolean }
type Paragraph = {
  kind: 'heading' | 'body' | 'quote' | 'code' | 'list'
  runs: Rich
  depth: number
  item?: Item
}
type Align = 'left' | 'center' | 'right' | undefined | null
type Table = { kind: 'table'; rows: Rich[][]; align: Align[]; caption: string }
type Block = Paragraph | Table
type Document = { title: string; blocks: Block[] }
const single = (text: string, style: Face = {}): Rich => [{ text, ...style }]
const plain = (rich: Rich) => rich.map((r) => r.text).join('')
const xml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
const brief = (value: string, max: number) =>
  value.length <= max ? value : sliceAtCodeUnitLimit(value, max - 1) + '…'
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function inline(node: Nodes, style: Face = {}): Rich {
  switch (node.type) {
    case 'text':
      return single(node.value, style)
    case 'break':
      return single('\n', style)
    case 'html':
      return /^<br\s*\/?>$/i.test(node.value.trim()) ? single('\n', style) : []
    case 'inlineCode':
      return single(node.value, { ...style, code: true })
    case 'image':
    case 'imageReference':
      return node.alt ? single(node.alt, { ...style, italic: true }) : []
    case 'footnoteReference':
      return single('[' + (node.label ?? node.identifier) + ']', style)
    case 'strong':
      style = { ...style, bold: true }
      break
    case 'emphasis':
      style = { ...style, italic: true }
      break
    case 'delete':
      style = { ...style, strike: true }
      break
  }
  return 'children' in node ? node.children.flatMap((child) => inline(child, style)) : []
}

function prepare(title: string, root: Root): Document {
  if (
    typeof title !== 'string' ||
    title.length > 1024 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff\ud800-\udfff]/u.test(title)
  )
    throw Error('제목을 한 줄로 줄여 주세요.')
  let heading = title.trim().replace(/\s+/g, ' ')
  const blocks: Block[] = []
  let listId = 0
  function visit(node: Nodes, depth = 0, quote = false, item?: Item) {
    switch (node.type) {
      case 'root':
      case 'listItem':
        node.children.forEach((child, index) =>
          visit(child, depth, quote, index === 0 ? item : undefined)
        )
        break
      case 'blockquote':
        node.children.forEach((child) => visit(child, depth, true))
        break
      case 'list': {
        const id = ++listId,
          start = node.start ?? 1
        node.children.forEach((child, index) =>
          visit(child, depth + 1, quote, {
            id,
            start,
            ordered: !!node.ordered,
            index: start + index,
            checked: child.checked ?? undefined
          })
        )
        break
      }
      case 'paragraph':
      case 'heading': {
        const runs = inline(node)
        const text = plain(runs).trim()
        if (!text) break
        if (node.type === 'heading') heading = text
        blocks.push({
          kind: node.type === 'heading' ? 'heading' : item ? 'list' : quote ? 'quote' : 'body',
          runs,
          depth: node.type === 'heading' ? node.depth : depth,
          item
        })
        break
      }
      case 'code':
        if (node.value.trim())
          blocks.push({
            kind: 'code',
            runs: single(node.value.replace(/\t/g, '    '), { code: true }),
            depth
          })
        break
      case 'table': {
        const rows = node.children.map((row) => row.children.map((c) => inline(c)))
        const cols = rows.reduce((n, r) => Math.max(n, r.length), 0)
        if (!cols || cols > 32 || rows.length > 2001)
          throw Error('표는 열 32개, 본문 2,000행 이내로 나눠 주세요.')
        for (const row of rows) while (row.length < cols) row.push([])
        if (rows.some((row) => row.some((cell) => plain(cell).trim())))
          blocks.push({
            kind: 'table',
            rows,
            align: node.align ?? [],
            caption: heading
          })
        break
      }
      case 'footnoteDefinition':
        blocks.push({
          kind: 'quote',
          depth,
          runs: single('[' + (node.label ?? node.identifier) + ']', { bold: true })
        })
        node.children.forEach((child) => visit(child, depth, true))
        break
    }
  }
  visit(root)
  if (!blocks.length) throw Error('문서에 넣을 글이나 표가 없어요.')
  if (blocks.length > 4000) throw Error(LIMIT)
  const first = blocks[0]
  const top = first.kind === 'heading' ? plain(first.runs).trim().replace(/\s+/g, ' ') : ''
  const name = title.trim().replace(/\s+/g, ' ') || top || '작업 결과'
  if (top && top === name) blocks.shift()
  return { title: name, blocks }
}

function symbol(item: Item) {
  if (item.checked !== undefined) return item.checked ? '☑' : '☐'
  return item.ordered ? item.index + '.' : '•'
}

function widthOf(c: string): number {
  if (!c) return 0
  if (/^\s$/.test(c)) return 0.32
  if (/^[il!.,:;'|]$/.test(c)) return 0.32
  if (/^[WM@#%m]$/.test(c)) return 0.98
  if (c === 'w') return 0.85
  if (/^[A-Z]$/.test(c)) return 0.74
  if (/^[a-z0-9\-]$/.test(c)) return 0.6
  if (/^[\u0000-\u00ff]$/.test(c)) return 0.61
  return 1.04
}
function units(text: string): number {
  let longest = 0,
    line = 0
  for (const c of text) {
    if (c === '\n') {
      longest = Math.max(longest, line)
      line = 0
    } else line += widthOf(c)
  }
  return Math.max(longest, line)
}
function weights(table: Table) {
  return table.rows[0].map((_, column) => {
    const natural = table.rows.map((row) => units(plain(row[column]))).sort((a, b) => a - b)
    return Math.sqrt(
      clamp(
        Math.max(units(plain(table.rows[0][column])), natural[Math.floor(natural.length * 0.85)]),
        3,
        38
      )
    )
  })
}
function distribute(values: number[], width: number, min: number) {
  const sum = values.reduce((a, b) => a + b, 0),
    free = width - min * values.length
  const widths = values.map((value) => min + Math.floor((value * free) / sum))
  widths[widths.length - 1] += width - widths.reduce((a, b) => a + b, 0)
  return widths
}
function tables(table: Table, columns: number): Table[] {
  const total = table.rows[0].length
  if (total <= columns) return [table]
  const results: Table[] = []
  for (let start = 1; start < total; start += columns - 1) {
    const select = <T>(list: T[]) => [list[0], ...list.slice(start, start + columns - 1)]
    results.push({ ...table, rows: table.rows.map(select), align: select(table.align) })
  }
  return results
}

type Relationship = [string, string]
class Package {
  private readonly files: Record<string, Uint8Array> = Object.create(null)
  private readonly types: string[] = []
  private total = 0
  constructor(path: string, title: string) {
    this.relationships('', [
      ['officeDocument', path],
      [PACK + '/relationships/metadata/core-properties', 'docProps/core.xml']
    ])
    this.xml(
      'docProps/core.xml',
      `<cp:coreProperties xmlns:cp="${PACK}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(title)}</dc:title><dc:creator>Aibo</dc:creator></cp:coreProperties>`,
      'application/vnd.openxmlformats-package.core-properties+xml'
    )
  }
  xml(path: string, content: string, type?: string) {
    const bytes = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + content)
    this.total += bytes.length
    if (bytes.length > 4 * 1024 * 1024 || this.total > 30 * 1024 * 1024) throw Error(LIMIT)
    this.files[path] = bytes
    if (type) this.types.push(`<Override PartName="/${path}" ContentType="${type}"/>`)
  }
  relationships(path: string, items: Relationship[]) {
    const slash = path.lastIndexOf('/') + 1
    const name = path.slice(0, slash) + '_rels/' + path.slice(slash) + '.rels'
    const body = items
      .map(
        ([kind, target], index) =>
          `<Relationship Id="rId${index + 1}" Type="${kind.startsWith('http') ? kind : REL + '/' + kind}" Target="${target}"/>`
      )
      .join('')
    this.xml(name, `<Relationships xmlns="${PACK}/relationships">${body}</Relationships>`)
  }
  finish() {
    this.xml(
      '[Content_Types].xml',
      `<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${this.types.join('')}</Types>`
    )
    return zipSync(this.files, { level: 6, mtime: new Date(2020, 0, 1) })
  }
}

// Word uses native paragraph styles, numbered lists and flow layout on A4.
const PAGE_BODY = 9586
type Font = { size: number; color: string; bold?: boolean }
const fontProps = (font: Font, style: Face = {}) => {
  const name = style.code ? MONO : LATIN
  return `<w:rFonts w:ascii="${name}" w:hAnsi="${name}" w:eastAsia="${KOREAN}"/>${style.bold || font.bold ? '<w:b/>' : ''}${style.italic ? '<w:i/>' : ''}${style.strike ? '<w:strike/>' : ''}<w:color w:val="${font.color}"/><w:sz w:val="${Math.round(font.size * 2)}"/><w:szCs w:val="${Math.round(font.size * 2)}"/><w:lang w:val="en-US" w:eastAsia="ko-KR"/>`
}
function wordRuns(runs: Rich, font: Font) {
  return runs
    .map((run) => {
      const parts = run.text
        .split(/(\n|\t)/)
        .filter(Boolean)
        .map((value) =>
          value === '\n'
            ? '<w:br/>'
            : value === '\t'
              ? '<w:tab/>'
              : `<w:t xml:space="preserve">${xml(value)}</w:t>`
        )
      return `<w:r><w:rPr>${fontProps(font, run)}</w:rPr>${parts.join('')}</w:r>`
    })
    .join('')
}
function wordStyles() {
  const headings = Array.from(
    { length: 6 },
    (_, i) =>
      `<w:style w:type="paragraph" w:styleId="Heading${i + 1}"><w:name w:val="heading ${i + 1}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:outlineLvl w:val="${i}"/></w:pPr><w:rPr>${fontProps({ size: i === 0 ? 18 : i === 1 ? 15 : 12.5, color: INK, bold: true })}</w:rPr></w:style>`
  )
  return `<w:styles xmlns:w="${WORD}"><w:docDefaults><w:rPrDefault><w:rPr>${fontProps({ size: 11, color: BODY })}</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:widowControl/><w:spacing w:after="130" w:line="328" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/></w:style>${headings.join('')}</w:styles>`
}
function wordNumbering(items: Item[]) {
  const templates = [false, true].map(
    (ordered, index) =>
      `<w:abstractNum w:abstractNumId="${index}"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${ordered ? 'decimal' : 'bullet'}"/><w:suff w:val="space"/><w:lvlText w:val="${ordered ? '%1.' : '•'}"/><w:lvlJc w:val="left"/><w:rPr>${fontProps({ size: 11, color: ACCENT, bold: true })}</w:rPr></w:lvl></w:abstractNum>`
  )
  const lists = items.map(
    (item) =>
      `<w:num w:numId="${item.id}"><w:abstractNumId w:val="${Number(item.ordered)}"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="${item.start}"/></w:lvlOverride></w:num>`
  )
  return `<w:numbering xmlns:w="${WORD}">${templates.join('')}${lists.join('')}</w:numbering>`
}
function wordParagraph(block: Paragraph) {
  const { kind, depth, item } = block
  const heading = kind === 'heading',
    quote = kind === 'quote',
    code = kind === 'code'
  const numbered = item && item.checked === undefined
  const size = heading ? (depth === 1 ? 18 : depth === 2 ? 15 : 12.5) : code ? 9.5 : 11
  const font = {
    size,
    color: heading ? (depth === 2 ? ACCENT : INK) : quote ? MUTED : BODY,
    bold: heading
  }
  const runs =
    item && item.checked !== undefined ? [{ text: symbol(item) + ' ' }, ...block.runs] : block.runs
  const properties = [
    heading ? `<w:pStyle w:val="Heading${depth}"/>` : '',
    numbered ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${item.id}"/></w:numPr>` : '',
    quote
      ? `<w:pBdr><w:left w:val="single" w:sz="17" w:space="9" w:color="${ACCENT}"/></w:pBdr>`
      : '',
    code ? `<w:shd w:val="clear" w:fill="${CLOUD}"/>` : '',
    `<w:spacing w:before="${heading ? 220 : code || quote ? 80 : 0}" w:after="${kind === 'list' ? 78 : 130}" w:line="${heading ? 296 : code ? 302 : 328}" w:lineRule="auto"/>`,
    !heading && (depth || quote || code)
      ? `<w:ind w:left="${Math.min(depth, 8) * 380 + (quote || code ? 235 : 0)}" w:hanging="${numbered ? 320 : 0}"/>`
      : ''
  ].join('')
  return `<w:p><w:pPr>${properties}</w:pPr>${wordRuns(runs, font)}</w:p>`
}
function alignCell(cell: Rich, align: Align) {
  if (align) return align
  return /^[-+]?\d[\d,.]*%?$/.test(plain(cell).trim()) ? 'right' : 'left'
}

function wordTable(table: Table) {
  const widths = distribute(weights(table), PAGE_BODY, 850)
  const grid = widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')
  const rows = table.rows.map((row, i) => {
    const cells = row.map((rich, column) => {
      const fill = !i ? ACCENT : i % 2 ? WHITE : SOFT
      const content = wordRuns(rich, {
        size: widths.length > 5 ? 9 : 10,
        color: i ? BODY : WHITE,
        bold: !i
      })
      const align = alignCell(rich, table.align[column])
      return `<w:tc><w:tcPr><w:tcW w:w="${widths[column]}" w:type="dxa"/><w:shd w:val="clear" w:fill="${fill}"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="288" w:lineRule="auto"/><w:jc w:val="${align}"/></w:pPr>${content}</w:p></w:tc>`
    })
    const short = row.every((cell) => plain(cell).length < 155)
    return `<w:tr><w:trPr>${short ? '<w:cantSplit/>' : ''}${i === 0 && short ? '<w:tblHeader/>' : ''}</w:trPr>${cells.join('')}</w:tr>`
  })
  const border = `<w:bottom w:val="single" w:sz="6" w:color="${LINE}"/><w:insideH w:val="single" w:sz="4" w:color="${LINE}"/>`
  const margin = ['top', 'left', 'bottom', 'right']
    .map((side) => `<w:${side} w:w="115" w:type="dxa"/>`)
    .join('')
  return `<w:tbl><w:tblPr><w:tblW w:w="${PAGE_BODY}" w:type="dxa"/><w:tblInd w:w="115" w:type="dxa"/><w:tblBorders>${border}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar>${margin}</w:tblCellMar></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${rows.join('')}</w:tbl>`
}
function word(doc: Document) {
  const pack = new Package('word/document.xml', doc.title)
  const items = new Map<number, Item>()
  const titleRuns = wordRuns(single(doc.title), {
    size: units(doc.title) > 32 ? 21 : 26,
    color: INK,
    bold: true
  })
  const content = [
    `<w:p><w:pPr><w:pStyle w:val="Title"/><w:keepNext/><w:keepLines/><w:pBdr><w:bottom w:val="single" w:sz="16" w:space="9" w:color="${ACCENT}"/></w:pBdr><w:spacing w:before="90" w:after="380" w:line="298" w:lineRule="auto"/></w:pPr>${titleRuns}</w:p>`
  ]
  let lastTable = false
  for (const block of doc.blocks) {
    if (block.kind === 'table') {
      for (const table of tables(block, 7)) {
        if (lastTable)
          content.push(
            '<w:p><w:pPr><w:keepNext/><w:spacing w:before="0" w:after="0" w:line="180" w:lineRule="exact"/></w:pPr></w:p>'
          )
        content.push(wordTable(table))
        lastTable = true
      }
    } else {
      if (block.item) items.set(block.item.id, block.item)
      content.push(wordParagraph(block))
      lastTable = false
    }
  }
  const section =
    '<w:sectPr><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1120" w:right="1160" w:bottom="1160" w:left="1160" w:header="480" w:footer="545" w:gutter="0"/></w:sectPr>'
  const footer = `<w:ftr xmlns:w="${WORD}"><w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="5" w:space="6" w:color="${LINE}"/></w:pBdr><w:tabs><w:tab w:val="right" w:pos="${PAGE_BODY}"/></w:tabs><w:spacing w:before="0" w:after="0"/></w:pPr>${wordRuns(single(brief(doc.title, 36) + '\t'), { size: 8.5, color: MUTED })}<w:fldSimple w:instr="PAGE">${wordRuns(single('1'), { size: 9, color: ACCENT, bold: true })}</w:fldSimple></w:p></w:ftr>`
  pack.xml(
    'word/document.xml',
    `<w:document xmlns:w="${WORD}" xmlns:r="${REL}"><w:body>${content.join('')}${section}</w:body></w:document>`,
    MEDIA + 'wordprocessingml.document.main+xml'
  )
  pack.xml('word/styles.xml', wordStyles(), MEDIA + 'wordprocessingml.styles+xml')
  pack.xml(
    'word/numbering.xml',
    wordNumbering([...items.values()]),
    MEDIA + 'wordprocessingml.numbering+xml'
  )
  pack.xml('word/footer1.xml', footer, MEDIA + 'wordprocessingml.footer+xml')
  pack.relationships('word/document.xml', [
    ['styles', 'styles.xml'],
    ['numbering', 'numbering.xml'],
    ['footer', 'footer1.xml']
  ])
  return pack.finish()
}

// Spreadsheets use inline strings so formula-looking text remains literal.
const alignments = ['left', 'center', 'right'] as const
function columnName(n: number): string {
  return (
    (n > 26 ? columnName(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26))
  )
}
function xlsxText(text: string) {
  return xml(text.replace(/_x([0-9a-fA-F]{4})_/g, '_x005F_x$1_'))
}
function cellNumber(value: string): string | null {
  // Identifiers, percentages and numbers outside Excel's 15 significant digits remain text.
  if (!/^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,14})?$/.test(value)) return null
  if (value.replace(/[-.]/g, '').length > 15 || value === '-0') return null
  return value
}
function sheetName(raw: string, used: Set<string>) {
  const cleaned =
    raw
      .replace(/[?*:\/\\\[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^'+|'+$/g, '') || '표'
  for (let i = 1; i < 1000; i++) {
    const tail = i === 1 ? '' : ' (' + i + ')'
    const name = sliceAtCodeUnitLimit(cleaned, 31 - tail.length).replace(/[' ]+$/g, '') + tail
    const key = name.normalize('NFC').toLowerCase()
    if (!name || key === 'history' || used.has(key)) continue
    used.add(key)
    return name
  }
  throw Error(LIMIT)
}
function spreadsheetStyles() {
  const fonts = [BODY, WHITE, BODY].map(
    (color, i) =>
      `<font>${i ? '<b/>' : ''}<sz val="11"/><color rgb="FF${color}"/><name val="${KOREAN}"/><family val="2"/></font>`
  )
  const fills = [ACCENT, WHITE, SOFT].map(
    (color) =>
      `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`
  )
  const basic = '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  const formats = [
    basic,
    ...[2, 3, 4, 3, 4].flatMap((fill, index) =>
      alignments.map(
        (alignment) =>
          `<xf numFmtId="0" fontId="${fill === 2 ? 1 : index >= 3 ? 2 : 0}" fillId="${fill}" borderId="${fill === 2 ? 0 : 1}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${alignment}" vertical="center" wrapText="1"${alignment === 'center' ? '' : ' indent="1"'}/></xf>`
      )
    )
  ]
  return `<styleSheet xmlns="${XLS}"><fonts count="3">${fonts.join('')}</fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fills.join('')}</fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF${LINE}"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${formats.length}">${formats.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
}
function sheetCell(cell: Rich, col: number, row: number, alignment: Align) {
  const raw = plain(cell)
  if (raw.length > 32767)
    throw Error('셀 한 칸에 담을 수 있는 글자 수를 넘었어요. 내용을 나눠 주세요.')
  const numeric = row ? cellNumber(raw) : null
  const where = columnName(col + 1) + (row + 1)
  const align = alignment ?? (numeric === null ? 'left' : 'right')
  const boldNumber = numeric !== null && cell.some((run) => run.bold)
  const style = 1 + (row ? (row % 2 ? 3 : 6) : 0) + alignments.indexOf(align) + (boldNumber ? 6 : 0)
  if (numeric !== null) return `<c r="${where}" s="${style}" t="n"><v>${numeric}</v></c>`
  const formatted = cell.some((r) => r.bold || r.italic || r.code || r.strike)
  const text = formatted
    ? cell
        .map((r) => {
          const font = r.code ? MONO : KOREAN
          return `<r><rPr><rFont val="${font}"/>${!row || r.bold ? '<b/>' : ''}${r.italic ? '<i/>' : ''}${r.strike ? '<strike/>' : ''}<color rgb="FF${row ? BODY : WHITE}"/><sz val="11"/></rPr><t>${xlsxText(r.text)}</t></r>`
        })
        .join('')
    : `<t>${xlsxText(raw)}</t>`
  return `<c r="${where}" s="${style}" t="inlineStr"><is>${text}</is></c>`
}
function worksheet(table: Table) {
  const count = table.rows[0].length
  const range = 'A1:' + columnName(count) + table.rows.length
  const widths = table.rows[0].map((_, col) => {
    const values = table.rows.map((row) => units(plain(row[col]))).sort((a, b) => a - b)
    const typical = Math.max(
      units(plain(table.rows[0][col])),
      values[Math.floor(values.length * 0.88)]
    )
    const preferred = clamp(Math.ceil(typical * 2.1 + 7), count > 6 ? 12 : 17, 56)
    return Math.min(115, Math.max(preferred, Math.ceil(values[values.length - 1] / 8) + 5))
  })
  const columns = widths.map(
    (width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`
  )
  const rows = table.rows.map((row, i) => {
    const required = row.map((cell, col) =>
      plain(cell)
        .split('\n')
        .reduce(
          (n, text) => n + Math.max(1, Math.ceil((units(text) * 2.15) / (widths[col] - 5))),
          0
        )
    )
    const lines = Math.max(...required)
    const height = i === 0 ? lines * 21 + 16 : lines * 20 + 10
    if (height > 409) throw Error('한 행에 너무 많은 글이 있어요. 긴 셀을 여러 행으로 나눠 주세요.')
    const cells = row.map((cell, col) => sheetCell(cell, col, i, table.align[col]))
    return `<row r="${i + 1}" ht="${height}" customHeight="1">${cells.join('')}</row>`
  })
  const views = `<sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>`
  const print =
    '<printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.65" bottom="0.6" header="0.3" footer="0.25"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>'
  return `<worksheet xmlns="${XLS}"><sheetPr><tabColor rgb="FF${ACCENT}"/><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="${range}"/>${views}<sheetFormatPr defaultRowHeight="22"/><cols>${columns.join('')}</cols><sheetData>${rows.join('')}</sheetData>${table.rows.length > 1 ? `<autoFilter ref="${range}"/>` : ''}${print}<headerFooter><oddHeader>&amp;L&amp;B&amp;A</oddHeader><oddFooter>&amp;R&amp;P / &amp;N</oddFooter></headerFooter></worksheet>`
}
function workbook(doc: Document) {
  const data = doc.blocks.filter((block): block is Table => block.kind === 'table')
  if (!data.length)
    throw Error('Excel로 내보낼 표가 없어요. 머리글과 구분선이 있는 마크다운 표를 넣어 주세요.')
  if (data.length > 120) throw Error('표가 많아요. 한 번에 120개 이내로 나눠 주세요.')
  const pack = new Package('xl/workbook.xml', doc.title)
  const used = new Set<string>()
  const names = data.map((table) => sheetName(table.caption || doc.title, used))
  const rels: Relationship[] = []
  const sheets = data.map((table, index) => {
    const id = index + 1
    const path = 'worksheets/sheet' + id + '.xml'
    pack.xml('xl/' + path, worksheet(table), MEDIA + 'spreadsheetml.worksheet+xml')
    rels.push(['worksheet', path])
    return `<sheet name="${xlsxText(names[index])}" sheetId="${id}" r:id="rId${id}"/>`
  })
  pack.xml(
    'xl/workbook.xml',
    `<workbook xmlns="${XLS}" xmlns:r="${REL}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.join('')}</sheets></workbook>`,
    MEDIA + 'spreadsheetml.sheet.main+xml'
  )
  pack.xml('xl/styles.xml', spreadsheetStyles(), MEDIA + 'spreadsheetml.styles+xml')
  pack.relationships('xl/workbook.xml', [...rels, ['styles', 'styles.xml']])
  return pack.finish()
}

export async function makeDocument(
  format: DocumentFormat,
  title: string,
  markdown: string
): Promise<Uint8Array> {
  if (!['docx', 'pptx', 'xlsx'].includes(format)) throw Error('문서 형식을 다시 선택해 주세요.')
  const doc = prepare(title, parsePublish(markdown))
  if (format === 'docx') return word(doc)
  if (format === 'xlsx') return workbook(doc)
  return presentation(doc)
}

// Presentations use points until the final XML boundary. The same wrapped lines
// determine page breaks, shape sizes and the editable text inside those shapes.
const PT = 12700,
  LEFT = 54,
  AREA = 852,
  BOTTOM = 501
const emu = (points: number) => Math.round(PT * points)
const segmenter = new Intl.Segmenter('ko', { granularity: 'grapheme' })
type Glyph = { source: Run; glyph: string; em: number }
function wrap(runs: Rich, width: number, size: number, bold = false): Rich[] {
  const result: Rich[] = []
  const limit = width / size
  let line: Glyph[] = [],
    length = 0
  function flush(stop = line.length) {
    const batch = line.splice(0, stop)
    const rich: Rich = []
    let source: Run | undefined
    for (const g of batch) {
      if (g.source === source) rich[rich.length - 1].text += g.glyph
      else {
        source = g.source
        rich.push({ ...g.source, text: g.glyph })
      }
    }
    result.push(rich)
    length = line.reduce((total, g) => total + g.em, 0)
  }
  for (const run of runs) {
    for (const { segment: glyph } of segmenter.segment(run.text)) {
      if (glyph === '\n') {
        flush()
        continue
      }
      const em = (bold || run.bold ? 1.055 : 1) * Math.max(run.code ? 0.65 : 0, widthOf(glyph))
      if (line.length && length + em > limit && !/^\s$/.test(glyph)) {
        let cut = line.length
        for (let idx = line.length - 1; idx >= Math.floor(line.length * 0.55); idx--) {
          if (/^[\s/-]$/.test(line[idx].glyph)) {
            cut = idx + 1
            break
          }
        }
        if (
          cut === line.length &&
          cut > 1 &&
          (/^[,.:;!?%)\]”’》、。]$/.test(glyph) || /^[([“‘《]$/.test(line[cut - 1].glyph))
        )
          cut--
        flush(cut)
      }
      line.push({ source: run, glyph, em })
      length += em
    }
  }
  if (line.length || !result.length) flush()
  while (result.length > 1 && !plain(result[result.length - 1]).trim()) result.pop()
  return result
}

const solid = (color: string) => `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`
const point = (x: number, y: number) => `<a:off x="${emu(x)}" y="${emu(y)}"/>`
const extent = (w: number, h: number) => `<a:ext cx="${emu(w)}" cy="${emu(h)}"/>`
type Bounds = { x: number; y: number; w: number; h: number }
type TextStyle = Font & { step: number; align?: 'l' | 'ctr' | 'r'; inset?: number }
type Slide = {
  heading: string
  top: number
  cursor: number
  shapes: string[]
  continuation: boolean
}
type TableRow = { cells: Rich[][]; height: number; index: number }
const frame = (rect: Bounds) => point(rect.x, rect.y) + extent(rect.w, rect.h)
const treeStart =
  '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
const spaces = `xmlns:a="${DRAW}" xmlns:r="${REL}" xmlns:p="${PPT}"`

function slideParagraph(line: Rich, font: TextStyle) {
  const size = Math.round(font.size * 100)
  const runs = line.map(
    (run) =>
      `<a:r><a:rPr lang="ko-KR" altLang="en-US" sz="${size}" b="${font.bold || run.bold ? 1 : 0}" i="${run.italic ? 1 : 0}" strike="${run.strike ? 'sngStrike' : 'noStrike'}">${solid(font.color)}<a:latin typeface="${run.code ? MONO : LATIN}"/><a:ea typeface="${KOREAN}"/><a:cs typeface="${LATIN}"/></a:rPr><a:t>${xml(run.text)}</a:t></a:r>`
  )
  return `<a:p><a:pPr algn="${font.align ?? 'l'}" marL="0" indent="0"><a:lnSpc><a:spcPts val="${Math.round(font.step * 100)}"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/></a:pPr>${runs.join('')}<a:endParaRPr lang="ko-KR" sz="${size}"/></a:p>`
}
function shape(id: number, name: string, rect: Bounds, content: string, fill?: string) {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${xml(name)}"/><p:cNvSpPr${content ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>${frame(rect)}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill ? solid(fill) : '<a:noFill/>'}<a:ln><a:noFill/></a:ln></p:spPr>${content}</p:sp>`
}
function box(
  id: number,
  name: string,
  rect: Bounds,
  lines: Rich[],
  font: TextStyle,
  fill?: string
) {
  const inset = emu(font.inset ?? 0)
  const body = `<p:txBody><a:bodyPr wrap="none" lIns="${inset}" rIns="${inset}" tIns="0" bIns="0" anchor="ctr"><a:noAutofit/></a:bodyPr><a:lstStyle/>${lines.map((line) => slideParagraph(line, font)).join('')}</p:txBody>`
  return shape(id, name, rect, body, fill)
}

function slideTable(
  id: number,
  y: number,
  rows: TableRow[],
  widths: number[],
  align: Align[],
  size: number,
  step: number
) {
  const grid = widths.map((w) => `<a:gridCol w="${emu(w)}"/>`).join('')
  const height = rows.reduce((n, row) => n + row.height, 0)
  const data = rows.map((row) => {
    const header = row.index === 0
    const color = header ? ACCENT : row.index % 2 ? CLOUD : WHITE
    const body = row.cells.map((lines, col) => {
      const side = alignCell(lines.flat(), align[col])
      const font: TextStyle = {
        size,
        step,
        color: header ? WHITE : BODY,
        bold: header,
        align: side === 'right' ? 'r' : side === 'center' ? 'ctr' : 'l'
      }
      const text = lines.map((line) => slideParagraph(line, font)).join('')
      const edges = ['L', 'R', 'T', 'B']
        .map(
          (edge) =>
            `<a:ln${edge} w="6350">${edge === 'B' && !header ? solid(LINE) : '<a:noFill/>'}</a:ln${edge}>`
        )
        .join('')
      return `<a:tc><a:txBody><a:bodyPr wrap="none"/><a:lstStyle/>${text}</a:txBody><a:tcPr marL="${emu(11)}" marR="${emu(11)}" marT="${emu(5)}" marB="${emu(5)}" anchor="ctr">${edges}${solid(color)}</a:tcPr></a:tc>`
    })
    return `<a:tr h="${emu(row.height)}">${body.join('')}</a:tr>`
  })
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="표 ${id}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm>${frame({ x: LEFT, y, w: AREA, h: height })}</p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="0"/><a:tblGrid>${grid}</a:tblGrid>${data.join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
}

function titlePlan(text: string) {
  const headline = single(text, { bold: true })
  let size = 30
  let lines = wrap(headline, AREA - 8, size, true)
  if (lines.length > 2) {
    size = 23
    lines = wrap(headline, AREA - 8, size, true)
  }
  const step = size + 9
  return { lines, size, step, top: 81 + step * lines.length }
}
function layout(doc: Document): Slide[] {
  const slides: Slide[] = []
  const headlineTooLong = (text: string) => titlePlan(text).lines.length > 2
  function make(heading: string, continuation = false): Slide {
    const top = titlePlan(heading).top
    return { heading, continuation, top, cursor: top, shapes: [] }
  }
  const defaultTitle = headlineTooLong(doc.title) ? '작업 결과' : doc.title
  let current = make(defaultTitle)
  function commit() {
    if (current.shapes.length) slides.push(current)
    if (slides.length > 160) throw Error('슬라이드가 많아요. 160장 이내로 나눠 주세요.')
  }
  function advance() {
    commit()
    current = make(current.heading, true)
  }
  function paragraph(block: Paragraph) {
    const heading = block.kind === 'heading'
    const quote = block.kind === 'quote',
      code = block.kind === 'code'
    const tinted = quote || code
    const marker = block.item ? symbol(block.item) : ''
    const size = heading ? 21 : code ? 15 : quote ? 17 : 19
    const step = size + 9
    const indent = heading ? 0 : Math.min(6, Math.max(0, block.depth - 1)) * 22
    const gutter = marker ? Math.max(34, Math.ceil(units(marker) * size) + 10) : 0
    const inset = tinted ? 18 : 0
    const left = LEFT + indent + gutter
    const width = AREA - indent - gutter
    const lines = wrap(block.runs, width - inset * 2 - 10, size, heading)
    const pad = tinted ? 20 : 2
    let index = 0
    while (index < lines.length) {
      const remaining = lines.length - index
      let capacity = Math.floor((BOTTOM - current.cursor - pad) / step)
      if (
        capacity < Math.min(2, remaining) ||
        (heading && capacity < remaining + 1 && current.shapes.length)
      ) {
        advance()
        capacity = Math.floor((BOTTOM - current.cursor - pad) / step)
      }
      if (capacity < 1) throw Error(LIMIT)
      let count = Math.min(remaining, capacity)
      if (count > 2 && remaining - count === 1) count--
      if (!code && count < remaining && count >= 5) {
        // Prefer a complete sentence when the last few lines offer a natural break.
        for (let n = count; n >= count - 2; n--) {
          if (/[.!?。！？…][”’"')\]]?$/.test(plain(lines[index + n - 1]).trimEnd())) {
            count = n
            break
          }
        }
      }
      const rect = { x: left, y: current.cursor, w: width, h: count * step + pad }
      const part = lines.slice(index, index + count)
      if (plain(part.flat()).trim()) {
        if (marker && index === 0)
          current.shapes.push(
            box(
              10 + current.shapes.length,
              '목록 기호',
              { x: left - gutter, y: current.cursor, w: gutter, h: step + pad },
              [single(marker)],
              { size, step, bold: true, color: ACCENT }
            )
          )
        current.shapes.push(
          box(
            10 + current.shapes.length,
            heading ? '소제목' : quote ? '인용문' : code ? '코드' : '본문',
            rect,
            part,
            { size, step, inset, color: heading ? ACCENT : quote ? INK : BODY, bold: heading },
            tinted ? (quote ? SOFT : CLOUD) : undefined
          )
        )
        if (quote)
          current.shapes.push(
            shape(10 + current.shapes.length, '인용 표시', { ...rect, w: 3 }, '', ACCENT)
          )
        current.cursor += rect.h + (heading ? 7 : 16)
      }
      index += count
      if (index < lines.length) advance()
    }
  }

  function putTable(table: Table) {
    const widths = distribute(weights(table), AREA, 104)
    const size = widths.length > 4 ? 14 : 15.5,
      step = size + 6
    const wrapped = (row: Rich[]) =>
      row.map((cell, col) => wrap(cell, widths[col] - 26, size, true))
    const headerCells = wrapped(table.rows[0])
    const header = {
      cells: headerCells,
      index: 0,
      height: Math.max(...headerCells.map((lines) => lines.length)) * step + 18
    }
    if (header.height > 160) throw Error('슬라이드 표의 머리글이 길어요. 첫 행을 짧게 줄여 주세요.')
    let batch: TableRow[] = [header],
      height = header.height
    function draw() {
      current.shapes.push(
        slideTable(
          10 + current.shapes.length,
          current.cursor,
          batch,
          widths,
          table.align,
          size,
          step
        )
      )
      current.cursor += height + 19
    }
    function next() {
      if (batch.length > 1) draw()
      advance()
      batch = [header]
      height = header.height
    }
    if (BOTTOM - current.cursor < header.height + (table.rows.length > 1 ? step + 16 : 0)) advance()
    for (let i = 1; i < table.rows.length; i++) {
      const cells = wrapped(table.rows[i])
      const total = Math.max(...cells.map((lines) => lines.length))
      let offset = 0
      while (offset < total) {
        let fit = Math.floor((BOTTOM - current.cursor - height - 16) / step)
        if (fit < total - offset && (batch.length > 1 || current.shapes.length)) {
          next()
          fit = Math.floor((BOTTOM - current.cursor - height - 16) / step)
        }
        if (fit < 1) throw Error(LIMIT)
        const count = Math.min(total - offset, fit)
        const slice = cells.map((lines) =>
          lines.length <= offset ? [[]] : lines.slice(offset, offset + count)
        )
        const rowHeight = count * step + 16
        batch.push({ cells: slice, index: i, height: rowHeight })
        height += rowHeight
        offset += count
        if (offset < total) next()
      }
    }
    draw()
  }
  if (defaultTitle !== doc.title) paragraph({ kind: 'heading', runs: single(doc.title), depth: 1 })
  const blocks = doc.blocks
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]
    const next = blocks[i + 1]
    if (block.kind === 'table') {
      for (const part of tables(block, 6)) putTable(part)
    } else if (
      block.kind === 'heading' &&
      block.depth <= 2 &&
      next &&
      !headlineTooLong(plain(block.runs))
    ) {
      let text = plain(block.runs)
      if (
        current.shapes.length &&
        next.kind === 'body' &&
        i === blocks.length - 2 &&
        wrap(block.runs, AREA - 10, 21, true).length === 1 &&
        wrap(next.runs, AREA - 10, 19).length <= 3 &&
        BOTTOM - current.cursor >= 145
      ) {
        paragraph(block)
        continue
      }
      // Consecutive Markdown headings describe the same section when there is no intervening text.
      while (i + 2 < blocks.length) {
        const nextHeading = blocks[i + 1]
        if (nextHeading.kind !== 'heading' || nextHeading.depth > 2) break
        const combined = text + ' · ' + plain(nextHeading.runs)
        if (headlineTooLong(combined)) break
        text = combined
        i++
      }
      commit()
      current = make(text)
    } else paragraph(block)
  }
  if (!current.shapes.length && !slides.length) {
    current = make('작업 결과')
    paragraph({ kind: 'heading', runs: single(doc.title), depth: 1 })
  }
  commit()
  return slides
}

function slideXml(slide: Slide, number: number, count: number, title: string) {
  const plan = titlePlan(slide.heading)
  const badge = slide.continuation ? brief(title, 46) + '  ·  계속' : brief(title, 54)
  const divider = shape(2, '색 표시', { x: LEFT, y: 30, w: 32, h: 3 }, '', ACCENT)
  const label =
    title === slide.heading && !slide.continuation
      ? ''
      : box(3, '문서 제목', { x: LEFT + 45, y: 19, w: 686, h: 23 }, [single(badge)], {
          size: 11,
          step: 16,
          bold: true,
          color: MUTED
        })
  const page = (n: number) => String(n).padStart(2, '0')
  const ordinal = box(
    4,
    '슬라이드 번호',
    { x: LEFT + AREA - 120, y: 19, w: 120, h: 23 },
    [single(page(number) + '  /  ' + page(count))],
    { size: 11.5, step: 16, color: ACCENT, bold: true, align: 'r' }
  )
  const heading = box(
    5,
    '제목',
    { x: LEFT, y: 49, w: AREA, h: plan.step * plan.lines.length + 3 },
    plan.lines,
    { size: plan.size, step: plan.step, color: INK, bold: true }
  )
  const line = shape(6, '구분선', { x: LEFT, y: slide.top - 18, w: AREA, h: 1 }, '', LINE)
  return `<p:sld ${spaces}><p:cSld>${treeStart}${divider}${label}${ordinal}${heading}${line}${slide.shapes.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`
}
function slideTheme() {
  const colors = {
    dk1: INK,
    lt1: WHITE,
    dk2: BODY,
    lt2: CLOUD,
    accent1: ACCENT,
    accent2: '2C716D',
    accent3: 'C9914B',
    accent4: '4F709E',
    accent5: '987A9F',
    accent6: '69946B',
    hlink: '254F90',
    folHlink: '814468'
  }
  const palette = Object.entries(colors)
    .map(([key, color]) => `<a:${key}><a:srgbClr val="${color}"/></a:${key}>`)
    .join('')
  const fonts = ['majorFont', 'minorFont']
    .map(
      (key) =>
        `<a:${key}><a:latin typeface="${LATIN}"/><a:ea typeface="${KOREAN}"/><a:cs typeface="${LATIN}"/><a:font script="Hang" typeface="${KOREAN}"/></a:${key}>`
    )
    .join('')
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  const lines = [6350, 12700, 19050]
    .map((w) => `<a:ln w="${w}">${fill}<a:prstDash val="solid"/></a:ln>`)
    .join('')
  const effects = '<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)
  const format = `<a:fmtScheme name="Aibo"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${lines}</a:lnStyleLst><a:effectStyleLst>${effects}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme>`
  return `<a:theme xmlns:a="${DRAW}" name="Aibo"><a:themeElements><a:clrScheme name="Aibo">${palette}</a:clrScheme><a:fontScheme name="Aibo">${fonts}</a:fontScheme>${format}</a:themeElements></a:theme>`
}
function presentation(doc: Document) {
  const slides = layout(doc)
  const pack = new Package('ppt/presentation.xml', doc.title)
  const mime = MEDIA + 'presentationml.'
  const rels: Relationship[] = [['slideMaster', 'slideMasters/slideMaster1.xml']]
  const slideIds = slides.map((slide, index) => {
    const file = 'slides/slide' + (index + 1) + '.xml'
    pack.xml(
      'ppt/' + file,
      slideXml(slide, index + 1, slides.length, doc.title),
      mime + 'slide+xml'
    )
    pack.relationships('ppt/' + file, [['slideLayout', '../slideLayouts/slideLayout1.xml']])
    rels.push(['slide', file])
    return `<p:sldId id="${index + 256}" r:id="rId${index + 2}"/>`
  })
  const master = 'ppt/slideMasters/slideMaster1.xml',
    layoutPath = 'ppt/slideLayouts/slideLayout1.xml'
  const colorMap =
    '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
  const contents = `<p:cSld name="기본">${treeStart}</p:spTree></p:cSld>`
  pack.xml(
    master,
    `<p:sldMaster ${spaces}>${contents}${colorMap}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`,
    mime + 'slideMaster+xml'
  )
  pack.xml(
    layoutPath,
    `<p:sldLayout ${spaces} type="blank" preserve="1">${contents}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    mime + 'slideLayout+xml'
  )
  pack.xml('ppt/theme/theme1.xml', slideTheme(), MEDIA + 'theme+xml')
  pack.relationships(master, [
    ['slideLayout', '../slideLayouts/slideLayout1.xml'],
    ['theme', '../theme/theme1.xml']
  ])
  pack.relationships(layoutPath, [['slideMaster', '../slideMasters/slideMaster1.xml']])
  pack.xml(
    'ppt/presentation.xml',
    `<p:presentation ${spaces}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slideIds.join('')}</p:sldIdLst><p:sldSz cx="${emu(960)}" cy="${emu(540)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    mime + 'presentation.main+xml'
  )
  pack.relationships('ppt/presentation.xml', rels)
  return pack.finish()
}
