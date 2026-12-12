import type { SearchMatch } from './file-search/code-search-types'

export type ProjectState = 'same' | 'modified' | 'new' | 'deleted' | 'conflict' | 'untracked'

export interface ProjectFile {
  id: string
  path: string
  state: ProjectState
  staged: boolean
  unstaged: boolean
  /** Working tree vs index, or current folder vs first snapshot. */
  workingLineEndingsOnly?: true
}

export interface ProjectSnapshot {
  revision: string
  name: string
  files: ProjectFile[]
  kind: 'git' | 'folder' | 'limited'
  branch?: string
  commit?: string
  partial: boolean
  scanned: number
}

export interface ProjectHit {
  file: string
  path: string
  match: SearchMatch
}

export interface ProjectMatches {
  hits: ProjectHit[]
  partial: boolean
}

export type ProjectMode = 'source' | 'working' | 'staged'

export interface ProjectLine {
  kind: 'same' | 'add' | 'remove'
  previous?: number
  current?: number
  value: string
}

export interface ProjectDocument {
  id: string
  file: ProjectFile
  mode: ProjectMode
  lines: ProjectLine[]
  partial: boolean
  added: number
  removed: number
  lineEndingNote?: string
  revision: string
}

export interface ProjectQuote {
  title: string
  text: string
}

export const PROJECT_LIMITS = {
  files: 1400,
  fileBytes: 192 * 1024,
  totalBytes: 12 * 1024 * 1024,
  previewLines: 3000,
  shareChars: 12000,
  shareLines: 240,
  hits: 150
} as const

export const PROJECT_STATES: Record<ProjectState, string> = {
  same: '변경 없음',
  modified: '수정',
  new: '추가',
  deleted: '삭제',
  conflict: '충돌',
  untracked: '미추적'
}

export function lineText(line: ProjectLine, mode: ProjectMode) {
  const marker = line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '
  return (mode === 'source' ? '' : marker) + line.value
}
