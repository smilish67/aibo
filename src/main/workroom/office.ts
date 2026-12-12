import {
  OfficeArchive,
  BAD_DOCUMENT,
  child,
  children,
  includes,
  literal,
  required,
  requireBody,
  visible,
  type ElementNode as E
} from './archive'
import { roomTable, toDelimited } from './table'
import { ROOM_TEXT_LIMIT, type RoomTable } from '../../shared/workroom'
import { TOO_LONG } from './model'

type OfficeResult = { text: string; table?: RoomTable }
type Notes = Set<string>
const HIDDEN = '숨긴 부분은 제외했어요.'
const OTHERS = '그림, 메모, 머리말 등 일반 본문과 표 밖의 내용은 제외했어요.'
const BASIC = '문서 서식, 겹침, 배경색과 애니메이션은 재현하지 않아요.'
function bad(): never {
  throw Error(BAD_DOCUMENT)
}
function shown(node: E, notes: Notes): boolean {
  if (visible(node)) return true
  notes.add(HIDDEN)
  return false
}

function grid(rows: E[], read: (cell: E) => string, notes: Notes): string {
  return rows
    .filter((row) => shown(row, notes))
    .map((row) => {
      const cells = children(row, 'tc').map((cell) => (shown(cell, notes) ? read(cell).trim() : ''))
      return cells.some(Boolean) ? cells.join(' | ') : ''
    })
    .filter(Boolean)
    .join('\n')
}

