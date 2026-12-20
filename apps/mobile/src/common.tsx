import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useCallback,
  type ReactNode,
  type PointerEvent
} from 'react'
import { RequestError, type ShellProps } from '@aibo/client'
import type { ServerEvent, WorkViewProps } from '@aibo/protocol'
import { X, RefreshCw } from 'lucide-react'

export interface Mobile extends ShellProps {
  notify: (s: string) => void
  openBrief: () => void
  choose: () => void
  preview: (id: string, project: string, heading?: string) => void
  room: (id: string, project?: string) => void
  section: (kind: 'issues' | 'channels' | 'inbox' | 'search' | 'apps') => void
  open: NonNullable<WorkViewProps['onOpen']>
  delegate: (text: string, p?: string) => Promise<void>
  edit: (draft: string, blocks?: string[]) => void
  guarded: (url: string, body: Record<string, unknown>) => Promise<boolean>
}
export const Context = createContext<Mobile | null>(null)
export function useMobile() {
  return useContext(Context)!
}

export function message(error: unknown) {
  if (error instanceof RequestError) {
    if (error.code === 'session_gone') return '종료된 세션이에요. 세션을 새로고침하세요.'
    if (error.status === 404) return '자료를 찾을 수 없거나 열람 권한이 없어요.'
    if (error.code === 'relay_unavailable') return '데스크톱에서 오르카를 연결한 뒤 다시 시도하세요.'
    if (error.code === 'cannot_queue')
      return '메시지를 대기열에 저장할 수 없어요. 연결 후 다시 보내세요.'
    if (error.code === 'invalid_approval') return '승인이 거절되었거나 만료됐어요.'
    if (error.status === 403) return '이 작업을 수행할 권한이 없어요.'
    if (error.status === 410) return '인증 요청이 만료됐거나 이미 사용됐어요.'
    if (error.status === 409) return '상태가 변경됐어요. 다시 확인하세요.'
    if (error.status === 400) return '입력한 내용을 확인하세요.'
    if (error.status === 413) return '파일이나 입력 내용이 너무 커요.'
  }
  return '연결을 확인하고 다시 시도하세요.'
}

export function useEvent(fn: (e: ServerEvent) => void) {
  const { client } = useMobile()
  const latest = useRef(fn)
  latest.current = fn
  useEffect(() => client.subscribe((event) => latest.current(event)), [client])
}

// Invalidate on reconnect and relevant workspace events. Never show the previous path's snapshot.
export function useData<T>(path: string | null, events: ServerEvent['type'][] = [], interval = 0) {
  const { client, deviceId } = useMobile()
  const [version, setVersion] = useState(0)
  const refresh = useCallback(() => setVersion((n) => n + 1), [])
  const [result, set] = useState<{ path: string; data?: T; error?: unknown }>()
  // Some snapshots (e.g. a one-use challenge) cannot be shown while revalidating.
  const reset = useCallback(() => {
    set(undefined)
    refresh()
  }, [refresh])
  useEvent((e) => {
    if (e.type === 'ws:ready' || events.includes(e.type)) refresh()
  })
  useLayoutEffect(() => {
    if (!path) {
      set(undefined)
      return
    }
    const abort = new AbortController()
    // Reconnecting can replace the login without changing this URL. Invalidate
    // account-bound results before paint, even for same-path retries.
    const headers = path.startsWith('/api/google/') ? { 'X-Aibo-Device': deviceId } : undefined
    if (headers) set(undefined)
    client.request<T>(path, { signal: abort.signal, headers }).then(
      (data) => {
        if (!abort.signal.aborted) set({ path, data })
      },
      (error) => {
        if (!abort.signal.aborted) set({ path, error })
      }
    )
    return () => abort.abort()
  }, [client, deviceId, path, version])
  useEffect(() => {
    if (!path) return
    const resume = () => {
      if (!document.hidden) refresh()
    }
    const timer = interval ? window.setInterval(resume, interval) : undefined
    document.addEventListener('visibilitychange', resume)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [path, interval, refresh])
  return { ...(result?.path === path ? result : undefined), refresh, reset }
}

export function Failed({ error, refresh }: { error?: unknown; refresh: () => void }) {
  return error ? (
    <div className="quiet" role="alert">
      {message(error)}{' '}
      <button className="soft" onClick={refresh}>
        <RefreshCw />
        다시 시도
      </button>
    </div>
  ) : (
    <p className="quiet" role="status">
      불러오는 중…
    </p>
  )
}

export function usePull(direction: 'up' | 'down', action: () => void) {
  const start = useRef<number | null>(null)
  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (!e.isPrimary || e.button !== 0) return
      start.current = e.clientY
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      if (start.current !== null && (e.clientY - start.current) * (direction === 'up' ? -1 : 1) > 38)
        action()
      start.current = null
    },
    onPointerCancel() {
      start.current = null
    }
  }
}

export function Sheet({
  title,
  close,
  children
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const pull = usePull('down', close)
  useEffect(() => {
    const node = ref.current!
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog
      className="sheet"
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="panel">
        <header className="sheet-head">
          <div
            {...pull}
            className="grip"
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') close()
            }}
          >
            <i />
            <h2>{title}</h2>
          </div>
          <button
            className="round"
            aria-label="닫기"
            onClick={close}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') close()
            }}
          >
            <X />
          </button>
        </header>
        <div className="sheet-content">{children}</div>
      </div>
    </dialog>
  )
}

export function safeLink(value: unknown) {
  if (typeof value === 'string' && /^https?:\/\//i.test(value)) {
    try {
      const u = new URL(value)
      if (!u.username && !u.password) return u.href
    } catch {}
  }
}
export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
