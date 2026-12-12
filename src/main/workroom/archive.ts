import { crc32, inflateRawSync } from 'node:zlib'
import { XMLParser, XMLValidator } from 'fast-xml-parser'

export const BAD_DOCUMENT =
  '문서 구조나 읽기 순서를 확인할 수 없어요. 암호 없는 사본을 다시 저장해 주세요.'
const BIG = '문서 안의 압축된 자료가 너무 많아요. 필요한 부분만 별도 파일에 넣어 주세요.'
const UNSAFE = '암호, 매크로 또는 안전하지 않은 XML이 있는 문서는 읽지 않아요.'
const XML_LIMIT = 4 * 1024 * 1024

type Entry = { offset: number; length: number; method: number; size: number; checksum: number }
export type ElementNode = {
  tag: string
  attrs: Record<string, string>
  children: ElementNode[]
  value: string
}

function check(ok: unknown, reason = BAD_DOCUMENT): asserts ok {
  if (!ok) throw Error(reason)
}

function unescape(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos|#\d{1,7}|#x[a-fA-F\d]{1,6});/g, (_, id: string) => {
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
    if (id[0] !== '#') return named[id]
    const code = id[1] === 'x' ? parseInt(id.slice(2), 16) : Number(id.slice(1))
    check(code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff))
    return String.fromCodePoint(code)
  })
}

type OrderedNode = Record<string, unknown>

function ordered(raw: OrderedNode[], depth = 0): ElementNode[] {
  check(depth <= 64, BIG)
  const out: ElementNode[] = []
  for (const record of raw) {
    const name = Object.keys(record).find((k) => k !== ':@')
    if (!name || name.startsWith('?')) continue
    const attr: Record<string, string> = Object.create(null)
    for (const [key, value] of Object.entries(record[':@'] ?? {}))
      attr[key.replace(/^@_/, '')] = unescape(String(value))
    const inner = record[name]
    if (name === '#text' && !String(inner).trim() && depth === 0) continue
    out.push({
      tag: name.split(':').pop()!,
      attrs: attr,
      value: name === '#text' ? unescape(String(inner)) : '',
      children: Array.isArray(inner) ? ordered(inner, depth + 1) : []
    })
  }
  return out
}

/** Read only named Office parts. No extraction to paths, external resources, DTDs or macros. */
export class OfficeArchive {
  private readonly entries = new Map<string, Entry>()
  private expanded = 0

