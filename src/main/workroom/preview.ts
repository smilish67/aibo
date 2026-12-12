import { detectBrowserImageMimeType } from '../../shared/file-content/image-file-signature'
import { isBinaryBuffer } from '../../shared/file-preview/binary-buffer'
import { filePreviewForPath } from '../../shared/file-preview/file-preview-kind'
import { assertRasterImagePreviewWithinLimits } from '../../shared/file-preview/raster-image-preview-limits'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import {
  ROOM_PREVIEW_BYTES,
  ROOM_TEXT_LIMIT,
  type RoomFile,
  type RoomPreview
} from '../../shared/workroom'
import { MAX_TEXT_BYTES, THUMBNAIL_WIDTH, TOO_LONG, editable } from './model'
import { readOffice } from './office-reader'
import { pdfText } from './pdf'
import { parseDelimited, roomTable } from './table'
import type { Stored, RoomSession } from './storage'

export function decodeText(bytes: Buffer, allowLong = false): { text: string; encoding: string } {
  const utf16 = (bytes[0] === 255 && bytes[1] === 254) || (bytes[0] === 254 && bytes[1] === 255)
  if (!utf16 && isBinaryBuffer(bytes)) throw Error('일반 글자 파일이 아니에요.')
  const encodings = utf16 ? [bytes[0] === 255 ? 'utf-16le' : 'utf-16be'] : ['utf-8', 'euc-kr']
  for (const encoding of encodings) {
    let text: string
    try {
      text = new TextDecoder(encoding, { fatal: true }).decode(bytes)
    } catch {
      continue
    }
    if (/[\x00-\x08\x0b\x0e-\x1f\x7f-\x9f]/.test(text))
      throw Error('본문에 읽을 수 없는 제어 문자가 있어요.')
    if (!allowLong && text.length > ROOM_TEXT_LIMIT) throw Error(TOO_LONG)
    return { text, encoding: encoding === 'euc-kr' ? 'CP949' : encoding.toUpperCase() }
  }
  throw Error('문자 인코딩을 확인하기 어려워요. UTF-8로 다시 저장해 주세요.')
}

function safeImage(file: RoomFile, bytes: Buffer): { mime: string; width: number; height: number } {
  const mime = filePreviewForPath(file.name)?.mimeType
  try {
    const dimensions = assertRasterImagePreviewWithinLimits(bytes, mime)
    if (mime && dimensions && detectBrowserImageMimeType(bytes) === mime)
      return { mime, ...dimensions }
  } catch {
    /* Invalid image headers must never reach the decoder. */
  }
  throw Error('이미지 형식이 맞지 않거나 안전하게 표시할 수 있는 크기를 넘어요.')
}

async function imagePreview(
  file: RoomFile,
  bytes: Buffer,
  thumbnail: boolean
): Promise<RoomPreview> {
  const { mime, width, height } = safeImage(file, bytes)
  const preview: RoomPreview = { file, text: '', warnings: [], dimensions: { width, height } }
  if (thumbnail && process.versions.electron) {
    const { nativeImage } = await import('electron')
    const image = nativeImage.createFromBuffer(bytes)
    if (!image.isEmpty()) {
      const scale = Math.min(1, THUMBNAIL_WIDTH / Math.max(width, height))
      const thumb = image.resize({
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale))
      })
      preview.imageUrl = 'data:image/png;base64,' + thumb.toPNG().toString('base64')
      return preview
    }
  }
  if (thumbnail && bytes.length > 256 * 1024)
    preview.warnings.push('이 이미지의 축소본을 만들 수 없어요.')
  else preview.imageUrl = 'data:' + mime + ';base64,' + bytes.toString('base64')
  return preview
}

export function loadPreviewSource(session: RoomSession, source: Stored) {
  const { file } = source
  let bytes: Buffer | undefined
  if ((file.kind === 'image' && file.size <= ROOM_PREVIEW_BYTES) || file.canAttach || file.canEdit)
    bytes = session.bytes(source, editable(file.name) ? MAX_TEXT_BYTES : ROOM_PREVIEW_BYTES)
  return { file, bytes }
}

