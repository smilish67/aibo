import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { RequestError, type ShellProps } from '@aibo/client'
import type { AgentChoice, AssistantLink, AssistantSubject, ServerEvent } from '@aibo/protocol'

export type Place = 'aibo' | 'today' | 'issues' | 'work' | 'project'
export type Page =
  | { at: 'issue' | 'app'; id: string }
  | { at: 'paper'; project: string; id: string }
  | { at: 'view'; project: string; id: string }
  | { at: 'session'; id: string; title?: string; project?: string }
  | { at: 'channels'; id?: string; thread?: string }
  /** What she has in hand. `mine`: to do something on it oneself. */
  | { at: 'hand'; mine?: true }
  | { at: 'talks' | 'menu' | 'memory' | 'settings' | 'all-issues' }
export type Route = { place: Place; pages: Page[] }
/** What the person is looking at, so that "this" means it. */
export type Subject = { label: string; subject?: AssistantSubject; ids?: string[] }

export type Host = ShellProps & {
  /** Address of the workspace. */
  root: string
  /** The phone of someone's own PC, not a guest of a hosted server. */
  pc: boolean
  route: Route
  go: (place: Place, ...pages: Page[]) => void
  push: (page: Page) => void
  back: () => void
  show: (link: AssistantLink) => void
  about: (subject?: Subject) => void
  say: (text: string, subject?: Subject) => void
  /** Puts the caret where words to Aibo go. */
  write: () => void
  notify: (text: string, undo?: () => void) => void
  run: (work: () => Promise<unknown>, done?: string) => Promise<boolean>
  /** Counts up whenever sessions or questions changed. */
  sessions: Read<Session[]>
}
const Context = createContext<Host>(null!)
export const HostProvider = Context.Provider
export const useHost = () => useContext(Context)

export type Doing = 'idle' | 'working' | 'done' | 'blocked' | 'error'
export type Session = {
  id: string
  projectId: string
  areaId: string
  agent: AgentChoice['agent']
  title: string
  state?: Doing
  kind?: 'permission' | 'question' | 'auth'
  say?: string
  parts: { id: string; state: Doing; title?: string; say?: string }[]
  alive: boolean
  open: boolean
  by?: 'aibo' | 'phone'
  news?: 'done' | 'error' | 'blocked' | 'ended'
  startedAt: string
  changedAt: string
}

export type Read<T> = { data?: T; error?: unknown; reload: () => void }
/** Reads an address, and again when something about it may have changed. */
export function useRead<T>(
  client: ShellProps['client'],
  path: string | undefined,
  events: ServerEvent['type'][] = [],
  device?: string
): Read<T> {
  const [result, set] = useState<{ path?: string; data?: T; error?: unknown }>({})
  const [turn, again] = useState(0)
  const reload = useCallback(() => again((n) => n + 1), [])
  useEffect(() => {
    if (!path) return
    const life = new AbortController()
    client
      .request<T>(path, {
        signal: life.signal,
        ...(device ? { headers: { 'X-Aibo-Device': device } } : {})
      })
      .then(
        (data) => life.signal.aborted || set({ path, data }),
        (error) =>
          life.signal.aborted ||
          set((before) => ({ path, data: before.path === path ? before.data : undefined, error }))
      )
    return () => life.abort()
  }, [client, path, device, turn])
  const wanted = events.join()
  useEffect(() => {
    if (!path) return
    let timer: ReturnType<typeof setTimeout>
    const soon = () => {
      clearTimeout(timer)
      timer = setTimeout(reload, 150)
    }
    const off = client.subscribe((e) => {
      if (e.type === 'ws:ready' || wanted.split(',').includes(e.type)) soon()
    })
    const seen = () => document.hidden || soon()
    document.addEventListener('visibilitychange', seen)
    return () => {
      off()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', seen)
    }
  }, [client, path, wanted, reload])
  return result.path === path ? { ...result, reload } : { reload }
}

