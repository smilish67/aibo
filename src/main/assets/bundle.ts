import path from 'node:path'
import { constants } from 'node:fs'
import { open, lstat, realpath } from 'node:fs/promises'
import { crc32, inflateRawSync } from 'node:zlib'
import { readWebpDimensionsFromBuffer } from '../ipc/pets/pet-bundle'
import { imageSize } from 'image-size'

const MB = 1024 * 1024
export const maxBundle = 180 * MB
export function check(
  condition: unknown,
  message = '지원하는 캐릭터 파일인지 확인해 주세요.'
): asserts condition {
  if (!condition) throw new Error(message)
}
export function safePart(name: unknown): string {
  check(typeof name === 'string')
  const n = name.replace(/^(\.\/)+/, '')
  check(
    n.length > 0 &&
      n.length <= 440 &&
      !/[\x00-\x1f\x7f\\:#?%\u202a-\u202e\u2066-\u2069]/.test(n) &&
      n
        .split('/')
        .every(
          (t) =>
            !!t &&
            t.length < 230 &&
            t !== '.' &&
            t !== '..' &&
            t.trim() === t &&
            !t.endsWith('.') &&
            !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(t)
        ),
    '캐릭터 파일 안에서 허용되지 않은 경로가 발견됐어요.'
  )
  return n
}
export async function readLocal(file: string, limit = maxBundle) {
  check(
    path.isAbsolute(file) && !file.startsWith('\\\\') && !file.startsWith('//'),
    '내 컴퓨터의 파일만 선택해 주세요.'
  )
  const original = await lstat(file)
  check(
    original.isFile() && original.size > 0 && original.size <= limit,
    '빈 파일, 바로가기 또는 제한을 넘는 파일은 가져올 수 없어요.'
  )
  const handle = await open(
    file,
    constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0)
  )
  try {
    const a = await handle.stat()
    check(
      a.isFile() && a.dev === original.dev && a.ino === original.ino && a.size === original.size
    )
    const bytes = Buffer.alloc(a.size)
    for (let at = 0; at < a.size;) {
      const { bytesRead } = await handle.read(bytes, at, a.size - at, at)
      check(bytesRead > 0)
      at += bytesRead
    }
    const b = await handle.stat()
    check(a.size === b.size && a.mtimeMs === b.mtimeMs, '읽는 중에 파일이 바뀌었어요.')
    return bytes
  } finally {
    await handle.close()
  }
}
export type ReadPart = (name: string) => Promise<Buffer>
export async function siblings(filename: string): Promise<ReadPart> {
  const root = await realpath(path.dirname(filename))
  return async (part) => {
    const name = safePart(part)
    let file = root
    for (const item of name.split('/')) {
      file = path.join(file, item)
      check(!(await lstat(file)).isSymbolicLink(), '모델 폴더 안의 바로가기는 읽지 않아요.')
    }
    const real = await realpath(file)
    check(
      !path.relative(root, real).startsWith('..') && !path.isAbsolute(path.relative(root, real))
    )
    return readLocal(real)
  }
}
/** Never extract archive paths. Check bounds before inflation and return only requested parts. */
export function openPack(b: Buffer) {
  const c = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
  const u = (p: number) => b.readUInt16LE(p),
    v = (p: number) => b.readUInt32LE(p)
  check(c >= 0 && c + 22 <= b.length && c + 22 + u(c + 20) === b.length && v(c + 4) === 0)
  const n = u(c + 10),
    start = v(c + 16)
  check(
    n === u(c + 8) && n > 0 && n <= 1200 && start + v(c + 12) === c,
    '압축 항목은 1,200개까지 지원해요.'
  )
  let at = start,
    total = 0
  const entries = new Map<string, () => Buffer>()
  const folded = new Set<string>()
  for (let i = 0; i < n; i++) {
    check(at + 46 <= c && v(at) === 0x02014b50)
    const flags = u(at + 8),
      mode = u(at + 10),
      sum = v(at + 16),
      raw = v(at + 20),
      size = v(at + 24),
      len = u(at + 28),
      pos = v(at + 42)
    check(!(flags & 0x2041) && [0, 8].includes(mode) && ((v(at + 38) >>> 16) & 0xf000) !== 0xa000)
    check(
      len > 0 &&
        len < 1200 &&
        at + 46 + len <= c &&
        pos + 30 <= start &&
        v(pos) === 0x04034b50 &&
        u(pos + 6) === flags &&
        u(pos + 8) === mode &&
        u(pos + 26) === len
    )
    const bytes = b.subarray(at + 46, at + 46 + len)
    check(b.subarray(pos + 30, pos + 30 + len).equals(bytes))
    const key = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const name = safePart(key.replace(/\/$/, ''))
    const norm = name.toLowerCase().normalize('NFC')
    check(!folded.has(norm), '압축 안에 중복된 경로가 있어요.')
    folded.add(norm)
    const off = pos + 30 + len + u(pos + 28)
    check(
      off + raw <= start && (total += size) <= maxBundle,
      '압축 해제 후 전체 크기가 180MB를 넘어요.'
    )
    at += 46 + len + u(at + 30) + u(at + 32)
    if (key.endsWith('/') || name.startsWith('__MACOSX/')) continue
    entries.set(name, () => {
      const src = b.subarray(off, off + raw)
      const data = mode === 8 ? inflateRawSync(src, { maxOutputLength: Math.max(1, size) }) : src
      check(data.length === size && crc32(data) === sum, '압축 안의 파일이 손상됐어요.')
      return data
    })
  }
  check(at === c)
  const read: ReadPart = async (key) => {
    const load = entries.get(safePart(key))
    check(load, '모델에 필요한 파일이 없어요. 폴더 구조를 확인해 주세요.')
    return load()
  }
  return { names: [...entries.keys()], read }
}
export function parseJson(b: Buffer, limit = 4 * MB) {
  check(b.length <= limit, '설정 파일이 너무 커요.')
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b), (k, v) => {
      if (['__proto__', 'constructor', 'prototype'].includes(k)) throw Error()
      return v
    })
  } catch {
    throw Error('캐릭터 설정 JSON을 읽을 수 없어요.')
  }
}
export function sizeOf(b: Buffer, ext: string) {
  check(b.length <= 32 * MB, '이미지는 한 장에 32MB까지 가져올 수 있어요.')
  const kind = ext.toLowerCase().replace(/^\./, '').replace('jpeg', 'jpg')
  check(['jpg', 'webp', 'gif', 'png'].includes(kind))
  const d = imageSize(b)
  check(d.type === kind, '이미지 확장자와 내용이 달라요.')
  if (kind === 'webp') {
    const dimensions = readWebpDimensionsFromBuffer(b)
    check(dimensions?.width === d.width && dimensions?.height === d.height)
  }
  check(
    d.width > 0 &&
      d.height > 0 &&
      d.width <= 8192 &&
      d.height <= 8192 &&
      d.width * d.height <= 33554432,
    '이미지를 3,355만 화소 이하로 줄여 주세요.'
  )
  return d
}
