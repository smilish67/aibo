import { File, FileImage, FileMusic, FileText, Files, Sheet, BookOpenText } from 'lucide-react'
import type { RoomFile } from '../../../shared/workroom'

export function fileRef(file: RoomFile) {
  return { id: file.id, revision: file.revision }
}

export function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 ** 2) return Number((bytes / 1024).toFixed(1)) + ' KB'
  return Number((bytes / 1024 ** 2).toFixed(1)) + ' MB'
}

const dateFormat = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit'
})
export function fileDate(file: RoomFile) {
  return dateFormat.format(new Date(file.updatedAt))
}

export function errorText(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return /[가-힣]/.test(message)
    ? message.replace(/^.*(?:Error:\s*)/, '')
    : '파일을 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.'
}

const glyphs = {
  text: FileText,
  table: Sheet,
  pdf: BookOpenText,
  image: FileImage,
  document: Files,
  media: FileMusic,
  other: File
}
export function FileGlyph({ file }: { file: RoomFile }) {
  const Icon = glyphs[file.kind] ?? File
  return (
    <span aria-hidden className={'wr-glyph wr-kind-' + file.kind}>
      <Icon size={19} />
    </span>
  )
}

export type FileDialogState =
  | { kind: 'create'; group: string }
  | { kind: 'edit'; file: RoomFile; text: string }
  | { kind: 'organize'; files: RoomFile[] }
  | { kind: 'exportGroup'; files: RoomFile[]; group: string }
  | { kind: 'restore'; file: RoomFile; version: RoomFile }
  | { kind: 'trash' | 'purge'; file: RoomFile }

export type ActionResult = { op: string; files: RoomFile[]; notice?: string }
