import { execFile } from 'node:child_process'
import { win32 } from 'node:path'
import { RECOGNIZE_KOREAN } from './recognizer'

export interface KoreanImageText {
  text: string
  language: string
  partial: boolean
}

const MAX_BYTES = 8 * 1024 * 1024
const MAX_DIMENSION = 4096
const MAX_PIXELS = 12_000_000

const messages = {
  runtime: 'Windows 데스크톱의 로컬 문자 인식 기능이 필요합니다.',
  language:
    '한국어 문자 인식 기능이 설치되지 않았습니다. Windows 언어 설정에서 한국어 OCR 지원을 확인해 주세요.',
  size: '8MB 이하, 한 변 4,096픽셀 이하, 총 1,200만 화소 이하의 이미지가 필요합니다.',
  image: '올바른 PNG 또는 JPEG 한 장을 선택해 주세요.',
  recognition: '이미지에서 글자를 읽지 못했습니다. 선명한 이미지를 선택해 주세요.',
  empty: '인식한 글자가 없습니다. 더 크고 선명한 이미지를 선택해 주세요.',
  cancelled: '문자 인식을 취소했습니다.',
  busy: '이전 이미지의 문자 인식을 마친 뒤 다시 시도해 주세요.'
}

function fail(key: keyof typeof messages): never {
  throw new Error(messages[key])
}

function dimensions(width: number, height: number) {
  if (!width || !height) fail('image')
  if (width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) fail('size')
}

/** Preflight dimensions before decoding. Windows checks the decoded frame independently. */
export function validateKoreanImage(bytes: Uint8Array): Buffer {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 24) fail('image')
  if (bytes.byteLength > MAX_BYTES) fail('size')
  const data = Buffer.from(bytes)
  if (data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    if (data.readUInt32BE(8) !== 13 || data.toString('latin1', 12, 16) !== 'IHDR') fail('image')
    dimensions(data.readUInt32BE(16), data.readUInt32BE(20))
    let seen = false
    for (let i = 8; i + 12 <= data.length;) {
      const size = data.readUInt32BE(i)
      const kind = data.toString('latin1', i + 4, i + 8)
      if (kind === 'acTL' || (i !== 8 && kind === 'IHDR')) fail('image')
      if (kind === 'IDAT') seen = true
      i += size + 12
      if (kind === 'IEND' && size === 0 && i === data.length && seen) return data
    }
    fail('image')
  }
  if (data.readUInt16BE(0) !== 0xffd8 || data.readUInt16BE(data.length - 2) !== 0xffd9)
    fail('image')
  let header = false
  for (let i = 2; i + 4 < data.length;) {
    if (data[i++] !== 0xff) fail('image')
    while (data[i] === 0xff) i++
    const marker = data[i++]
    if (i + 2 > data.length) fail('image')
    const size = data.readUInt16BE(i)
    if (size < 2 || i + size > data.length) fail('image')
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      if (header || size < 8) fail('image')
      dimensions(data.readUInt16BE(i + 5), data.readUInt16BE(i + 3))
      header = true
    }
    if (marker === 0xda) {
      if (header) return data
      fail('image')
    }
    i += size
  }
  return fail('image')
}

export function decodeKoreanText(raw: string): KoreanImageText {
  let reply: unknown
  try {
    reply = JSON.parse(raw)
  } catch {
    return fail('runtime')
  }
  if (!reply || typeof reply !== 'object') fail('runtime')
  const data = reply as Record<string, unknown>
  if (
    data.error === 'language' ||
    data.error === 'size' ||
    data.error === 'image' ||
    data.error === 'runtime'
  )
    fail(data.error)
  if (
    typeof data.language !== 'string' ||
    !/^ko(?:-[a-z\d]{2,8})?$/i.test(data.language) ||
    typeof data.text !== 'string' ||
    data.text.length > 12_000 ||
    typeof data.partial !== 'boolean'
  )
    fail('recognition')
  const text = data.text
    .replace(/\r\n?/g, '\n')
    .replace(
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,
      ''
    )
    .trim()
  if (!text) fail('empty')
  return { text, language: data.language, partial: data.partial }
}

let reading = false

/** Local, explicit image recognition only. No path, URL, clipboard or screen API. */
export async function readKoreanImage(
  bytes: Uint8Array,
  signal?: AbortSignal
): Promise<KoreanImageText> {
  const root = process.env.SystemRoot ?? ''
  if (signal?.aborted) fail('cancelled')
  if (process.platform !== 'win32' || !/^[a-z]:\\windows$/i.test(root)) fail('runtime')
  if (reading) fail('busy')
  const image = validateKoreanImage(bytes)
  const system = win32.join(root, 'System32')
  const powershell = win32.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  reading = true
  try {
    const raw = await new Promise<string>((resolve, reject) => {
      const child = execFile(
        powershell,
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', RECOGNIZE_KOREAN],
        {
          signal,
          windowsHide: true,
          timeout: 25_000,
          maxBuffer: 192 * 1024,
          cwd: system,
          encoding: 'utf8',
          env: {
            SystemRoot: root,
            windir: root,
            PATH: [system, root].join(';'),
            SystemDrive: process.env.SystemDrive,
            TEMP: process.env.TEMP,
            TMP: process.env.TMP,
            ProgramFiles: process.env.ProgramFiles,
            PROGRAMDATA: process.env.PROGRAMDATA
          }
        },
        (error, output) => (error ? reject(error) : resolve(output))
      )
      child.stdin?.on('error', () => {})
      child.stdin?.end(image)
    }).catch(() => fail(signal?.aborted ? 'cancelled' : 'runtime'))
    if (signal?.aborted) fail('cancelled')
    return decodeKoreanText(raw)
  } finally {
    reading = false
    image.fill(0)
  }
}
