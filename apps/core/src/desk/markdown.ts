// Markdown on one side, the blocks of an editable document on the other.
// Aibo writes and reads Markdown. The user sees and edits headings, lists,
// checklists, tables and code. Block shapes match BlockSuite 0.22.4 as written
// by its own editor and Markdown adapter (affine-model, MIT).
import { randomUUID } from 'node:crypto'
import { parentPort, workerData } from 'node:worker_threads'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmStrikethroughFromMarkdown } from 'mdast-util-gfm-strikethrough'
import { gfmTableFromMarkdown } from 'mdast-util-gfm-table'
import { gfmTaskListItemFromMarkdown } from 'mdast-util-gfm-task-list-item'
import { cjkFriendlyExtension } from 'micromark-extension-cjk-friendly'
import { gfmStrikethroughCjkFriendly } from 'micromark-extension-cjk-friendly-gfm-strikethrough'
import { gfmTable } from 'micromark-extension-gfm-table'
import { gfmTaskListItem } from 'micromark-extension-gfm-task-list-item'
import * as Y from 'yjs'
import { tr, word } from '@aibo/words'
import { start } from '@aibo/words/start'

type Style = { bold?: true; italic?: true; strike?: true; code?: true; link?: string }
export type Run = { insert: string; attributes?: Style }
export type Piece =
  | { kind: 'paragraph'; type: string; runs: Run[]; children: Piece[] }
  | {
      kind: 'list'
      type: 'bulleted' | 'numbered' | 'todo'
      runs: Run[]
      checked: boolean
      order: number | null
      children: Piece[]
    }
  | { kind: 'code'; text: string; language: string | null }
  | { kind: 'table'; rows: Run[][][] }
  | { kind: 'divider' }
export type Block = Y.Map<unknown>

type Tree = ReturnType<typeof fromMarkdown>
type Node = Tree | Tree['children'][number]

function address(value: string) {
  try {
    const url = new URL(value)
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) && !url.username && !url.password
      ? value
      : undefined
  } catch {}
}

function runs(nodes: readonly any[], source: string, style: Style = {}): Run[] {
  return nodes.flatMap((node): Run[] => {
    const plain = (insert: string, extra: Style = {}): Run[] => {
      const attributes = { ...style, ...extra }
      return insert ? [Object.keys(attributes).length ? { insert, attributes } : { insert }] : []
    }
    switch (node.type) {
      case 'text':
        return plain(node.value)
      case 'strong':
        return runs(node.children, source, { ...style, bold: true })
      case 'emphasis':
        return runs(node.children, source, { ...style, italic: true })
      case 'delete':
        return runs(node.children, source, { ...style, strike: true })
      case 'inlineCode':
        return plain(node.value, { code: true })
      case 'break':
        return plain('\n')
      case 'link': {
        const link = address(node.url)
        return runs(node.children, source, link ? { ...style, link } : style)
      }
      case 'image': {
        // Never fetch an address just because a text mentions it.
        const link = address(node.url)
        return plain(node.alt || node.url, link ? { link } : {})
      }
      default:
        return plain(source.slice(node.position?.start.offset, node.position?.end.offset))
    }
  })
}

/** A line of its own stays one, also when the text has no blank lines. */
function split(all: Run[]) {
  const lines: Run[][] = [[]]
  for (const run of all)
    run.insert.split('\n').forEach((insert, i) => {
      if (i) lines.push([])
      if (insert) lines.at(-1)!.push({ ...run, insert })
    })
  return lines
}
const paragraph = (type: string, value: Run[]): Piece => ({
  kind: 'paragraph',
  type,
  runs: value,
  children: []
})

