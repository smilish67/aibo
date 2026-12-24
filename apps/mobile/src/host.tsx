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
import { locale, tr } from '@aibo/words'

export type Place = 'aibo' | 'today' | 'issues' | 'work' | 'project'
export type Page =
  | { at: 'issue' | 'app' | 'task'; id: string }
  | { at: 'paper'; project: string; id: string }
  | { at: 'view'; project: string; id: string }
  | { at: 'session'; id: string; title?: string; project?: string }
  | { at: 'channels'; id?: string; thread?: string }
  /** Something that is being made beside the talk. */
  | { at: 'making'; project: string; id: string }
  /** What she has in hand. `mine`: to do something on it oneself. */
  | { at: 'hand'; mine?: true }
  | { at: 'talks' | 'menu' | 'memory' | 'settings' | 'all-issues' | 'tasks' }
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
  /** Puts another page where the open one is. */
  swap: (page: Page) => void
  show: (link: AssistantLink) => void
  about: (subject?: Subject) => void
  /** In the conversation of another project, that project is opened first. */
  say: (text: string, subject?: Subject, project?: string) => void
  /** Puts the caret where words to Aibo go, after what is already said for the person. */
  write: (words?: string) => void
  /** `label` names the button, when it does something else than undo. `from` is where it was said. */
  notify: (text: string, action?: () => void, label?: string, from?: string) => void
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
  issue?: { id: string; key: string }
  /** Its own copy of the project. `waits`: something in it is not in the project yet. */
  copy?: { branch: string; waits?: true }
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
  invalid_instruction: tr('Enter the code on the card under “Today”.'),
  approval_required: tr('Allow it under “Today” first.'),
  invalid_approval: tr('Already handled, or too late.'),
  approval_unavailable: tr('Already handled, or too late.'),
  stale_document: tr('The document changed in the meantime.'),
  document_not_found: tr("Can't find the document."),
  session_gone: tr('This session has ended.'),
  session_unavailable: tr('Aibo on your PC has to be running.'),
  question_resolved: tr('This question was already answered.'),
  companion_unavailable: tr('Connect an agent on the PC first.'),
  undo_unavailable: tr("It can't be undone any more."),
  undo_incomplete: tr('Later changes were left as they are.'),
  no_companion: tr('Connect an agent on the PC first.'),
  file_too_large: tr('The file is too large.'),
  host_unavailable: tr('Check the agent and where it is installed again.'),
  missing_tool: tr('There is no agent where it should run.'),
  unavailable_model: tr("The installed agent doesn't list the chosen model. Choose a model again."),
  character_changed: tr('It changed in the meantime. Please try again.'),
  session_without_copy: tr('This session has no copy of its own.'),
  session_working: tr('The session is still working. Try again when it has stopped.'),
  merge_busy: tr('The project is in the middle of a merge or a revert. Finish that first.'),
  merge_unfinished: tr('Not everything in the copy is committed yet.'),
  merge_conflict: tr('The project changed in the same places in the meantime.'),
  merge_in_the_way: tr('You have changes in these files that are not committed.'),
  merge_other_branch: tr('The project folder is on another branch now.'),
  merge_failed: tr("Git couldn't do this. Look at the project folder."),
  merge_held: tr('Another program is using these files. Close it and try again.'),
  merge_half: tr('The project is left half changed. Check these files.'),
  merge_gone: tr('The work is not in the project any more.')
}
const numbers: Record<number, string> = {
  400: tr("This can't be sent."),
  403: tr("You don't have access."),
  404: tr("Can't find it."),
  409: tr('It changed in the meantime. Please try again.'),
  410: tr('It took too long.'),
  413: tr('The file is too large.'),
  503: tr('No answer from the PC.')
}
export function failure(error: unknown) {
  if (!(error instanceof RequestError)) return tr('Not connected to your PC.')
  if (words[error.code]) return words[error.code] + error.files
  return numbers[error.status] ?? tr("That didn't work. Please try again.")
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
  if (!read.error) return <div className="waiting" role="status" aria-label={tr('Loading')} />
  return (
    <div className="empty" role="alert">
      {failure(read.error)}
      <button className="soft" onClick={read.reload}>
        {tr('Load again')}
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
        aria-label={tr('Project name')}
        placeholder={tr('Name')}
        maxLength={120}
        autoFocus={!!done}
      />
      <button className="main">{tr('Create')}</button>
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
  if (minutes < 1) return tr('Just now')
  if (minutes < 60) return tr('{minutes}m ago', { minutes })
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 864e5)
  if (!days) return tr('{round}h ago', { round: Math.round(minutes / 60) })
  if (days === 1) return tr('Yesterday')
  if (days < 7) return tr('{days}d ago', { days })
  return at.toLocaleDateString(locale(), { month: 'long', day: 'numeric' })
}
/** A due date the way people say it. */
export function due(date: string) {
  const [y, m, d] = date.split('-').map(Number)
  const days = Math.round((new Date(y!, m! - 1, d!).getTime() - new Date().setHours(0, 0, 0, 0)) / 864e5)
  const text =
    days === 0
      ? tr('Today')
      : days === 1
        ? tr('Tomorrow')
        : days === -1
          ? tr('Yesterday')
          : days > 1 && days < 7
            ? new Date(y!, m! - 1, d!).toLocaleDateString(locale(), { weekday: 'long' })
            : new Date(y!, m! - 1, d!).toLocaleDateString(locale(), { month: 'long', day: 'numeric' })
  const until =
    days === 0
      ? tr('Due today')
      : days === 1
        ? tr('Due tomorrow')
        : days === -1
          ? tr('Due yesterday')
          : tr('Due {text}§until', { text })
  return { days, text, until }
}
