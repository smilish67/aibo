const mebibyte = 1024 * 1024
const utf8 = new TextDecoder('utf-8', { fatal: true })

export function valid(value: unknown): asserts value {
  if (!value) {
    throw new Error('unreadable')
  }
}

export function within(value: number, max: number) {
  if (value > max) {
    throw new Error('limit')
  }
}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let i = 0; i < 8; i++) {
    value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1
  }
  return value
})

type Member = { start: number; end: number; size: number; checksum: number; method: number }

function directory(bytes: Uint8Array<ArrayBuffer>) {
  const view = new DataView(bytes.buffer)
  const u16 = (i: number) => view.getUint16(i, true)
  const u32 = (i: number) => view.getUint32(i, true)
  let eocd = bytes.length - 22
  const earliest = Math.max(0, eocd - 65535)
  while (
    eocd >= earliest &&
    (u32(eocd) !== 0x06054b50 || eocd + 22 + u16(eocd + 20) !== bytes.length)
  ) {
    eocd--
  }
  valid(eocd >= earliest && u32(eocd + 4) === 0)
  const count = u16(eocd + 10)
  within(count, 2048)
  const start = u32(eocd + 16)
  valid(count > 0 && count === u16(eocd + 8) && start + u32(eocd + 12) === eocd)
  let p = start
  let total = 0
  const members = new Map<string, Member>()
  const ranges: [number, number][] = []
  for (let i = 0; i < count; i++) {
    valid(p + 46 <= eocd && u32(p) === 0x02014b50 && u16(p + 34) === 0)
    const flags = u16(p + 8)
    const method = u16(p + 10)
    const checksum = u32(p + 16)
    const packed = u32(p + 20)
    const size = u32(p + 24)
    const length = u16(p + 28)
    const local = u32(p + 42)
    const next = p + 46 + length + u16(p + 30) + u16(p + 32)
    total += size
    within(total, 24 * mebibyte)
    within(length, 512)
    valid(
      next <= eocd &&
        length > 0 &&
        (flags & ~0x080e) === 0 &&
        (method === 8 || (method === 0 && size === packed))
    )
    valid(
      local + 30 <= start &&
        u32(local) === 0x04034b50 &&
        u16(local + 6) === flags &&
        u16(local + 8) === method &&
        u16(local + 26) === length
    )
    const name = utf8.decode(bytes.subarray(p + 46, p + 46 + length))
    const data = local + 30 + length + u16(local + 28)
    const end = data + packed
    valid(
      end <= start &&
        bytes.subarray(p + 46, p + 46 + length).every((v, j) => v === bytes[local + 30 + j])
    )
    valid(
      !members.has(name) &&
        !name.startsWith('/') &&
        !/[\\\p{Cc}]/u.test(name) &&
        !name.split('/').some((part) => part === '..' || part === '.')
    )
    let info = local + 14
    if (flags & 8) {
      info = end + (u32(end) === 0x08074b50 ? 4 : 0)
      valid(info + 12 <= start)
    }
    valid(u32(info) === checksum && u32(info + 4) === packed && u32(info + 8) === size)
    ranges.push([local, flags & 8 ? info + 12 : end])
    members.set(name, { start: data, end, size, checksum, method })
    p = next
  }
  valid(p === eocd)
  ranges.sort((a, b) => a[0] - b[0])
  for (let i = 1; i < ranges.length; i++) {
    valid(ranges[i - 1][1] <= ranges[i][0])
  }
  return members
}

async function inflate(data: Uint8Array<ArrayBuffer>, size: number) {
  // Bound even one decoder transform if the ZIP lies about the output size.
  let cursor = 0
  const input = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (cursor >= data.length) {
        controller.close()
        return
      }
      controller.enqueue(data.subarray(cursor, cursor + 2048))
      cursor += 2048
    }
  })
  const reader = input.pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const bytes = new Uint8Array(size)
  let offset = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      valid(offset === size)
      return bytes
    }
    if (offset + value.byteLength > size) {
      await reader.cancel()
      throw new Error('limit')
    }
    bytes.set(value, offset)
    offset += value.length
  }
}

export async function openPackage(blob: Blob) {
  within(blob.size, 8 * mebibyte)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const members = directory(bytes)
  const opened = new Set<string>()
  let tokens = 0
  async function xml(path: string, root: string) {
    const member = members.get(path)
    valid(member && !opened.has(path))
    opened.add(path)
    within(member.size, 6 * mebibyte)
    const data = bytes.subarray(member.start, member.end)
    const raw = member.method === 8 ? await inflate(data, member.size) : data
    let crc = 0xffffffff
    for (const value of raw) {
      crc = (crc >>> 8) ^ crcTable[(crc ^ value) & 255]
    }
    valid(~crc >>> 0 === member.checksum)
    const text = utf8.decode(raw)
    valid(
      !/<!\s*(?:DOCTYPE|ENTITY)|<\?(?!xml\s)|http:\/\/www\.w3\.org\/(?:1999\/xhtml|2000\/svg|2001\/XInclude)/iu.test(
        text
      )
    )
    for (let i = 0; i < text.length; i++) {
      // Bound element and attribute allocations before building the inert XML tree.
      if (text[i] === '<' || text[i] === '=') {
        within(++tokens, 320000)
      }
    }
    const doc = new DOMParser().parseFromString(text, 'application/xml')
    valid(
      doc.documentElement?.localName === root && !doc.getElementsByTagName('parsererror').length
    )
    return doc.documentElement
  }
  return { members, xml }
}

export type OfficePackage = Awaited<ReturnType<typeof openPackage>>