function pieces(nodes: readonly Node[], source: string): Piece[] {
  return nodes.flatMap((node): Piece[] => {
    switch (node.type) {
      case 'paragraph':
        return split(runs(node.children, source)).map((line) => paragraph('text', line))
      case 'heading':
        return [paragraph('h' + node.depth, runs(node.children, source))]
      case 'thematicBreak':
        return [{ kind: 'divider' }]
      case 'code':
        return [{ kind: 'code', text: node.value, language: language(node.lang) }]
      case 'table':
        return [
          {
            kind: 'table',
            rows: node.children.map((r) => r.children.map((c) => runs(c.children, source)))
          }
        ]
      case 'blockquote': {
        // One quotation is one block. Anything else inside follows it.
        const inner = pieces(node.children, source)
        const quote: Run[] = []
        const rest: Piece[] = []
        for (const piece of inner)
          if (piece.kind === 'paragraph')
            quote.push(...(quote.length ? [{ insert: '\n' }] : []), ...piece.runs)
          else rest.push(piece)
        return [...(quote.length ? [paragraph('quote', quote)] : []), ...rest]
      }
      case 'list': {
        const outside: Piece[] = []
        const items = node.children.map((item, i): Piece => {
          const [first, ...others] = item.children
          const own = first?.type === 'paragraph'
          const children = pieces(own ? others : item.children, source).filter((piece) => {
            // The editor keeps tables on the page itself.
            const fits = piece.kind !== 'table' && piece.kind !== 'divider'
            if (!fits) outside.push(piece)
            return fits
          })
          const task = typeof item.checked === 'boolean'
          return {
            kind: 'list',
            type: task ? 'todo' : node.ordered ? 'numbered' : 'bulleted',
            runs: own ? runs(first.children, source) : [],
            checked: !!item.checked,
            order: !task && node.ordered ? (node.start ?? 1) + i : null,
            children
          }
        })
        return [...items, ...outside]
      }
      default: {
        const text = source.slice(node.position?.start.offset, node.position?.end.offset)
        return text ? [paragraph('text', [{ insert: text }])] : []
      }
    }
  })
}

// The editor renames short names to its own as soon as a page opens. Using its
// names from the start keeps opening a page from counting as a change.
const languages: Record<string, string> = {
  'c#': 'csharp',
  'c++': 'cpp',
  bash: 'shellscript',
  cjs: 'javascript',
  console: 'shellsession',
  cs: 'csharp',
  dockerfile: 'docker',
  gql: 'graphql',
  js: 'javascript',
  kt: 'kotlin',
  makefile: 'make',
  md: 'markdown',
  mjs: 'javascript',
  mmd: 'mermaid',
  properties: 'ini',
  ps: 'powershell',
  ps1: 'powershell',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  sh: 'shellscript',
  shell: 'shellscript',
  tf: 'terraform',
  ts: 'typescript',
  yml: 'yaml',
  zsh: 'shellscript'
}
function language(name?: string | null) {
  const known = name?.toLowerCase()
  return known ? (languages[known] ?? known) : null
}

export function parse(source: string): Piece[] {
  const text = source.replace(/\r\n?/g, '\n')
  const tree = fromMarkdown(text, {
    extensions: [
      // Markup and hidden definitions stay visible as the text they are.
      { disable: { null: ['htmlFlow', 'htmlText', 'definition', 'codeIndented'] } },
      gfmTable(),
      // Korean and Japanese put particles right after a mark: **"유지"**로
      cjkFriendlyExtension(),
      gfmStrikethroughCjkFriendly({ singleTilde: false }),
      gfmTaskListItem()
    ],
    mdastExtensions: [
      gfmTableFromMarkdown(),
      gfmStrikethroughFromMarkdown(),
      gfmTaskListItemFromMarkdown()
    ]
  })
  return pieces(tree.children, text)
}

export const words = (value: Run[]) => value.map((run) => run.insert).join('')