export async function preview(
  { file, bytes }: ReturnType<typeof loadPreviewSource>,
  thumbnail = false,
  page?: number
): Promise<RoomPreview> {
  const unreadable = (message: string): RoomPreview => ({
    file: { ...file, canEdit: false, canAttach: false },
    text: '',
    warnings: [message]
  })
  const excerpt = (value: string): RoomPreview => ({
    ...unreadable(
      '앞부분만 표시해요. 전체 글이 36,000자를 넘어 편집과 첨부는 할 수 없어요. 필요한 부분을 새 메모로 복사해 주세요.'
    ),
    text: sliceAtCodeUnitLimit(value, ROOM_TEXT_LIMIT)
  })
  try {
    if (file.extension === 'hwp')
      return unreadable('구형 HWP는 보관만 할 수 있어요. 한글에서 HWPX나 PDF로 다시 저장해 주세요.')
    if (!bytes)
      return unreadable(
        file.size === 0
          ? '빈 파일이에요.'
          : file.kind === 'other' || file.kind === 'media'
            ? '보관 전용 파일이에요. 사본을 내보내서 확인해 주세요.'
            : '글은 2MB, 문서와 이미지는 16MB까지 미리 볼 수 있어요.'
      )
    if (file.kind === 'image') return await imagePreview(file, bytes, thumbnail)
    const result: RoomPreview = { file, text: '', warnings: [] }
    if (editable(file.name)) {
      const decoded = decodeText(bytes, true)
      if (decoded.text.length > ROOM_TEXT_LIMIT)
        return { ...excerpt(decoded.text), encoding: decoded.encoding }
      Object.assign(result, decoded)
      if (decoded.encoding !== 'UTF-8') {
        result.file = { ...file, canEdit: false }
        result.warnings.push('원래 인코딩을 유지하려고 읽기 전용으로 열었어요.')
      }
      if (file.kind === 'table' && decoded.text.trim()) {
        try {
          result.table = roomTable(
            parseDelimited(decoded.text, file.extension === 'csv' ? ',' : '\t')
          )
        } catch (error) {
          result.warnings.push((error as Error).message + ' 원문을 표시해요.')
        }
      }
    } else if (file.kind === 'pdf') {
      const { text, missing, pages, pageImage, partial } = await pdfText(bytes, page)
      result.pageCount = pages
      if (pageImage) return { ...result, file: { ...file, canAttach: false }, pageImage }
      if (partial) return { ...excerpt(text), pageCount: pages }
      result.text = text
      if (missing) result.warnings.push('문자를 추출할 수 없는 ' + missing + '쪽을 제외했어요.')
      if (!text.trim())
        return {
          ...unreadable(
            '이미지로 된 문서예요. 쪽별로 열어 볼 수 있지만 대화에 보낼 글자가 없어요.'
          ),
          pageCount: pages
        }
      result.warnings.push(
        '첨부할 글에는 추출된 문자만 들어가요. 페이지 배치와 이미지, 숨은 글자 처리가 원문과 다를 수 있어요.'
      )
    } else {
      Object.assign(result, await readOffice(file.extension, bytes))
    }
    if (result.text.length > ROOM_TEXT_LIMIT) return excerpt(result.text)
    if (!result.text.trim()) {
      if (!result.file.canEdit)
        return unreadable(
          '읽을 수 있는 글자가 없어요. 이미지로 된 문서는 본문을 따로 준비해 주세요.'
        )
      result.file = { ...result.file, canAttach: false }
    }
    return result
  } catch (error) {
    const message =
      error instanceof Error && !('code' in error) && /[가-힣]/.test(error.message)
        ? error.message
        : '내용을 안전하게 표시할 수 없어요. 사본을 내보내 확인해 주세요.'
    return unreadable(message)
  }
}
