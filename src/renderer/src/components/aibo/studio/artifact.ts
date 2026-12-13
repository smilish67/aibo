import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils'

export const artifactKinds = ['sessions', 'tickets', 'arcadia', 'files', 'calendar'] as const
export type ArtifactKind = (typeof artifactKinds)[number]
export type ArtifactItem = { id: string; title: string }
export type ArtifactContext = Record<ArtifactKind, ArtifactItem[]>
export type ArtifactVersion = { id: string; html: string; createdAt: number }
export type Artifact = { id: string; title: string; versions: ArtifactVersion[] }
export const MAX_SOURCE_BYTES = 512 * 1024
export const MAX_VERSIONS = 12
export const artifactLabels: Record<ArtifactKind, string> = {
  sessions: '세션',
  tickets: '티켓',
  arcadia: '아르카디아',
  files: '파일',
  calendar: '일정'
}

export type ArtifactViewProps = {
  app: Artifact
  areaId: string
  context: ArtifactContext
  onNavigate: (kind: ArtifactKind, id: string) => void
}

export type ArtifactStudioProps = {
  apps: Artifact[]
  onChange: (apps: Artifact[]) => void
  onOpen: (id: string) => void
  onHome: (id: string) => void
  onRequest: (prompt: string) => void
  initialHTML?: string
} & Omit<ArtifactViewProps, 'app'>

export function validSource(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_SOURCE_BYTES &&
    value.trim().length > 0 &&
    utf8ToBytes(value).length <= MAX_SOURCE_BYTES
  )
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128
}

function isVersion(value: unknown): value is ArtifactVersion {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    validId(value.id) &&
    'html' in value &&
    validSource(value.html) &&
    'createdAt' in value &&
    typeof value.createdAt === 'number' &&
    Number.isSafeInteger(value.createdAt) &&
    value.createdAt > 0
  )
}

export function isArtifact(value: unknown): value is Artifact {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    validId(value.id) &&
    'title' in value &&
    typeof value.title === 'string' &&
    Boolean(value.title.trim()) &&
    value.title.length <= 100 &&
    'versions' in value &&
    Array.isArray(value.versions) &&
    value.versions.length > 0 &&
    value.versions.length <= MAX_VERSIONS &&
    value.versions.every(isVersion) &&
    new Set(value.versions.map((v) => v.id)).size === value.versions.length
  )
}

export function saveVersion(current: Artifact | undefined, title: string, html: string): Artifact {
  return {
    id: current?.id ?? createNonSecureContextUuid(),
    title: title.trim(),
    versions:
      current?.versions[0]?.html === html
        ? current.versions
        : [
            { id: createNonSecureContextUuid(), createdAt: Date.now(), html },
            ...(current?.versions ?? []).slice(0, MAX_VERSIONS - 1)
          ]
  }
}

function digest(parts: unknown[]): string {
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify(parts))))
}

export function scopeId(areaId: string, app: Artifact): string {
  const version = app.versions[0]
  return digest([areaId, app.id, version.id, version.html])
}

export function isKind(input: unknown): input is ArtifactKind {
  return artifactKinds.some((k) => k === input)
}

// Never expose raw host identifiers (which may be file paths), or extra fields attached to the records.
export function projectContext(context: ArtifactContext, grants: ArtifactKind[], scope: string) {
  const data: ArtifactContext = { sessions: [], tickets: [], arcadia: [], files: [], calendar: [] }
  const records = new Map<string, { kind: ArtifactKind; item: ArtifactItem }>()
  for (const kind of grants) {
    data[kind] = context[kind].map((item) => {
      const id = digest([scope, kind, item.id])
      records.set(id, { kind, item })
      return { id, title: item.title }
    })
  }
  return { data, records }
}

export function artifactPrompt(request: string): string {
  return [
    '아이보 제작소에서 사용할 앱을 완성해 주세요. 결과는 <!doctype html>로 시작하여 </html>로 끝나는 단일 HTML 문서만 반환하세요. 마크다운 코드 펜스나 설명, 외부 라이브러리, 원격 URL, 별도 파일은 사용하지 마세요.',
    '최대 512 KiB. 한국어 반응형 UI, 인라인 CSS와 순수 JavaScript만 사용하세요. 색상은 var(--orca-background), var(--orca-foreground), var(--orca-border), var(--orca-muted-foreground), var(--orca-accent) 등을 쓸 수 있습니다.',
    '입력 자료가 필요하면 window.aibo.list(kind)를 호출하세요. kind는 sessions, tickets, arcadia, files, calendar 중 하나이며 반환값은 {id, title}[]입니다. 승인되지 않았거나 비어 있으면 []입니다. 사용자에게 자료 연결을 안내하고 예시 데이터를 만들지 마세요. 동적 문자열은 textContent로 표시하세요.',
    '목록 변경은 window의 aibochange 이벤트로 전달됩니다. 사용자가 항목을 직접 누를 때만 window.aibo.open(kind, id)로 원문 열기를 요청할 수 있습니다. id는 이 버전에서만 쓸 수 있습니다.',
    '상태는 window.aibo.load()로 읽고 window.aibo.save(value)로 JSON 값 하나를 보관할 수 있습니다. 기본값은 null, 한도는 32 KiB입니다. 원본 데이터, 민감한 값, 개인 식별자는 코드에 넣지 마세요. 네트워크, 브라우저 저장소, 기기, 파일 경로, 터미널에는 직접 접근할 수 없습니다.',
    '',
    '사용자 요청',
    request.trim()
  ].join('\n')
}