/** Web pages a text refers to, in reading order. */
export function addresses(all: Piece[]) {
  const found: { url: string; title: string }[] = []
  const add = (value: Run[]) => {
    for (const { insert, attributes } of value)
      if (attributes?.link && /^https?:/i.test(attributes.link) && URL.canParse(attributes.link)) {
        const url = new URL(attributes.link)
        url.hash = ''
        if (!found.some((x) => x.url === url.href)) found.push({ url: url.href, title: insert.trim() })
      }
  }
  const walk = (pieces: Piece[]) => {
    for (const piece of pieces) {
      if (piece.kind === 'table') piece.rows.flat().forEach(add)
      else if ('runs' in piece) {
        add(piece.runs)
        walk(piece.children)
      }
    }
  }
  walk(all)
  return found
}

/** The searchable text, line by line as the editor itself reports it. */
export function plain(all: Piece[]): string[] {
  return all.flatMap((piece) => {
    switch (piece.kind) {
      case 'divider':
        return []
      case 'code':
        return [piece.text]
      case 'table':
        return piece.rows.map((row) => row.map(words).join('\t'))
      default:
        return [words(piece.runs), ...plain(piece.children)]
    }
  })
}

const digits = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
// The same ordered keys as the fractional-indexing package that the editor uses.
function order(i: number) {
  if (i < 62) return 'a' + digits[i]
  i -= 62
  return i < 3844 ? 'b' + digits[Math.floor(i / 62)] + digits[i % 62] : 'c' + digits[0] + 'zz'
}

function rich(value: Run[]) {
  const text = new Y.Text()
  if (value.length) text.applyDelta(value)
  return text
}
const text = (piece: Piece) =>
  piece.kind === 'code'
    ? piece.text
      ? [{ insert: piece.text }]
      : []
    : 'runs' in piece
      ? piece.runs
      : []

/** Adds the blocks and returns the ids their parent has to list. */
export function write(blocks: Y.Map<Block>, all: Piece[]): string[] {
  return all.map((piece) => {
    const id = randomUUID()
    const children = 'children' in piece ? write(blocks, piece.children) : []
    const block: Block = new Y.Map()
    blocks.set(id, block)
    block.set('sys:id', id)
    block.set('sys:flavour', 'affine:' + piece.kind)
    block.set('sys:version', 1)
    block.set('sys:children', Y.Array.from(children))
    fill(block, piece)
    return id
  })
}

/** Gives an existing block the content of a piece of the same kind. */
export function fill(block: Block, piece: Piece) {
  const set = (key: string, value: unknown) => {
    if (block.get('prop:' + key) !== value) block.set('prop:' + key, value)
  }
  if (piece.kind === 'divider') return
  if (piece.kind === 'table') {
    const cell = () => randomUUID().slice(0, 8)
    const columns = Array.from({ length: Math.max(0, ...piece.rows.map((r) => r.length)) }, cell)
    columns.forEach((id, i) => {
      set(`columns.${id}.columnId`, id)
      set(`columns.${id}.order`, order(i))
    })
    piece.rows.forEach((row, i) => {
      const id = cell()
      set(`rows.${id}.rowId`, id)
      set(`rows.${id}.order`, order(i))
      columns.forEach((column, n) => set(`cells.${id}:${column}.text`, rich(row[n] ?? [])))
    })
    return
  }
  if (piece.kind !== 'code') set('type', piece.type)
  const current = block.get('prop:text')
  if (current instanceof Y.Text) {
    current.delete(0, current.length)
    if (text(piece).length) current.applyDelta(text(piece))
  } else set('text', rich(text(piece)))
  if (piece.kind === 'code') {
    set('language', piece.language)
    set('wrap', block.get('prop:wrap') ?? false)
    set('caption', block.get('prop:caption') ?? '')
    return
  }
  if (piece.kind === 'list') {
    set('checked', piece.checked)
    set('order', piece.order)
  }
  set('collapsed', false)
}