const words: Record<string, string> = {
  invalid_instruction: '인증번호는 ‘오늘’의 카드에 넣어 주세요.',
  approval_required: '‘오늘’에서 먼저 허용해 주세요.',
  invalid_approval: '이미 처리했거나 시간이 지났어요.',
  approval_unavailable: '이미 처리했거나 시간이 지났어요.',
  stale_document: '그사이 문서가 바뀌었어요.',
  document_not_found: '문서를 찾을 수 없어요.',
  session_gone: '이미 끝난 세션이에요.',
  session_unavailable: 'PC의 아이보가 켜져 있어야 해요.',
  question_resolved: '이미 답한 질문이에요.',
  companion_unavailable: 'PC에서 아이보의 두뇌를 먼저 연결해 주세요.',
  undo_unavailable: '이제는 되돌릴 수 없어요.',
  undo_incomplete: '그 뒤에 또 바뀐 것은 그대로 뒀어요.',
  no_companion: 'PC에서 아이보의 두뇌를 먼저 연결해 주세요.',
  file_too_large: '파일이 너무 커요.'
}
const numbers: Record<number, string> = {
  400: '보낼 수 없는 내용이에요.',
  403: '권한이 없어요.',
  404: '찾을 수 없어요.',
  409: '그사이 바뀌었어요. 다시 해 주세요.',
  410: '시간이 지났어요.',
  413: '파일이 너무 커요.',
  503: 'PC에서 응답이 없어요.'
}
export function failure(error: unknown) {
  if (!(error instanceof RequestError)) return 'PC와 연결되지 않았어요.'
  return words[error.code] ?? numbers[error.status] ?? '하지 못했어요. 다시 해 주세요.'
}
export const updated = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) })

/** The place where something waits, fails or is empty. */
export function Quiet<T>({
  read,
  empty,
  children
}: {
  read: Pick<Read<T>, 'data' | 'error' | 'reload'>
  empty?: ReactNode
  children?: ReactNode
}) {
  if (read.data !== undefined) return empty ? <div className="empty">{empty}</div> : children
  if (!read.error) return <div className="waiting" role="status" aria-label="불러오는 중" />
  return (
    <div className="empty" role="alert">
      {failure(read.error)}
      <button className="soft" onClick={read.reload}>
        다시 불러오기
      </button>
    </div>
  )
}

export function NewProject({ done }: { done?: () => void }) {
  const { createProject, selectProject, go, run } = useHost()
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const name = String(new FormData(e.currentTarget).get('name')).trim()
        if (!name) return done?.()
        void run(async () => {
          selectProject((await createProject({ name })).id)
          go('aibo')
        })
      }}
    >
      <input
        name="name"
        aria-label="프로젝트 이름"
        placeholder="이름"
        maxLength={120}
        autoFocus={!!done}
      />
      <button className="main">만들기</button>
    </form>
  )
}

export function useLatest<T>(value: T) {
  const ref = useRef(value)
  useLayoutEffect(() => {
    ref.current = value
  })
  return ref
}

export function since(iso: string) {
  const at = new Date(iso)
  const minutes = Math.round((Date.now() - at.getTime()) / 60000)
  if (minutes < 1) return '방금'
  if (minutes < 60) return minutes + '분 전'
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 864e5)
  if (!days) return Math.round(minutes / 60) + '시간 전'
  if (days === 1) return '어제'
  if (days < 7) return days + '일 전'
  return at.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })
}
/** A due date the way people say it. */
export function due(date: string) {
  const [y, m, d] = date.split('-').map(Number)
  const days = Math.round((new Date(y!, m! - 1, d!).getTime() - new Date().setHours(0, 0, 0, 0)) / 864e5)
  const text =
    days === 0
      ? '오늘'
      : days === 1
        ? '내일'
        : days === -1
          ? '어제'
          : days > 1 && days < 7
            ? new Date(y!, m! - 1, d!).toLocaleDateString('ko-KR', { weekday: 'long' })
            : `${m}월 ${d}일`
  return { days, text }
}