function hwpx(zip: OfficeArchive, notes: Notes): OfficeResult {
  if (zip.has('mimetype') && zip.read('mimetype').trim() !== 'application/hwp+zip') bad()
  if (
    zip.has('META-INF/manifest.xml') &&
    includes(zip.xml('META-INF/manifest.xml'), (e) => /encrypt/i.test(e.tag))
  )
    throw Error('암호화한 한글 문서는 읽지 않아요.')
  if (zip.has('META-INF/container.xml')) {
    const roots = children(required(zip.xml('META-INF/container.xml'), 'rootfiles'), 'rootfile')
      .map((r) => r.attrs['full-path'])
      .filter((path) => path?.endsWith('.hpf'))
    if (roots.length !== 1 || roots[0] !== 'Contents/content.hpf') bad()
  }
  if (zip.has('Contents/header.xml')) {
    const header = requireBody(zip.xml('Contents/header.xml'), 'head')
    if (includes(header, (e) => ['style', 'paraPr', 'charPr'].includes(e.tag) && !visible(e)))
      throw Error('숨긴 서식을 구분하기 어려워요. 보이는 부분만 새 문서로 저장해 주세요.')
  }
  const manifest = zip.xml('Contents/content.hpf')
  if (manifest.tag !== 'package') bad()
  const files = children(required(manifest, 'manifest'), 'item')
  const items = new Map(files.map((f) => [f.attrs.id, f.attrs.href]))
  if (items.size !== files.length) bad()
  const markers: Record<string, string> = {
    lineBreak: '\n',
    tab: '\t',
    fwSpace: ' ',
    nbSpace: ' ',
    hyphen: '-'
  }
  function content(node: E): string {
    return children(node, 'p')
      .filter((p) => shown(p, notes))
      .map((p) =>
        children(p, 'run')
          .filter((r) => shown(r, notes))
          .flatMap((r) =>
            r.children.map((part) => {
              if (!shown(part, notes)) return ''
              if (part.tag === 't')
                return part.children
                  .map((t) =>
                    t.tag === '#text'
                      ? t.value
                      : Object.hasOwn(markers, t.tag)
                        ? markers[t.tag]
                        : ''
                  )
                  .join('')
              if (part.tag === 'tbl')
                return (
                  '\n' +
                  grid(
                    children(part, 'tr'),
                    (cell) =>
                      children(cell, 'subList')
                        .filter((sub) => shown(sub, notes))
                        .map(content)
                        .join(' '),
                    notes
                  ) +
                  '\n'
                )
              if (
                part.tag !== '#text' &&
                (!['ctrl', 'secPr'].includes(part.tag) || includes(part, (n) => n.tag === 't'))
              )
                notes.add(OTHERS)
              return ''
            })
          )
          .join('')
      )
      .join('\n')
      .trim()
  }
  const read = new Set<string>(),
    pages: string[] = []
  for (const ref of children(required(manifest, 'spine'), 'itemref')) {
    const path = items.get(ref.attrs.idref)?.replace(/^Contents\//, '')
    if (path === 'header.xml') continue
    if (!path || !/^section\d+\.xml$/.test(path) || read.has(path)) bad()
    read.add(path)
    if ((ref.attrs.linear ?? 'yes') !== 'yes') {
      notes.add(HIDDEN)
      continue
    }
    const section = requireBody(zip.xml('Contents/' + path), 'sec')
    const body = shown(section, notes) ? content(section) : ''
    if (body) pages.push('[구역 ' + read.size + ']\n' + body)
  }
  return { text: pages.join('\n\n') }
}

function targetPaths(
  zip: OfficeArchive,
  base: string,
  root: string,
  type: string
): Map<string, string> {
  const rels = zip.xml(base + '/_rels/' + root + '.xml.rels')
  if (rels.tag !== 'Relationships') bad()
  const targets = new Map<string, string>()
  for (const link of children(rels, 'Relationship')) {
    const { Id, Target, Type, TargetMode } = link.attrs
    if (!Id || targets.has(Id)) bad()
    const internal =
      (!TargetMode || TargetMode === 'Internal') &&
      [
        'http://schemas.openxmlformats.org/officeDocument/2006/relationships/',
        'http://purl.oclc.org/ooxml/officeDocument/relationships/'
      ].some((prefix) => Type === prefix + type)
    if (internal && !Target) bad()
    targets.set(
      Id,
      internal ? (Target.startsWith('/') ? Target.slice(1) : base + '/' + Target) : ''
    )
  }
  return targets
}

type Bounds = [number, number, number, number]
function frame(shape: E, bounds: Bounds | undefined): Bounds | undefined | false {
  const group = shape.tag === 'grpSp'
  const transform =
    shape.tag === 'graphicFrame'
      ? child(shape, 'xfrm')
      : child(shape, group ? 'grpSpPr' : 'spPr', 'xfrm')
  if (!transform) return bounds
  const off = child(transform, 'off'),
    ext = child(transform, 'ext')
  if (!off && !ext) return bounds
  const x = Number(off?.attrs.x),
    y = Number(off?.attrs.y),
    w = Number(ext?.attrs.cx),
    h = Number(ext?.attrs.cy)
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return false
  let [l, t, r, b] = bounds ?? [x, y, x + w, y + h]
  if (x + w <= l || y + h <= t || x >= r || y >= b) return false
  if (!group) return bounds
  const shift = child(transform, 'chOff'),
    scaled = child(transform, 'chExt')
  const dx = Number(shift?.attrs.x),
    dy = Number(shift?.attrs.y),
    sx = Number(scaled?.attrs.cx),
    sy = Number(scaled?.attrs.cy)
  if (![dx, dy, sx, sy].every(Number.isFinite) || sx <= 0 || sy <= 0 || Number(transform.attrs.rot))
    return false
  if (['true', '1'].includes(transform.attrs.flipH)) [l, r] = [2 * x + w - r, 2 * x + w - l]
  if (['true', '1'].includes(transform.attrs.flipV)) [t, b] = [2 * y + h - b, 2 * y + h - t]
  return [
    dx + ((l - x) * sx) / w,
    dy + ((t - y) * sy) / h,
    dx + ((r - x) * sx) / w,
    dy + ((b - y) * sy) / h
  ]
}

function pptx(zip: OfficeArchive, notes: Notes): OfficeResult {
  const doc = zip.xml('ppt/presentation.xml')
  const targets = targetPaths(zip, 'ppt', 'presentation', 'slide')
  const dims = child(doc, 'sldSz')
  const bounds: Bounds | undefined = dims
    ? [0, 0, Number(dims.attrs.cx), Number(dims.attrs.cy)]
    : undefined
  if (doc.tag !== 'presentation' || (bounds && !bounds.every(Number.isFinite))) bad()
  if (zip.contains('ppt/notesSlides/') || zip.contains('ppt/comments/'))
    notes.add('발표자 노트와 메모는 제외했어요.')
  function ink(style: E | undefined) {
    if (!style) return true
    if (
      visible(style) &&
      !includes(
        style,
        (n) =>
          n.tag === 'noFill' ||
          (['alpha', 'alphaMod'].includes(n.tag) && /^0+(\.0+)?%?$/.test(n.attrs.val))
      )
    )
      return true
    notes.add(HIDDEN)
    return false
  }
  function body(node: E | undefined): string {
    if (!node || !shown(node, notes) || !ink(child(node, 'lstStyle', 'defPPr', 'defRPr'))) return ''
    return children(node, 'p')
      .map((p) => {
        const level = Number(child(p, 'pPr')?.attrs.lvl ?? 0) + 1
        if (
          !shown(p, notes) ||
          !ink(child(p, 'pPr', 'defRPr')) ||
          !ink(child(node, 'lstStyle', 'lvl' + level + 'pPr', 'defRPr'))
        )
          return ''
        return p.children
          .map((run) => {
            if (run.tag === 'br') return '\n'
            if (run.tag === 'fld') notes.add(OTHERS)
            if (run.tag !== 'r' || !shown(run, notes) || !ink(child(run, 'rPr'))) return ''
            return children(run, 't')
              .filter((t) => shown(t, notes))
              .map(literal)
              .join('')
          })
          .join('')
      })
      .join('\n')
      .trim()
  }
  function shapes(group: E, zone: Bounds | undefined): string {
    if (
      !shown(group, notes) ||
      group.children.some((n) => children(n, 'cNvPr').some((info) => !shown(info, notes)))
    )
      return ''
    const text: string[] = []
    for (const shape of group.children) {
      if (['nvGrpSpPr', 'grpSpPr', 'extLst', '#text'].includes(shape.tag)) continue
      if (
        !shown(shape, notes) ||
        shape.children.some((n) => children(n, 'cNvPr').some((info) => !shown(info, notes)))
      )
        continue
      const rect = frame(shape, zone)
      if (rect === false) {
        notes.add('표시 위치를 확인할 수 없는 도형을 제외했어요.')
        continue
      }
      if (shape.tag === 'grpSp') text.push(shapes(shape, rect))
      else if (shape.tag === 'sp') text.push(body(child(shape, 'txBody')))
      else if (shape.tag === 'graphicFrame') {
        const table = child(shape, 'graphic', 'graphicData', 'tbl')
        if (table && shown(table, notes))
          text.push(
            grid(
              children(table, 'tr'),
              (cell) =>
                ['hMerge', 'vMerge'].some((k) => ['true', '1'].includes(cell.attrs[k]))
                  ? ''
                  : body(child(cell, 'txBody')),
              notes
            )
          )
        else notes.add(OTHERS)
      } else notes.add(OTHERS)
    }
    return text.filter(Boolean).join('\n')
  }
  const read = new Set<string>(),
    pages: string[] = []
  for (const ref of children(required(doc, 'sldIdLst'), 'sldId')) {
    const path = targets.get(ref.attrs['r:id'])
    if (!path || !/^ppt\/slides\/slide\d+\.xml$/.test(path) || read.has(path)) bad()
    read.add(path)
    const slide = requireBody(zip.xml(path), 'sld')
    if (!visible(slide) || !visible(ref)) {
      notes.add('숨긴 슬라이드는 제외했어요.')
      continue
    }
    const common = required(slide, 'cSld')
    if (!shown(common, notes)) continue
    const text = shapes(required(common, 'spTree'), bounds)
    if (text) pages.push('[슬라이드 ' + read.size + ']\n' + text)
  }
  return { text: pages.join('\n\n') }
}

function docx(zip: OfficeArchive, notes: Notes): OfficeResult {
  if (
    zip.has('word/styles.xml') &&
    includes(zip.xml('word/styles.xml'), (el) =>
      ['vanish', 'webHidden', 'specVanish'].includes(el.tag)
    )
  )
    throw Error('숨긴 글자 서식이 있는 문서예요. 보이는 부분만 새 파일로 저장해 주세요.')
  const body = required(requireBody(zip.xml('word/document.xml'), 'document'), 'body')
  const content = (p: E) =>
    children(p, 'r')
      .flatMap((r) => {
        if (
          child(r, 'rPr', 'vanish') ||
          child(r, 'rPr', 'webHidden') ||
          child(r, 'rPr', 'specVanish') ||
          !shown(r, notes)
        ) {
          notes.add(HIDDEN)
          return []
        }
        return r.children.map((n) =>
          n.tag === 't' ? literal(n) : n.tag === 'tab' ? '\t' : n.tag === 'br' ? '\n' : ''
        )
      })
      .join('')
  const text = body.children
    .filter((node) => shown(node, notes))
    .map((n) =>
      n.tag === 'p'
        ? content(n)
        : n.tag === 'tbl'
          ? grid(children(n, 'tr'), (cell) => children(cell, 'p').map(content).join(' '), notes)
          : ''
    )
    .filter(Boolean)
    .join('\n')
  if (includes(body, (e) => ['drawing', 'hyperlink', 'sdt', 'object', 'fldSimple'].includes(e.tag)))
    notes.add(OTHERS)
  return { text }
}

function xlsx(zip: OfficeArchive, notes: Notes): OfficeResult {
  if (
    zip.has('xl/styles.xml') &&
    includes(
      zip.xml('xl/styles.xml'),
      (el) => el.tag === 'numFmt' && /(?:^|;)\s*;/.test(el.attrs.formatCode ?? '')
    )
  )
    throw Error('값을 숨기는 숫자 서식이 있어요. 표시할 셀만 CSV로 저장해 주세요.')
  const book = zip.xml('xl/workbook.xml')
  if (book.tag !== 'workbook') bad()
  const links = targetPaths(zip, 'xl', 'workbook', 'worksheet')
  const sheets = children(required(book, 'sheets'), 'sheet')
  const sheet = sheets.find((item) => (item.attrs.state ?? 'visible') === 'visible')
  if (!sheet) throw Error('표시된 시트가 없어요.')
  if (sheets.length > 1) notes.add('첫 번째 표시 시트만 읽었어요.')
  const path = links.get(sheet.attrs['r:id'])
  if (!path || !/^xl\/worksheets\/sheet\d+\.xml$/.test(path)) bad()
  const doc = requireBody(zip.xml(path), 'worksheet')
  const string = (n: E | undefined) =>
    n
      ? n.children
          .map((t) => (t.tag === 't' ? literal(t) : t.tag === 'r' ? literal(child(t, 't')) : ''))
          .join('')
      : ''
  const strings = zip.has('xl/sharedStrings.xml')
    ? children(zip.xml('xl/sharedStrings.xml'), 'si').map(string)
    : []
  const hidden = new Set<number>()
  for (const c of children(child(doc, 'cols'), 'col')) {
    if (visible(c) && Number(c.attrs.width) !== 0) continue
    const min = Number(c.attrs.min),
      max = Number(c.attrs.max)
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 1 || max < min) bad()
    for (let i = min; i <= Math.min(max, 256); i++) hidden.add(i)
    notes.add(HIDDEN)
  }
  const rows: string[][] = []
  let width = 0,
    length = 0
  for (const row of children(required(doc, 'sheetData'), 'row')) {
    if (!shown(row, notes) || Number(row.attrs.ht) === 0) continue
    const cells: string[] = []
    for (const c of children(row, 'c')) {
      const ref = /^([A-Z]{1,3})[1-9]\d*$/.exec(c.attrs.r)
      if (!ref) bad()
      let index = 0
      for (const letter of ref[1]) index = index * 26 + letter.charCodeAt(0) - 64
      if (hidden.has(index) || !shown(c, notes)) continue
      if (child(c, 'f') || c.attrs.t === 'e')
        throw Error('수식이나 오류가 있는 표예요. 값을 확인한 CSV 사본을 사용해 주세요.')
      let value = literal(child(c, 'v'))
      if (c.attrs.t === 's') value = strings[Number(value)] ?? bad()
      if (c.attrs.t === 'inlineStr') value = string(child(c, 'is'))
      if (c.attrs.t === 'b') value = value === '1' ? 'TRUE' : 'FALSE'
      if (!value) continue
      if (index > 256) bad()
      length += value.length
      if (length > ROOM_TEXT_LIMIT) throw Error(TOO_LONG)
      cells[index - 1] = value
      width = Math.max(width, index)
    }
    if (cells.length) rows.push(cells)
    if (rows.length > 2001) throw Error('2,000행 이내의 시트를 사용해 주세요.')
  }
  const columns = Array.from({ length: width }, (_, i) => i).filter((i) => !hidden.has(i + 1))
  if (!rows.length || columns.length > 32) throw Error('본 내용을 32열 이내의 표로 저장해 주세요.')
  const matrix = rows.map((row) => columns.map((i) => row[i] ?? ''))
  notes.add('셀에 저장된 값을 읽었어요. 날짜와 통화 등 표시 형식은 다를 수 있어요.')
  return { text: toDelimited(matrix), table: roomTable(matrix) }
}

