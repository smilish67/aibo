import { useEffect, useState, useCallback, useRef, type ReactNode } from 'react'
import { Folder, X } from 'lucide-react'
import type { WorkViewProps, AiboClient, Project } from '@aibo/protocol'
export type Props = WorkViewProps & {
  onReview?: (
    source: { kind: 'issue' | 'thread'; id: string },
    projectId?: string,
    label?: string
  ) => void
  onFocusChange?: (id?: string) => void
  onSubjectProjectChange?: (projectId?: string) => void
}
export type Person = { id: string; name: string }
export const base = (p: Props) => '/api/workspaces/' + p.workspaceId
export const root = (p: Props) => 'aibo-work' + (p.compact ? ' aw-compact' : '')
export const stamp = (iso: string) =>
  new Date(iso).toLocaleString('ko-KR', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
export function write<T>(client: AiboClient, path: string, data: unknown, method = 'POST') {
  return client.request<T>(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  })
}
export function useData<T>(client: AiboClient, path?: string, version = 0) {
  const [state, set] = useState<{ path: string; data?: T; error?: boolean }>()
  useEffect(() => {
    if (!path) return
    let active = true
    client.request<T>(path).then(
      (data) => {
        if (active) set({ path, data })
      },
      () => {
        if (active) set({ path, error: true })
      }
    )
    return () => {
      active = false
    }
  }, [client, path, version])
  return state && state.path === path ? state : { data: undefined, error: false }
}
export function useWork(p: Props) {
  const [version, refresh] = useState(0)
  const [scope, setScope] = useState(p.projectId)
  const [error, setError] = useState('')
  useEffect(() => setScope(p.projectId), [p.projectId])
  const path = base(p)
  const projects = useData<Project[]>(p.client, path + '/projects')
  const people = useData<Person[]>(p.client, path + '/work-members')
  const reload = useCallback(() => refresh((v) => v + 1), [])
  const run = useCallback(async (fn: () => Promise<void>) => {
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(
        (e as { code?: string })?.code === 'approval_required'
          ? '승인이 필요해요. 받은 편지함을 확인하세요.'
          : '작업을 완료하지 못했어요. 접근 권한과 연결을 확인하세요.'
      )
    }
  }, [])
  const current = p.currentProjectId ?? p.projectId
  const toggle = current && (projects.data?.length ?? 0) > 1 && (
    <button
      type="button"
      aria-pressed={scope === current}
      onClick={() => setScope(scope === current ? undefined : current)}
    >
      <Folder />
      {scope === current ? '현재 프로젝트' : '모든 프로젝트'}
    </button>
  )
  const notice =
    error || projects.error || people.error ? (
      <p className="aw-alert" role="alert">
        {error || '워크스페이스를 불러오지 못했어요.'}
        <button type="button" aria-label="닫기" onClick={() => setError('')}>
          <X />
        </button>
      </p>
    ) : null
  return {
    projects: projects.data ?? [],
    people: people.data ?? [],
    scope,
    setScope,
    current,
    version,
    reload,
    run,
    notice,
    toggle,
    path
  }
}
export type Work = ReturnType<typeof useWork>
export function Empty({
  error,
  loading,
  children
}: {
  error?: boolean
  loading?: boolean
  children?: ReactNode
}) {
  return (
    <p role={error ? 'alert' : 'status'} className="aw-empty">
      {error ? '불러올 수 없어요. 권한과 연결을 확인하세요.' : loading ? '불러오는 중…' : children}
    </p>
  )
}
export function Overlay({
  title,
  close,
  children
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    element.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    return () => element.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.stopPropagation()
      }}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <header className="aw-bar">
        <strong>{title}</strong>
        <button type="button" aria-label="닫기" onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  )
}
export function person(people: Person[], id: string) {
  return people.find((x) => x.id === id)?.name ?? '알 수 없는 사용자'
}
