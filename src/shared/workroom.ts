/** Renderer-visible metadata is scoped to a character. No host paths cross this boundary. */
export type RoomKind = 'text' | 'table' | 'image' | 'pdf' | 'document' | 'media' | 'other'
export type RoomChange = 'import' | 'create' | 'edit' | 'organize' | 'restore' | 'trash' | 'untrash'

export interface RoomFile {
  id: string
  characterId: string
  name: string
  revision: number
  group: string
  kind: RoomKind
  extension: string
  size: number
  createdAt: number
  updatedAt: number
  trashedAt: number | null
  canEdit: boolean
  canAttach: boolean
  change: RoomChange
}

export interface RoomTable {
  columns: string[]
  rows: string[][]
  totals: Array<{ column: string; count: number; sum: string }>
}

export interface RoomPreview {
  file: RoomFile
  text: string
  warnings: string[]
  imageUrl?: string
  dimensions?: { width: number; height: number }
  table?: RoomTable
  pageCount?: number
  pageImage?: string
  encoding?: string
}

export interface RoomGroupSuggestion {
  file: Pick<RoomFile, 'id' | 'name' | 'group' | 'revision' | 'kind'>
  suggested: string
  reason: string
}

export interface RoomGroupMove {
  id: string
  revision: number
  name: string
  group: string
  toName: string
  toGroup: string
}

export interface RoomGroupPlan {
  token: string
  moves: RoomGroupMove[]
}

export const ROOM_FILE_BYTES = 128 * 1024 * 1024
export const ROOM_PREVIEW_BYTES = 16 * 1024 * 1024
export const ROOM_TEXT_LIMIT = 36_000
export const ROOM_PICK_COUNT = 100
export const ROOM_FILE_COUNT = 3000
export const ROOM_VERSION_LIMIT = 1000
export const ROOM_INBOX = '받은 파일'

export const roomKindNames: Record<RoomKind, string> = {
  text: '글',
  table: '표',
  image: '이미지',
  document: '문서',
  pdf: 'PDF',
  media: '소리·영상',
  other: '기타'
}
export const roomChanges: Record<RoomChange, string> = {
  import: '가져옴',
  create: '새 파일',
  edit: '편집',
  organize: '정리',
  restore: '버전 복원',
  trash: '휴지통',
  untrash: '복구'
}