// Equal to seed() in packages/canvas-bridge/editor/document.ts, operation by
// operation. A window that has the empty page open can then merge what Aibo
// writes into it. editor.test.ts compares the two.
export function seed(value: string) {
  const doc = new Y.Doc({ gc: false })
  doc.clientID = 0
  const blocks = doc.getMap<Block>('blocks')
  function add(
    id: string,
    flavour: string,
    version: number,
    props: [string, unknown][],
    parent?: Block
  ) {
    const block: Block = new Y.Map()
    block.set('sys:id', id)
    block.set('sys:flavour', 'affine:' + flavour)
    block.set('sys:version', version)
    block.set('sys:children', new Y.Array())
    for (const [key, item] of props) block.set('prop:' + key, item)
    blocks.set(id, block)
    if (parent) children(parent).push([id])
    return block
  }
  const map = (entries: [string, unknown][]) => new Y.Map(entries)
  const page = add('page', 'page', 2, [['title', new Y.Text()]])
  add(
    'surface',
    'surface',
    5,
    [
      [
        'elements',
        map([
          ['type', '$blocksuite:internal:native$'],
          ['value', new Y.Map()]
        ])
      ]
    ],
    page
  )
  const note = add(
    'note',
    'note',
    1,
    [
      ['xywh', '[0,0,660,128]'],
      [
        'background',
        map([
          ['dark', '#252525'],
          ['light', '#ffffff']
        ])
      ],
      ['index', 'a0'],
      ['lockedBySelf', false],
      ['hidden', false],
      ['displayMode', 'both'],
      [
        'edgeless',
        map([
          [
            'style',
            map([
              ['borderRadius', 8],
              ['borderSize', 4],
              ['borderStyle', 'none'],
              ['shadowType', '--affine-note-shadow-box']
            ])
          ]
        ])
      ]
    ],
    page
  )
  value.split(/\r\n?|\n/).forEach((line, i) =>
    add(
      'p-' + i,
      'paragraph',
      1,
      [
        ['type', 'text'],
        ['text', new Y.Text(line)],
        ['collapsed', false]
      ],
      note
    )
  )
  return doc
}

/** A new document from Markdown. A first heading that repeats its title is left out. */
export function compose(markdown: string, title: string) {
  const all = parse(markdown)
  const [first] = all
  if (first?.kind === 'paragraph' && first.type === 'h1' && words(first.runs).trim() === title.trim())
    all.shift()
  if (!all.length) all.push(paragraph('text', []))
  const doc = seed('')
  try {
    doc.clientID = new Y.Doc().clientID
    doc.transact(() => {
      const blocks = doc.getMap<Block>('blocks')
      const list = children(blocks.get('note')!)
      list.delete(0, list.length)
      blocks.delete('p-0')
      list.push(write(blocks, all))
    })
    return {
      snapshot: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64'),
      plainText: plain(all).join('\n'),
      markdown: print(all)
    }
  } finally {
    doc.destroy()
  }
}

export function children(block: Block): Y.Array<string> {
  const ids = block.get('sys:children')
  if (!(ids instanceof Y.Array)) throw Error('invalid_children')
  return ids
}