  constructor(private readonly bytes: Buffer) {
    const u16 = (at: number) => bytes.readUInt16LE(at)
    const u32 = (at: number) => bytes.readUInt32LE(at)
    const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
    check(
      end >= 0 &&
        end + 22 <= bytes.length &&
        end + 22 + u16(end + 20) === bytes.length &&
        u32(end + 4) === 0
    )
    const count = u16(end + 10)
    check(count > 0 && count <= 600, BIG)
    check(count === u16(end + 8))
    let pos = u32(end + 16)
    check(pos + u32(end + 12) === end)
    const names = new Set<string>()
    const central = pos
    for (let i = 0; i < count; i++) {
      check(pos + 46 <= end && u32(pos) === 0x02014b50)
      const flags = u16(pos + 8),
        method = u16(pos + 10),
        length = u32(pos + 20),
        size = u32(pos + 24)
      const nameLength = u16(pos + 28),
        local = u32(pos + 42)
      check(!(flags & 0x2041) && (method === 0 || method === 8), UNSAFE)
      check(
        nameLength > 0 && nameLength <= 512 && pos + 46 + nameLength <= end && local + 30 <= central
      )
      const encoded = bytes.subarray(pos + 46, pos + 46 + nameLength)
      const name = encoded.toString('utf8')
      const key = name.toLowerCase()
      check(
        !names.has(key) &&
          !/[\0\\:]/.test(name) &&
          name
            .replace(/\/$/, '')
            .split('/')
            .every((segment) => segment && segment !== '.' && segment !== '..')
      )
      check(!/vbaproject|vbadata|\/activex\//i.test(name), UNSAFE)
      names.add(key)
      check(
        u32(local) === 0x04034b50 &&
          u16(local + 6) === flags &&
          u16(local + 8) === method &&
          u16(local + 26) === nameLength &&
          bytes.subarray(local + 30, local + 30 + nameLength).equals(encoded)
      )
      const offset = local + 30 + nameLength + u16(local + 28)
      check(offset + length <= central)
      this.expanded += size
      check(this.expanded <= 32 * 1024 * 1024, BIG)
      this.entries.set(name, { offset, length, size, method, checksum: u32(pos + 16) })
      pos += 46 + nameLength + u16(pos + 30) + u16(pos + 32)
    }
    check(pos === end)
    if (this.has('[Content_Types].xml')) {
      const types = this.xml('[Content_Types].xml')
      check(
        !types.children.some((node) =>
          /macroenabled|vba|activex/i.test(node.attrs.ContentType ?? '')
        ),
        UNSAFE
      )
    }
  }

  has(path: string): boolean {
    return this.entries.has(path)
  }
  contains(prefix: string): boolean {
    return [...this.entries.keys()].some((name) => name.startsWith(prefix))
  }

  read(path: string): string {
    const part = this.entries.get(path)
    check(part)
    check(part.size <= XML_LIMIT, BIG)
    const compressed = this.bytes.subarray(part.offset, part.offset + part.length)
    const raw =
      part.method === 0
        ? compressed
        : inflateRawSync(compressed, { maxOutputLength: Math.max(1, part.size) })
    check(raw.length === part.size && crc32(raw) === part.checksum)
    const encoding =
      raw[0] === 255 && raw[1] === 254
        ? 'utf-16le'
        : raw[0] === 254 && raw[1] === 255
          ? 'utf-16be'
          : 'utf-8'
    return new TextDecoder(encoding, { fatal: true }).decode(raw)
  }

  xml(path: string): ElementNode {
    const text = this.read(path)
    check(!/<!\s*(DOCTYPE|ENTITY)|<\s*(?:\w+:)?include\b/i.test(text), UNSAFE)
    let depth = 0,
      nodes = 0
    for (const mark of text.matchAll(/<([^\s>!?\x00][^<>]{0,16384})>/g)) {
      if (mark[1][0] === '/') depth--
      else if (!mark[1].endsWith('/')) depth++
      check(++nodes <= 130_000 && depth <= 64, BIG)
    }
    check(XMLValidator.validate(text) === true)
    const parser = new XMLParser({
      preserveOrder: true,
      ignoreAttributes: false,
      trimValues: false,
      parseTagValue: false,
      parseAttributeValue: false,
      processEntities: false,
      ignoreDeclaration: true
    })
    const tree = ordered(parser.parse(text))
    check(tree.length === 1)
    return tree[0]
  }
}

export function children(node: ElementNode | undefined, tag: string): ElementNode[] {
  return node?.children.filter((el) => el.tag === tag) ?? []
}

export function child(node: ElementNode | undefined, ...tags: string[]): ElementNode | undefined {
  for (const tag of tags) {
    const matches = children(node, tag)
    check(matches.length <= 1)
    node = matches[0]
  }
  return node
}

export function required(node: ElementNode | undefined, ...tags: string[]): ElementNode {
  const result = child(node, ...tags)
  check(result)
  return result
}

export function literal(node: ElementNode | undefined): string {
  return children(node, '#text')
    .map((t) => t.value)
    .join('')
}

export function includes(node: ElementNode, test: (e: ElementNode) => boolean): boolean {
  return test(node) || node.children.some((el) => includes(el, test))
}

export function requireBody(node: ElementNode, tag: string): ElementNode {
  check(node.tag === tag)
  check(
    !includes(node, (el) =>
      /^(insertBegin|insertEnd|deleteBegin|deleteEnd|trackChange|ins|del|delText|moveFrom|moveTo|insert|delete)$/i.test(
        el.tag
      )
    ),
    '변경 추적이 남아 있어요. 변경 내용을 정리한 사본을 골라 주세요.'
  )
  return node
}

export function visible(node: ElementNode): boolean {
  for (const key of ['hidden', 'hide', 'show', 'visible']) {
    const value = node.attrs[key]?.toLowerCase()
    if (value === undefined) continue
    check(/^(1|0|true|false|on|off|yes|no)$/.test(value))
    if (/^(1|true|on|yes)$/.test(value) === (key === 'hidden' || key === 'hide')) return false
  }
  return true
}
