import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { RequestError, type ShellProps } from '@aibo/client'
import type { ServerEvent, WorkViewProps, BoardCard } from '@aibo/protocol'
import { X, RefreshCw } from 'lucide-react'

// Packaging hint only. Core authorization and Electron permissions stay authoritative.
export const localReview =
  typeof document !== 'undefined' && document.documentElement.dataset.aiboEdition === 'local'

export const labels = {
  search: '통합 검색',
  inbox: '받은 편지함',
  issues: '이슈',
  channels: '채널',
  arcadia: '아르카디아',
  apps: '전역 앱',
  studio: '캐릭터제작소'
}
export type Section = keyof typeof labels
export type Route = { section: Section; id?: string; key: number; returnTo?: string }
export type Spotlight = Extract<ServerEvent, { type: 'aibo:spotlight' | 'anchor:takeover' }>
export type RefChip = { id: string; title: string }
export type Host = ShellProps & {
  writable: boolean
  root: string
  notify: (s: string, undo?: () => void) => void
  run: (f: () => Promise<unknown>, success?: string) => void
  go: (s: Section, id?: string) => void
  open: NonNullable<WorkViewProps['onOpen']>
  insert: (p: string, type: 'material' | 'live_ref', payload: BoardCard['payload']) => Promise<BoardCard>
  focus: (p: string, id?: string) => void
  ask: (p: string, text: string, ids?: string[]) => Promise<void>
  chooseRefs: (p: string, refs: RefChip[]) => void
}
export const Context = createContext<Host | null>(null)
export const useHost = () => useContext(Context)!
export const string = (v: unknown) => (typeof v === 'string' ? v : '')
export const titleOf = (c: BoardCard) => string(c.payload.title) || '제목 없는 카드'
export const updated = (method: 'PUT' | 'PATCH', body: unknown) => ({
  method,
  body: JSON.stringify(body)
})
export function failure(e: unknown) {
  if (e instanceof RequestError) {
    const known: Record<string, string> = {
      invalid_instruction: '인증번호를 제외한 질문을 입력하세요.',
      cannot_queue: '오프라인 대기열에 저장할 수 없습니다.',
      google_not_configured: '서버에 Google 연결 설정이 필요합니다.',
      google_reauth: 'Google 계정을 다시 연결하세요.',
      approval_required: '받은 편지함에서 승인이 필요합니다.',
      invalid_approval: '승인이 거절되었거나 만료되었습니다.',
      stale_card: '다른 변경이 있어 최신 보드를 불러왔습니다. 다시 시도하세요.',
      stale_document: '문서가 변경되었습니다. 최신 내용을 확인한 뒤 다시 시도하세요.',
      document_not_found: '이 프로젝트에 문서가 없거나 열람 권한이 없습니다.',
      challenge_pending: '인증 요청을 먼저 처리하세요.',
      verification_needed: '인증을 마친 후 다시 시도하세요.',
      relay_unavailable: 'Orca 연결이 필요합니다. 서버에서 기기를 페어링하세요.',
      anchor_not_completed: '세션을 먼저 완료하세요.',
      duplicate_prefix: '다른 프로젝트 키를 선택하세요.'
    }
    return (
      known[e.code] ??
      (
        {
          400: '입력값과 형식을 확인하세요.',
          403: '이 작업에 대한 권한이 없습니다.',
          404: '대상이나 서비스를 찾을 수 없습니다.',
          409: '상태가 변경되었거나 이미 사용 중입니다.',
          410: '요청이 만료되었습니다.',
          413: '파일이나 내용이 너무 큽니다.',
          503: '서비스 연결을 확인하세요.'
        } as Record<number, string>
      )[e.status] ??
      '요청을 처리하지 못했습니다.'
    )
  }
  return '연결 상태를 확인하고 다시 시도하세요.'
}

export function webUrl(value: unknown) {
  try {
    const url = new URL(string(value))
    if (
      /^https?:$/.test(url.protocol) &&
      !url.username &&
      !url.password &&
      url.origin !== location.origin &&
      url.href.length <= 4096
    )
      return url.href
  } catch {}
}

export function useEvents(handler: (e: ServerEvent) => void) {
  const { client } = useHost()
  const current = useRef(handler)
  current.current = handler
  useEffect(() => client.subscribe((e) => current.current(e)), [client])
}
export function useResource<T>(path?: string, events: ServerEvent['type'][] = []) {
  const { client } = useHost()
  const [state, set] = useState<{ path: string; data?: T; error?: unknown }>()
  const [version, bump] = useState(0)
  const reload = useCallback(() => bump((n) => n + 1), [])
  useEvents((e) => {
    if (e.type === 'ws:ready' || events.includes(e.type)) reload()
  })
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    client.request<T>(path, { signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted) set({ path, data })
      },
      (error) => {
        if (!controller.signal.aborted) set({ path, error })
      }
    )
    return () => controller.abort()
  }, [client, path, version])
  return {
    data: state?.path === path ? state?.data : undefined,
    error: state?.path === path ? state?.error : undefined,
    reload
  }
}
export function Status({ error, reload }: { error?: unknown; reload: () => void }) {
  return (
    <div className="d-empty" role="status">
      {error ? (
        <>
          {failure(error)}{' '}
          <button onClick={reload}>
            <RefreshCw />
            다시 시도
          </button>
        </>
      ) : (
        '불러오는 중…'
      )}
    </div>
  )
}
export function Dialog({
  title,
  close,
  children
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="d-dialog"
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div>
        <div className="d-row">
          <h2>{title}</h2>
          <button className="d-end" aria-label="닫기" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Entry({
  children,
  label,
  submit
}: {
  children: ReactNode
  label: string
  submit: (data: FormData) => Promise<unknown>
}) {
  const [busy, set] = useState(false),
    [error, show] = useState('')
  return (
    <form
      className="d-stack"
      onSubmit={async (e) => {
        e.preventDefault()
        if (busy) return
        set(true)
        show('')
        try {
          await submit(new FormData(e.currentTarget))
        } catch (e) {
          show(failure(e))
        } finally {
          set(false)
        }
      }}
    >
      {children}
      {error && <span role="alert">{error}</span>}
      <button className="d-primary" disabled={busy}>
        {busy ? '처리 중…' : label}
      </button>
    </form>
  )
}