/** The block as Markdown can say it. Undefined for anything only the editor can hold. */
export function describe(blocks: Y.Map<Block>, id: string, depth = 0): Piece | undefined {
  const block = blocks.get(id)
  if (!block || depth > 40) return
  const kind = String(block.get('sys:flavour')).replace(/^affine:/, '')
  if (kind === 'divider') return { kind }
  if (kind === 'table') {
    const pick = (group: string, key: string) =>
      [...block.keys()]
        .filter((k) => k.startsWith(`prop:${group}.`) && k.endsWith('.' + key))
        .map((k) => {
          const name = String(block.get(k))
          return { name, at: String(block.get(`prop:${group}.${name}.order`)) }
        })
        .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    const columns = pick('columns', 'columnId')
    const rows = pick('rows', 'rowId').map((row) =>
      columns.map((column) => delta(block.get(`prop:cells.${row.name}:${column.name}.text`)))
    )
    return rows.every((row) => row.every((c) => c)) ? { kind, rows: rows as Run[][][] } : undefined
  }
  if (kind !== 'paragraph' && kind !== 'list' && kind !== 'code') return
  const value = delta(block.get('prop:text'))
  if (!value) return
  if (kind === 'code') {
    if (block.get('prop:caption')) return
    const language = block.get('prop:language')
    return { kind, text: words(value), language: typeof language === 'string' ? language : null }
  }
  const inner = children(block).map((child) => describe(blocks, child, depth + 1))
  if (inner.some((piece) => !piece)) return
  const type = String(block.get('prop:type') ?? 'text')
  if (kind === 'paragraph') return { kind, type, runs: value, children: inner as Piece[] }
  const number = block.get('prop:order')
  return {
    kind,
    type: type === 'numbered' || type === 'todo' ? type : 'bulleted',
    runs: value,
    checked: !!block.get('prop:checked'),
    order: typeof number === 'number' ? number : null,
    children: inner as Piece[]
  }
}
function delta(value: unknown): Run[] | undefined {
  if (!(value instanceof Y.Text)) return
  const all: Run[] = []
  for (const { insert, attributes } of value.toDelta()) {
    if (typeof insert !== 'string') return
    const { bold, italic, strike, code, link, ...other } = attributes ?? {}
    // A mention, a colour or a formula exists only in the editor.
    if (Object.values(other).some((v) => v != null && v !== false)) return
    const style: Style = {
      ...(bold && { bold }),
      ...(italic && { italic }),
      ...(strike && { strike }),
      ...(code && { code }),
      ...(typeof link === 'string' && link && { link })
    }
    all.push(Object.keys(style).length ? { insert, attributes: style } : { insert })
  }
  return all
}

const marks = [
  ['link', ''],
  ['strike', '~~'],
  ['italic', '*'],
  ['bold', '**']
] as const
// Neighbours that share a mark share its signs: ~~**a** b~~, not ~~**a**~~~~ b~~.
function inline(value: Run[], depth = 0): string {
  if (depth === marks.length)
    return value.map((run) => (run.attributes?.code ? '`' + run.insert + '`' : run.insert)).join('')
  const [name, sign] = marks[depth]
  let out = ''
  for (let i = 0; i < value.length;) {
    const mark = value[i].attributes?.[name]
    const start = i
    while (i < value.length && value[i].attributes?.[name] === mark) i++
    const text = inline(value.slice(start, i), depth + 1)
    // Marks may not touch spaces: ** 굵게** is not bold.
    const [, before, body, after] = text.match(/^(\s*)([\s\S]*?)(\s*)$/)!
    if (!mark || !body) out += text
    else if (name === 'link') out += before + '[' + body + '](' + mark + ')' + after
    else out += before + sign + body + sign + after
  }
  return out
}
const indent = (value: string, by: string) =>
  value
    .split('\n')
    .map((line) => (line ? by + line : line))
    .join('\n')

