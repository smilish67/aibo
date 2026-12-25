import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { Part, RequestError, type Region, type ShellProps } from '@aibo/client'
import type {
  AssistantLink,
  AssistantSubject,
  BoardCard,
  ServerEvent,
  WorkViewProps
} from '@aibo/protocol'
import { X, RefreshCw } from 'lucide-react'
import { tr } from '@aibo/words'

// Packaging hint only. Core authorization and Electron permissions stay authoritative.
export const localReview =
  typeof document !== 'undefined' && document.documentElement.dataset.aiboEdition === 'local'

export const labels = {
  search: tr('Search everything'),
  /** Everything of today: what waits for the person, and what is set for a time. */
  inbox: tr('Today'),
  issues: tr('Issues'),
  channels: tr('Channels'),
  arcadia: tr('Arcadia'),
  apps: tr('Today'),
  studio: tr('Character studio')
}
export type Section = keyof typeof labels
/** What waits for the person and what is set for a time stand in one place on the PC. */
export const standsAt = (section: Section): Section => (section === 'inbox' ? 'apps' : section)
export type Route = {
  section: Section
  id?: string
  channelId?: string
  workspaceWide?: boolean
  key: number
  returnTo?: string
  /** What the talk was about before, until the view knows it of the one thing it goes to. */
  subject?: string
}
export type Spotlight = Extract<ServerEvent, { type: 'aibo:spotlight' | 'anchor:takeover' }>
/** What a button beside Aibo leads to. Only this window knows of a tab. */
export type Lead =
  | AssistantLink
  | (Extract<Spotlight, { type: 'aibo:spotlight' }> & { kind: 'tab'; label: string; session?: true })
export type RefChip = { id: string; title: string }
export type Attempt = {
  id: string
  /** Whether the person's hands were off when they began to say it. */
  handsOff?: boolean
  retry?: boolean
  subject?: AssistantSubject
  delegation?: import('@aibo/client').Delegation
}
export type Host = ShellProps & {
  /** What a view of the whole workspace has in front: the channel, and the project that it is about. */
  setActiveChannel: (view: number, id?: string) => void
  setSubjectProject: (view: number, id?: string) => void
  writable: boolean
  root: string
  /** A notice, with a button where something can be done about it: Undo unless named otherwise. */
  notify: (s: string, act?: () => void, label?: string) => void
  run: (f: () => Promise<unknown>, success?: string) => void
  go: (s: Section, id?: string, channelId?: string) => void
  open: NonNullable<WorkViewProps['onOpen']>
  insert: (
    p: string,
    type: 'material' | 'live_ref',
    payload: BoardCard['payload'],
    at?: Partial<Pick<BoardCard, 'x' | 'y' | 'width' | 'height'>> & { near?: Region }
  ) => Promise<BoardCard>
  focus: (p: string, id?: string, areaId?: string) => void
  ask: (p: string, text: string, ids?: string[], attempt?: Attempt) => Promise<boolean>
  chooseRefs: (p: string, refs: RefChip[]) => void
  /** Puts words before Aibo that the person can still change or send. */
  suggest: (text: string) => void
  forgetRefs: (p: string, area: string, removed: ReadonlySet<string>) => void
  /** What Aibo makes beside the talk in one conversation. */
  makings: (slot: string) => import('@aibo/client').Makings
}
export const Context = createContext<Host | null>(null)
export const useHost = () => useContext(Context)!
/** The same thing keeps the same colour everywhere. */
export const hue = (id: string) => [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7)
export const string = (v: unknown) => (typeof v === 'string' ? v : '')
export const titleOf = (c: BoardCard) => string(c.payload.title) || tr('Untitled card')
export const updated = (method: 'PUT' | 'PATCH', body: unknown) => ({
  method,
  body: JSON.stringify(body)
})
export function failure(e: unknown) {
  if (e instanceof RequestError) {
    const known: Record<string, string> = {
      python_unavailable: tr('Python 3.10–3.13 for Windows (64-bit) is needed.'),
      piper_missing: tr('Install the Piper engine and a voice file, then choose again.'),
      piper_install_failed: tr("Couldn't install Piper. Check Python and the connection to PyPI."),
      piper_invalid: tr(
        'Check that it is a supported Piper voice. It needs an ONNX file and a settings file of the same name.'
      ),
      invalid_instruction: tr('Leave the code out of your question.'),
      cannot_queue: tr("Can't keep it in the offline queue."),
      google_not_configured: tr('The server needs to be set up for Google.'),
      google_reauth: tr('Connect your Google account again.'),
      approval_required: tr('It needs your approval under “Today”.'),
      invalid_approval: tr('The approval was declined or has expired.'),
      stale_card: tr('There were other changes, so the latest board was loaded. Please try again.'),
      stale_document: tr('The document changed. Look at the latest version and try again.'),
      document_not_found: tr('This project has no such document, or you may not see it.'),
      challenge_pending: tr('Handle the request for a code first.'),
      verification_needed: tr('Finish the login and try again.'),
      relay_unavailable: tr('Orca has to be connected. Pair the device on the server.'),
      anchor_not_completed: tr('End the session first.'),
      area_name_taken: tr('This project already has a work area with that name.'),
      worktree_failed: tr(
        "Couldn't create the worktree. Check that the repository has a first commit, and the name of the new branch."
      ),
      unavailable_model: tr("The installed agent doesn't list the chosen model. Choose a model again."),
      host_unavailable: tr('Check the agent and where it is installed again.'),
      missing_tool: tr('There is no agent where it should run.'),
      folder_missing: tr("The folder was moved or can't be opened."),
      operator_only: tr('The first account of this PC can set this.'),
      choose_folder: tr('Choose the working folder again.'),
      invalid_port: tr("Use a voice port other than the one of Aibo's server."),
      character_changed: tr('The active character changed. Open the settings again.'),
      key_taken: tr('This issue key is taken. Leave it empty and one is made for you.'),
      undo_unavailable: tr("It can't be undone any more."),
      undo_incomplete: tr('Later changes were left as they are.§pc'),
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
      merge_gone: tr('The work is not in the project any more.'),
      duplicate_prefix: tr('Choose another project key.')
    }
    if (known[e.code]) return known[e.code] + e.files
    return (
      (
        {
          400: tr('Check what you entered and its form.'),
          403: tr("You aren't allowed to do this."),
          404: tr("Can't find the item or the service."),
          409: tr('It has changed or is already in use.'),
          410: tr('The request has expired.'),
          413: tr('The file or text is too large.'),
          503: tr('Check the connection to the service.')
        } as Record<number, string>
      )[e.status] ?? tr("Couldn't handle the request.")
    )
  }
  return tr('Check the connection and try again.')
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
            {tr('Try again')}
          </button>
        </>
      ) : (
        tr('Loading…')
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
          <button className="d-end" aria-label={tr('Close')} onClick={close}>
            <X />
          </button>
        </div>
        <Part>{children}</Part>
      </div>
    </dialog>
  )
}
/** Rows that belong together, with a word under them where one is needed. */
export function Group({
  title,
  act,
  note,
  children
}: {
  title?: string
  /** A small button beside the title, for all of the rows. */
  act?: ReactNode
  note?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="pc-group" aria-label={title}>
      {act ? (
        <header>
          <h3>{title}</h3>
          {act}
        </header>
      ) : (
        title && <h3>{title}</h3>
      )}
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
          {busy ? tr('Working…') : label}
        </button>
      </footer>
    </form>
  )
}