export function officeText(
  extension: string,
  bytes: Buffer
): OfficeResult & { warnings: string[] } {
  try {
    const zip = new OfficeArchive(bytes)
    if (zip.has('_rels/.rels') && extension !== 'hwpx') {
      const roots = children(zip.xml('_rels/.rels'), 'Relationship').filter((e) =>
        e.attrs.Type?.endsWith('/officeDocument')
      )
      const expected =
        extension === 'docx'
          ? 'word/document.xml'
          : extension === 'pptx'
            ? 'ppt/presentation.xml'
            : 'xl/workbook.xml'
      if (
        roots.length !== 1 ||
        roots[0].attrs.TargetMode === 'External' ||
        roots[0].attrs.Target?.replace(/^\//, '') !== expected
      )
        bad()
    }
    const notes = new Set<string>()
    if (extension !== 'xlsx') notes.add(BASIC)
    const parsed =
      extension === 'hwpx'
        ? hwpx(zip, notes)
        : extension === 'pptx'
          ? pptx(zip, notes)
          : extension === 'docx'
            ? docx(zip, notes)
            : xlsx(zip, notes)
    return { ...parsed, warnings: [...notes] }
  } catch (error) {
    if (error instanceof Error && /[가-힣]/.test(error.message) && !('code' in error)) throw error
    throw Error(BAD_DOCUMENT)
  }
}
