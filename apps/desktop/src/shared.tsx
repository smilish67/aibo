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
import type { ServerEvent, WorkViewProps, BoardCard, AssistantSubject } from '@aibo/protocol'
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
export type Route = {
  section: Section
  id?: string
  channelId?: string
  workspaceWide?: boolean
  key: number
  returnTo?: string
}
export type Spotlight = Extract<ServerEvent, { type: 'aibo:spotlight' | 'anchor:takeover' }>
export type RefChip = { id: string; title: string }
export type Attempt = {
  id: string
  retry?: boolean
  subject?: AssistantSubject
  delegation?: import('@aibo/client').Delegation
}
export type Host = ShellProps & {
  setActiveChannel: (id?: string) => void
  setSubjectProject: (id?: string) => void
  writable: boolean
  root: string
  notify: (s: string, undo?: () => void) => void
  run: (f: () => Promise<unknown>, success?: string) => void
  go: (s: Section, id?: string, channelId?: string) => void
  open: NonNullable<WorkViewProps['onOpen']>
  insert: (
    p: string,
    type: 'material' | 'live_ref',
    payload: BoardCard['payload'],
    at?: Partial<Pick<BoardCard, 'x' | 'y' | 'width' | 'height'>>
  ) => Promise<BoardCard>
  focus: (p: string, id?: string, areaId?: string) => void
  ask: (p: string, text: string, ids?: string[], attempt?: Attempt) => Promise<boolean>
  chooseRefs: (p: string, refs: RefChip[]) => void
  /** Puts words before Aibo that the person can still change or send. */
  suggest: (text: string) => void
  forgetRefs: (p: string, area: string, removed: ReadonlySet<string>) => void
}
export const Context = createContext<Host | null>(null)
export const useHost = () => useContext(Context)!
/** The same thing keeps the same colour everywhere. */
export const hue = (id: string) => [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7)
export const string = (v: unknown) => (typeof v === 'string' ? v : '')
export const titleOf = (c: BoardCard) => string(c.payload.title) || '제목 없는 카드'
export const updated = (method: 'PUT' | 'PATCH', body: unknown) => ({
  method,
  body: JSON.stringify(body)
})
export function failure(e: unknown) {
  if (e instanceof RequestError) {
    const known: Record<string, string> = {
      python_unavailable: 'Windows용 Python 3.10~3.13(64비트)이 필요해요.',
      piper_missing: 'Piper 엔진과 음성 파일을 설치한 후 다시 선택하세요.',
      piper_install_failed: 'Piper 설치에 실패했어요. Python 설치와 PyPI 연결을 확인하세요.',
      piper_invalid:
        '지원하는 Piper 음성 모델인지 확인하세요. ONNX 파일과 같은 이름의 설정 파일이 필요해요.',
      invalid_instruction: '인증번호를 제외한 질문을 입력하세요.',
      cannot_queue: '오프라인 대기열에 저장할 수 없어요.',
      google_not_configured: '서버에 Google 연결 설정이 필요해요.',
      google_reauth: 'Google 계정을 다시 연결하세요.',
      approval_required: '받은 편지함에서 승인이 필요해요.',
      invalid_approval: '승인이 거절되었거나 만료됐어요.',
      stale_card: '다른 변경이 있어 최신 보드를 불러왔어요. 다시 시도하세요.',
      stale_document: '문서가 변경됐어요. 최신 내용을 확인한 뒤 다시 시도하세요.',
      document_not_found: '이 프로젝트에 문서가 없거나 열람 권한이 없어요.',
      challenge_pending: '인증 요청을 먼저 처리하세요.',
      verification_needed: '인증을 마친 후 다시 시도하세요.',
      relay_unavailable: 'Orca 연결이 필요해요. 서버에서 기기를 페어링하세요.',
      anchor_not_completed: '세션을 먼저 완료하세요.',
      area_name_taken: '이 프로젝트에서 이미 사용 중인 작업공간 이름이에요.',
      worktree_failed:
        '워크트리를 만들지 못했어요. 기준 저장소의 첫 커밋과 새 브랜치 이름을 확인하세요.',
      unavailable_model: '선택한 모델이 설치된 에이전트의 목록에 없어요. 모델을 다시 선택하세요.',
      host_unavailable: '설치 위치와 에이전트를 다시 확인하세요.',
      missing_tool: '선택한 실행 위치에 에이전트가 없어요.',
      folder_missing: '폴더가 이동되었거나 열 수 없어요.',
      operator_only: '이 PC의 최초 계정에서 설정할 수 있어요.',
      choose_folder: '작업 폴더를 다시 선택하세요.',
      invalid_port: '아이보 서버와 다른 음성 포트를 사용하세요.',
      character_changed: '활성 캐릭터가 바뀌었어요. 설정을 다시 열어 주세요.',
      key_taken: '이미 사용 중인 이슈 키예요. 키를 비우면 자동으로 생성해요.',
      undo_unavailable: '이제는 되돌릴 수 없어요.',
      undo_incomplete: '그 뒤에 또 바뀐 것은 그대로 두었어요.',
      duplicate_prefix: '다른 프로젝트 키를 선택하세요.'
    }
    return (
      known[e.code] ??
      (
        {
          400: '입력값과 형식을 확인하세요.',
          403: '이 작업에 대한 권한이 없어요.',
          404: '대상이나 서비스를 찾을 수 없어요.',
          409: '상태가 변경되었거나 이미 사용 중이에요.',
          410: '요청이 만료됐어요.',
          413: '파일이나 내용이 너무 커요.',
          503: '서비스 연결을 확인하세요.'
        } as Record<number, string>
      )[e.status] ??
      '요청을 처리하지 못했어요.'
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
/** Rows that belong together, with a word under them where one is needed. */
export function Group({
  title,
  note,
  children
}: {
  title?: string
  note?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="pc-group">
      {title && <h3>{title}</h3>}
      <div>{children}</div>
      {note && <small>{note}</small>}
    </section>
  )
}
/** What a whole view says while there is nothing in it. */
export function Empty({
  sign,
  title,
  children
}: {
  sign: ReactNode
  title: string
  children?: ReactNode
}) {
  return (
    <div className="d-void">
      {sign}
      <b>{title}</b>
      {children}
    </div>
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
      <footer className="d-foot">
        {error && <span role="alert">{error}</span>}
        <button className="d-primary" disabled={busy}>
          {busy ? '처리 중…' : label}
        </button>
      </footer>
    </form>
  )
}
