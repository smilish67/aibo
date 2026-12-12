import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import { decodeKoreanText, readKoreanImage, validateKoreanImage } from '../src/main/vision'
import { RECOGNIZE_KOREAN } from '../src/main/vision/recognizer'

function integer(value: number) {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(value)
  return b
}

function png(extra = false) {
  const chunk = (name: string, bytes: Buffer) => {
    const data = Buffer.concat([Buffer.from(name), bytes])
    return Buffer.concat([integer(bytes.length), data, integer(crc32(data))])
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([integer(1), integer(1), Buffer.from([8, 2, 0, 0, 0])])),
    ...(extra ? [chunk('acTL', Buffer.alloc(8))] : []),
    chunk('IDAT', deflateSync(Buffer.from([0, 255, 255, 255]))),
    chunk('IEND', Buffer.alloc(0))
  ])
}

test('OCR preflight accepts single frame PNG and JPEG headers, rejects other formats, sizes and malformed segments', () => {
  const original = png()
  const checked = validateKoreanImage(original)
  assert.deepEqual(checked, original)
  assert.notEqual(checked, original)
  const jpeg = Buffer.from(
    'ffd8ffe000041122ffc0000b080064012c01011100ffda0008010100003f0000ffd9',
    'hex'
  )
  assert.deepEqual(validateKoreanImage(jpeg), jpeg)
  const huge = png()
  huge.writeUInt32BE(4097, 16)
  assert.throws(() => validateKoreanImage(huge), /4,096/)
  huge.writeUInt32BE(4000, 16)
  huge.writeUInt32BE(4000, 20)
  assert.throws(() => validateKoreanImage(huge), /1,200/)
  assert.throws(() => validateKoreanImage(Buffer.alloc(8 * 1024 * 1024 + 1)), /8MB/)
  for (const bytes of [
    png(true),
    original.subarray(0, original.length - 1),
    jpeg.subarray(0, jpeg.length - 1),
    Buffer.alloc(1),
    Buffer.alloc(40, 255),
    Buffer.from('not a real file, and not a path or URL')
  ])
    assert.throws(() => validateKoreanImage(bytes), /PNG/)
})

test('Korean language and OS failures have actionable messages, recognition never returns a provider exception', async () => {
  assert.deepEqual(
    decodeKoreanText(
      JSON.stringify({
        language: 'ko-KR',
        text: ' 한글\r\n도\u202e구 ',
        partial: true
      })
    ),
    { language: 'ko-KR', text: '한글\n도구', partial: true }
  )
  assert.throws(() => decodeKoreanText('{"error":"language"}'), /한국어 OCR/)
  assert.throws(() => decodeKoreanText('{"error":"runtime"}'), /Windows/)
  assert.throws(() => decodeKoreanText('{"text":" ","language":"ko","partial":false}'), /글자가 없/)
  assert.throws(() => decodeKoreanText('{"text":"no","language":"en","partial":false}'), /이미지/)
  assert.throws(
    () => decodeKoreanText('a simulated private path'),
    (error: Error) => !error.message.includes('private')
  )
  await assert.rejects(readKoreanImage(png(), AbortSignal.abort()), /취소/)
  if (process.platform !== 'win32') await assert.rejects(readKoreanImage(png()), /Windows/)
  assert.match(RECOGNIZE_KOREAN, /OpenStandardInput/)
  assert.match(RECOGNIZE_KOREAN, /InMemory|MemoryStream/)
  assert.doesNotMatch(
    RECOGNIZE_KOREAN,
    /Invoke-Expression|Invoke-WebRequest|Clipboard|Start-Process|Screenshot|CopyFromScreen|WriteAll|ReadAll|Get-Content|Set-Content|ExecutionPolicy/
  )
})

// Optional WSL smoke. The only native input is a generated two-line PNG via stdin.
test(
  'Windows local Korean OCR reads a synthetic PNG with no file or screen access',
  {
    skip:
      process.platform !== 'linux' ||
      process.env.AIBO_WINDOWS_OCR_SMOKE !== '1' ||
      process.env.ORCA_BACKGROUND_LAUNCH !== '1' ||
      process.env.DISABLE_SYSTEM_FONTS_LOAD !== '1' ||
      !process.env.DISPLAY,
    timeout: 30_000
  },
  () => {
    const { createCanvas, GlobalFonts } = createRequire(import.meta.url)('@napi-rs/canvas')
    GlobalFonts.registerFromPath('/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc', 'Synthetic')
    const canvas = createCanvas(1180, 340)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, 1180, 340)
    ctx.fillStyle = '#111'
    ctx.font = '60px Synthetic'
    ctx.fillText('아이보 한국어 문자 인식', 64, 110)
    ctx.font = '50px Synthetic'
    ctx.fillText('오늘의 회의 자료 12345', 64, 245)
    const input = validateKoreanImage(canvas.toBuffer('image/png'))
    const run = spawnSync(
      '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', RECOGNIZE_KOREAN],
      {
        cwd: '/mnt/c/Windows/System32',
        windowsHide: true,
        input,
        timeout: 25_000,
        encoding: 'utf8',
        maxBuffer: 192 * 1024
      }
    )
    assert.equal(run.status, 0)
    const result = decodeKoreanText(run.stdout)
    assert.equal(result.partial, false)
    assert.equal(result.text.replace(/ /g, ''), '아이보한국어문자인식\n오늘의회의자료12345')
  }
)