export function print(all: Piece[]): string {
  let out = ''
  all.forEach((piece, i) => {
    const last = all[i - 1]
    if (last) out += last.kind === 'list' && piece.kind === 'list' ? '\n' : '\n\n'
    switch (piece.kind) {
      case 'divider':
        out += '---'
        break
      case 'code': {
        const fence = piece.text.includes('```') ? '~~~~' : '```'
        out += fence + (piece.language ?? '') + '\n' + piece.text + '\n' + fence
        break
      }
      case 'table': {
        const rows = piece.rows.map(
          (row) =>
            '| ' + row.map((c) => inline(c).replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ') + ' |'
        )
        rows.splice(1, 0, '|' + ' --- |'.repeat(piece.rows[0]?.length ?? 0))
        out += rows.join('\n')
        break
      }
      case 'list': {
        const mark =
          piece.type === 'todo'
            ? piece.checked
              ? '- [x] '
              : '- [ ] '
            : piece.type === 'numbered'
              ? (piece.order ?? 1) + '. '
              : '- '
        const by = piece.type === 'numbered' ? '   ' : '  '
        out += mark + indent(inline(piece.runs), by).trimStart()
        if (piece.children.length)
          out += (piece.children[0].kind === 'list' ? '\n' : '\n\n') + indent(print(piece.children), by)
        break
      }
      default: {
        const body = inline(piece.runs)
        const depth = /^h([1-6])$/.exec(piece.type)?.[1]
        out += depth
          ? '#'.repeat(Number(depth)) + ' ' + body
          : piece.type === 'quote'
            ? body.replace(/^/gm, '> ')
            : body
        if (piece.children.length) out += '\n\n' + print(piece.children)
      }
    }
  })
  return out
}

/** The whole document as Markdown. What only the editor can hold is named in brackets. */
export function transcript(doc: Y.Doc, limit = Infinity) {
  const blocks = doc.getMap<Block>('blocks')
  const page = [...blocks.values()].find((b) => b.get('sys:flavour') === 'affine:page')
  if (!page) return ''
  const all: Piece[] = []
  let size = 0
  const seen = new Set<string>()
  const visit = (id: string) => {
    if (seen.has(id) || size > limit) return
    seen.add(id)
    const block = blocks.get(id)
    if (!block) return
    const kind = String(block.get('sys:flavour')).replace(/^affine:/, '')
    if (kind === 'surface') return
    const piece = kind === 'note' ? undefined : describe(blocks, id)
    if (piece) {
      all.push(piece)
      size += plain([piece]).join('\n').length
      return
    }
    const substitute = kind === 'note' ? undefined : standIn(block)
    if (substitute) {
      all.push(substitute)
      size += words(substitute.runs).length
    }
    children(block).forEach(visit)
  }
  children(page).forEach(visit)
  return print(all)
}
function standIn(block: Block): Extract<Piece, { kind: 'paragraph' }> | undefined {
  const kind = String(block.get('sys:flavour')).replace(/^affine:/, '')
  const value = block.get('prop:text')
  const label = [
    value instanceof Y.Text ? prose(value) : '',
    block.get('prop:title'),
    block.get('prop:name')
  ]
    .filter((v) => v && String(v).trim())
    .map(String)
    .join(' ')
  if (value instanceof Y.Text) {
    const type = kind === 'paragraph' ? String(block.get('prop:type') ?? 'text') : 'text'
    return label ? { kind: 'paragraph', type, runs: [{ insert: label }], children: [] } : undefined
  }
  const name = '[' + (names[kind] ? tr(names[kind]) : kind) + (label && ': ' + label) + ']'
  return { kind: 'paragraph', type: 'text', runs: [{ insert: name }], children: [] }
}
const names: Record<string, string> = {
  image: word('Picture'),
  attachment: word('File'),
  database: word('Database'),
  bookmark: word('Link'),
  'embed-linked-doc': word('Document'),
  'embed-synced-doc': word('Document')
}
const prose = (value: Y.Text) =>
  value
    .toDelta()
    .map((part: { insert: unknown; attributes?: { reference?: unknown } }) =>
      part.attributes?.reference || typeof part.insert !== 'string' ? tr('Linked document') : part.insert
    )
    .join('')

/** Two blocks that read the same in Markdown are the same. */
export const same = (piece: Piece) => print(parse(print([piece])))

// Brings a page to the given Markdown and touches only what differs. Unchanged
// blocks keep their identity, and images, files and drawings that Markdown
// cannot express stay where the user put them. False if that is not possible.
export function revise(blocks: Y.Map<Block>, note: Block, next: Piece[]) {
  const list = children(note)
  const old = list.toArray().map((id) => ({ id, piece: describe(blocks, id) }))
  // Aibo reads a picture as its name in brackets. Finding that name in the new
  // text means the picture, so the name itself is never written into the page.
  const fixed = new Set<string>()
  const left = old.map(({ id, piece }, i) => {
    const seen = piece ?? standIn(blocks.get(id)!)
    const key = seen ? same(seen) : '\0' + i
    if (!piece) fixed.add(key)
    return key
  })
  let right = next.map(same)
  if (fixed.size) {
    const pairs = common(left, right)
    const found = new Set(pairs.map(([i]) => i))
    // A sentence with a mention in it is prose. It may not be dropped or doubled.
    if (old.some(({ id, piece }, i) => !piece && !found.has(i) && blocks.get(id)!.has('prop:text')))
      return false
    const matched = new Set(pairs.map(([, j]) => j))
    next = next.filter((_, j) => matched.has(j) || !fixed.has(right[j]))
    right = next.map(same)
  }
  const kept = common(left, right)
  const result: string[] = []
  let o = 0
  let n = 0
  function gap(untilOld: number, untilNew: number) {
    for (; o < untilOld; o++) {
      const { id, piece } = old[o]
      if (!piece) {
        result.push(id)
        continue
      }
      const with_ = n < untilNew ? next[n++] : undefined
      if (
        with_ &&
        with_.kind === piece.kind &&
        with_.kind !== 'table' &&
        !('children' in with_ && with_.children.length) &&
        !('children' in piece && piece.children.length)
      ) {
        fill(blocks.get(id)!, with_)
        result.push(id)
      } else {
        drop(blocks, id)
        if (with_) result.push(...write(blocks, [with_]))
      }
    }
    if (n < untilNew) {
      result.push(...write(blocks, next.slice(n, untilNew)))
      n = untilNew
    }
  }
  for (const [i, j] of kept) {
    gap(i, j)
    result.push(old[i].id)
    o = i + 1
    n = j + 1
  }
  gap(old.length, next.length)
  const before = list.toArray()
  if (before.join('\n') === result.join('\n')) return true
  // Replace only the part of the order that changed.
  let start = 0
  while (start < before.length && before[start] === result[start]) start++
  let end = 0
  while (
    end < before.length - start &&
    end < result.length - start &&
    before[before.length - 1 - end] === result[result.length - 1 - end]
  )
    end++
  list.delete(start, before.length - start - end)
  list.insert(start, result.slice(start, result.length - end))
  return true
}
export function drop(blocks: Y.Map<Block>, id: string) {
  const block = blocks.get(id)
  if (!block) return
  for (const child of children(block).toArray()) drop(blocks, child)
  blocks.delete(id)
}
function common(a: string[], b: string[]) {
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++
  const pairs: [number, number][] = Array.from({ length: head }, (_, i) => [i, i])
  const rows = a.length - head - tail
  const cols = b.length - head - tail
  if (rows * cols <= 1_000_000) {
    const best = Array.from({ length: rows + 1 }, () => new Uint32Array(cols + 1))
    for (let i = rows - 1; i >= 0; i--)
      for (let j = cols - 1; j >= 0; j--)
        best[i][j] =
          a[head + i] === b[head + j] ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1])
    for (let i = 0, j = 0; i < rows && j < cols;)
      if (a[head + i] === b[head + j]) pairs.push([head + i++, head + j++])
      else if (best[i + 1][j] >= best[i][j + 1]) i++
      else j++
  }
  for (let i = tail; i > 0; i--) pairs.push([a.length - i, b.length - i])
  return pairs
}

/** Decoding saved bytes belongs off the request thread. See snapshots.ts. A thread knows no
 * language of its own, so each job says in which one a picture or a file is named. */
export const decoder = new URL(import.meta.url)
if (parentPort && workerData?.operation === 'read-document') {
  const port = parentPort
  type Job = { data: Uint8Array; limit?: number; language: string }
  port.on('message', async ({ data, limit, language }: Job) => {
    await start(language)
    const doc = new Y.Doc({ gc: false })
    let markdown: string | undefined
    try {
      Y.applyUpdate(doc, data)
      // A delta requiring a missing ancestor is not a recoverable save point.
      if (doc.share.size > 0 && !doc.store.pendingStructs && !doc.store.pendingDs) {
        markdown = ''
        // An unknown layout is still a valid save. It only has no excerpt.
        try {
          markdown = transcript(doc, limit)
        } catch {}
      }
    } catch {
    } finally {
      doc.destroy()
    }
    port.postMessage(markdown)
  })
}
