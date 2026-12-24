import { useEffect, useState, useCallback, useRef, type ReactNode } from 'react'
import { Folder, X } from 'lucide-react'
import type { WorkViewProps, AiboClient, Project } from '@aibo/protocol'
import { locale, tr } from '@aibo/words'
export type Props = WorkViewProps & {
  onReview?: (
    source: { kind: 'issue' | 'thread'; id: string },
    projectId?: string,
    label?: string
  ) => void
  onFocusChange?: (id?: string) => void
  onSubjectProjectChange?: (projectId?: string) => void
  /** Shows who is at an issue: `brief` in its row or card, in full inside the opened issue. */
  atWork?: (issueId: string, brief?: boolean) => ReactNode
  /** What stands at the end of the title line of the opened issue. */
  beside?: (issueId: string, projectId: string) => ReactNode
}
export type Person = { id: string; name: string }
export const base = (p: Props) => '/api/workspaces/' + p.workspaceId
export const root = (p: Props) => 'aibo-work' + (p.compact ? ' aw-compact' : '')
export const stamp = (iso: string) =>
  new Date(iso).toLocaleString(locale(), {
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
/** A form is inert while it saves, and what is inert has no focus. What is in the ref then gets it as
 * soon as the form can be used again. */
export function useFocusBack(busy: boolean) {
  const back = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (busy) return
    back.current?.focus()
    back.current = null
  }, [busy])
  return back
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
          ? tr('This needs a yes. Look in the inbox.')
          : tr("Couldn't finish it. Check your access and the connection.")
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
      {scope === current ? tr('This project') : tr('All projects')}
    </button>
  )
  const notice =
    error || projects.error || people.error ? (
      <p className="aw-alert" role="alert">
        {error || tr("Couldn't load the workspace.")}
        <button type="button" aria-label={tr('Close')} onClick={() => setError('')}>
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
      {error
        ? tr("Can't load this. Check your access and the connection.")
        : loading
          ? tr('Loading…')
          : children}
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
        <button type="button" aria-label={tr('Close')} onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  )
}
export function person(people: Person[], id: string) {
  return people.find((x) => x.id === id)?.name ?? tr('Unknown person')
}
