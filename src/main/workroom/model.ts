import { extname } from 'node:path'
import { sanitizeAgentSessionAttachmentName } from '../../shared/agent-session/agent-session-attachments'
import { filePreviewForPath } from '../../shared/file-preview/file-preview-kind'
import {
  ROOM_PREVIEW_BYTES,
  ROOM_TEXT_LIMIT,
  type RoomFile,
  type RoomKind
} from '../../shared/workroom'

export const STALE = '파일이 바뀌었어요. 현재 내용을 다시 열어 확인해 주세요.'
export const INVALID = '작업실 요청을 확인해 주세요.'
export const TOO_LONG = '본문은 36,000자까지 읽어요. 필요한 부분만 새 파일에 담아 주세요.'
export const MAX_TEXT_BYTES = 2 * 1024 * 1024
export const THUMBNAIL_WIDTH = 160
const CONTROL = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u
const TEXT = new Set([
  'txt',
  'md',
  'markdown',
  'json',
  'jsonl',
  'rst',
  'srt',
  'vtt',
  'log',
  'yaml',
  'yml',
  'toml'
])
const IMAGES = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'])
const DOCUMENTS = new Set(['docx', 'pptx', 'hwpx'])

export function character(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 256 ||
    CONTROL.test(value) ||
    /[/\\]/.test(value) ||
    value === '.' ||
    value === '..'
  )
    throw Error('캐릭터를 다시 선택해 주세요.')
  return value
}

export function fileId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value))
    throw Error(INVALID)
  return value
}

export function version(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw Error(INVALID)
  return value
}

export function groupName(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length > 70 ||
    /[\/\\]/.test(value) ||
    CONTROL.test(value) ||
    ['.', '..'].includes(value.trim())
  )
    throw Error('프로젝트 이름을 경로 없이 70자 이내로 적어 주세요.')
  return value.trim().normalize('NFC') || '받은 파일'
}

export function fileName(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 1024 ||
    /[\/\\]/.test(value) ||
    CONTROL.test(value) ||
    !value.trim().replace(/[. ]/g, '')
  )
    throw Error('파일 이름에 경로나 제어 문자를 쓸 수 없어요.')
  return sanitizeAgentSessionAttachmentName(value.normalize('NFC'))
}

export function noteName(value: unknown): string {
  const name = fileName(value)
  if (!extname(name)) return fileName(name + '.md')
  if (!editable(name)) throw Error('편집할 메모는 TXT, MD 또는 일반 텍스트 형식으로 저장해 주세요.')
  return name
}

export function editable(name: string): boolean {
  const ext = extname(name).slice(1).toLowerCase()
  return TEXT.has(ext) || ext === 'csv' || ext === 'tsv'
}

export function noteBytes(value: unknown, artifact = false): Buffer {
  if (typeof value !== 'string') throw Error(INVALID)
  if (!artifact && value.length > ROOM_TEXT_LIMIT) throw Error(TOO_LONG)
  if (artifact && Buffer.byteLength(value) > MAX_TEXT_BYTES)
    throw Error('협업 결과를 2MB 이내로 나눠 저장해 주세요.')
  if (
    /[\x00-\x08\x0b\x0e-\x1f\x7f-\x9f]/.test(value) ||
    Buffer.from(value).toString('utf8') !== value
  )
    throw Error('읽을 수 없는 문자나 제어 문자가 있어요.')
  return Buffer.from(value, 'utf8')
}

function classify(name: string, ext: string): RoomKind {
  if (TEXT.has(ext)) return 'text'
  if (['csv', 'tsv', 'xlsx'].includes(ext)) return 'table'
  if (DOCUMENTS.has(ext) || ext === 'hwp') return 'document'
  const view = filePreviewForPath(name)
  if (view?.kind === 'pdf') return 'pdf'
  if (view?.kind === 'image' && IMAGES.has(ext)) return 'image'
  if (view?.kind === 'video' || view?.kind === 'audio') return 'media'
  return 'other'
}

export function exportName(file: RoomFile): string {
  // Unknown and active formats are kept as passive data even after export.
  return file.kind === 'other' ? fileName(file.name + '.보관') : file.name
}

export function contentFlags(name: string, size: number, trashed: boolean) {
  const extension = extname(name).slice(1).toLowerCase()
  const kind = classify(name, extension)
  const text = editable(name)
  const canEdit = !trashed && text && size <= MAX_TEXT_BYTES
  const canAttach =
    !trashed &&
    size > 0 &&
    (text
      ? canEdit
      : (extension === 'xlsx' || kind === 'pdf' || DOCUMENTS.has(extension)) &&
        size <= ROOM_PREVIEW_BYTES)
  return { extension, kind, canEdit, canAttach }
}
