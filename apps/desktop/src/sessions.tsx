import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import { ChevronRight, GitBranch, Smartphone, X } from 'lucide-react'
import { doing, post, projectPath, RequestError, wayBack, workspacePath } from '@aibo/client'
import { TabSpace, type AgentChoice } from '@aibo/protocol'
import { locale, tr } from '@aibo/words'
import { rich } from '@aibo/words/react'
import { AgentIcon } from './agent-icon'
import { scopeKey, scopePath } from './areas'
import { carry } from './carry'
import { useMakings } from './makings'
import { PopupMenu } from './popup-menu'
import { useScheduled } from './scheduled'
import { failure, localReview, updated, useHost, useResource } from './shared'
import './sessions.css'

type Doing = 'idle' | 'working' | 'done' | 'blocked' | 'error'
/** An agent at work in a project, whether or not a tab shows it. */
export type Session = {
  id: string
  projectId: string
  areaId: string
  agent: AgentChoice['agent']
  model?: string
  title: string
  named: boolean
  state?: Doing
  kind?: 'permission' | 'question' | 'auth'
  say?: string
  parts: { id: string; state: Doing; kind?: Session['kind']; title?: string; say?: string }[]
  alive: boolean
  open: boolean
  by?: 'aibo' | 'phone'
  /** The issue it works on. */
  issue?: { id: string; key: string }
  /** It works in a copy of the project that is its own. `waits`: something in there is not in the
   * project yet. */
  copy?: { branch: string; waits?: true }
  /** Someone looks at it on their phone right now. */
  phone?: boolean
  /** A terminal without an agent, which its tab shows. */
  plain?: true
  /** Something Aibo wants to tell about it. */
  news?: 'done' | 'error' | 'blocked' | 'ended'
  startedAt: string
  changedAt: string
}
/** What it takes to show a session, also one that has ended and is on no list. */
export type SessionRef = Pick<Session, 'id' | 'agent' | 'model' | 'title'>
type Store = {
  list: Session[]
  /** Also the plain terminals, which are not worth a list. */
  all: Session[]
  /** The list has been read. */
  ready: boolean
  refresh: () => void
  /** The session on screen, if one is. */
  current?: string
  look: (id?: string) => void
  open: (session: Session) => void
  /** Show it on the canvas. */
  takeOut: (session: Session) => void
  rename: (session: Session, name: string | null) => void
  end: (session: Session) => void
  putAway: (session: Session) => void
  /** Brings what it made in its copy into the project. */
  bring: (session: Session) => void
}
const none: Session[] = []
/** Whether the page can be seen. */
const useWatched = () =>
  useSyncExternalStore(
    (change) => {
      document.addEventListener('visibilitychange', change)
      return () => document.removeEventListener('visibilitychange', change)
    },
    () => !document.hidden
  )
const Sessions = createContext<Store>({
  list: [],
  all: [],
  ready: false,
  refresh() {},
  look() {},
  open() {},
  takeOut() {},
  rename() {},
  end() {},
  putAway() {},
  bring() {}
})
export const useSessions = () => useContext(Sessions)
export const useSession = (id?: string) => useSessions().all.find((s) => s.id === id)

function askToSettle({ title }: Session) {
  const detail = tr(
    'Bring the work of the session “{title}” into the project and settle what is in the way.',
    { title }
  )
  window.dispatchEvent(new CustomEvent('aibo:say', { detail }))
}

/** Tells the desk that shows this session to close its tab. */
export type CloseTab = { slot: string; id: string; done?: boolean }

export function SessionStore({
  open,
  takeOut,
  place,
  hear,
  children
}: {
  open: (session: Session) => void
  takeOut: (session: Session) => void
  /** Whose conversation is on screen, with no name while no project is open. Absent while Aibo is
   * busy with a request. */
  place?: { project: string; area: string }
  hear: (project: string, area: string) => Promise<void>
  children: ReactNode
}) {
  const { client, workspace, notify, writable } = useHost()
  const path = workspacePath(workspace.id) + '/sessions'
  const watch = localReview ? window.aiboTerminal?.watch : undefined
  const { data, reload } = useResource<Session[]>(watch ? path + '?shells=1' : undefined)
  // A list that could not be read for a moment is better than none.
  const [known, keep] = useState<Session[]>()
  useEffect(() => data && keep(data), [data])
  const all = known ?? none
  const list = useMemo(() => all.filter((s) => !s.plain), [all])
  const ready = !!known
  const wanted = useRef<string>(undefined)
  useEffect(
    () =>
      watch?.((id) => {
        wanted.current = id ?? wanted.current
        reload()
      }),
    [watch, reload]
  )
  useEffect(() => {
    // Aibo or a notification of the computer points at a session.
    const show = (e: Event) => {
      wanted.current = (e as CustomEvent<string>).detail
      reload()
    }
    window.addEventListener('aibo:session', show)
    return () => window.removeEventListener('aibo:session', show)
  }, [reload])
  useEffect(() => {
    const session = data?.find((s) => s.id === wanted.current)
    if (!session) return
    wanted.current = undefined
    open(session)
  }, [data, open])
  const [current, look] = useState<string>()
  // Aibo tells how the work went that it gave away, once it has time. What someone
  // is just looking at, they see for themselves.
  const { project, area } = place ?? {}
  // What it made beside the talk comes first. Where it was wanted from another device, that one tells.
  const made = useMakings(project && area ? scopeKey(project, area) : '').filter(({ news }) => news)
  type Finished = { id: string; turn: string; projectId: string; areaId: string }
  const finished = useResource<Finished[]>(
    writable ? workspacePath(workspace.id) + '/assistant/makings' : undefined,
    ['app:changed']
  ).data
  // So does it with what it did by itself at a set time, wherever they are just now. In a browser it
  // waits until somebody looks. The app of the PC reaches them from behind other windows, too.
  const { data: tasks } = useScheduled()
  const watched = useWatched() || localReview
  const due = (tasks ?? []).filter((task) => task.news && watched)
  const untold = [
    ...(finished ?? [])
      .filter((one) => one.projectId !== project || one.areaId !== area)
      .map(({ turn, ...one }) => ({ ...one, news: turn })),
    ...list.filter((s) => s.news && !(s.id === current && s.news === 'blocked'))
  ]
  // The conversation on screen comes first. Work goes on in the others, too, one after the other.
  const next = made.length
    ? undefined
    : (untold.find((s) => s.projectId === project && s.areaId === area) ??
      (due.length ? undefined : untold[0]))
  const where = next?.projectId ?? project
  const its = next?.areaId ?? area
  const patience = !made.length ? 1500 : made.some(({ mine }) => mine) ? 300 : 20_000
  const news = [
    ...made.map(({ id, turn }) => id + turn),
    ...untold.filter((s) => s.projectId === where && s.areaId === its).map((s) => s.id + s.news),
    ...due.map((task) => task.id + task.last?.at)
  ].join()
  const [again, retry] = useState(0)
  useEffect(() => {
    if (!news || project === undefined || where === undefined || !its) return
    let timer = setTimeout(() => {
      hear(where, its).catch((e) => {
        if (e instanceof RequestError && e.code === 'conversation_busy')
          timer = setTimeout(() => retry((n) => n + 1), 8000)
      })
    }, patience)
    return () => clearTimeout(timer)
  }, [news, patience, project, where, its, again, hear])
  // Words for Aibo about a session go into the conversation of its project. Where another one is on
  // screen, they wait until that one has come forward.
  const here = useRef(place)
  here.current = place
  const waiting = useRef<Session>(undefined)
  const handOver = useCallback(
    (s: Session) => {
      const at = here.current
      if (at?.project === s.projectId && at.area === s.areaId) return askToSettle(s)
      waiting.current = s
      open(s)
    },
    [open]
  )
  useEffect(() => {
    const s = waiting.current
    if (!s || project === undefined) return
    waiting.current = undefined
    if (s.projectId === project && s.areaId === area) askToSettle(s)
  }, [project, area])
  const store = useMemo<Store>(() => {
    const change = (id: string, body: object) =>
      client.request(path + '/' + encodeURIComponent(id), updated('PATCH', body)).then(reload)
    const say = (work: Promise<unknown>) => void work.catch((e) => notify(failure(e)))
    async function bring(s: Session) {
      const copy = path + '/' + encodeURIComponent(s.id) + '/bring'
      try {
        const { files, merge } = await client.request<{ files: string[]; merge?: string }>(
          copy,
          post({})
        )
        reload()
        if (!files.length) return notify(tr('There is nothing to bring into the project.'))
        const count = files.length
        notify(
          tr('{count} {count/file is/files are} in the project now.', { count }),
          wayBack(
            () => client.request(copy + '?merge=' + merge, { method: 'DELETE' }),
            notify,
            failure,
            reload
          )
        )
      } catch (e) {
        const inTheWay = e instanceof RequestError && e.code.startsWith('merge_') && !e.theirs
        notify(failure(e), inTheWay ? () => handOver(s) : undefined, tr('Leave it to Aibo'))
      }
    }
    async function closeTab({ id, projectId, areaId }: Session) {
      const detail: CloseTab = { slot: scopeKey(projectId, areaId), id }
      window.dispatchEvent(new CustomEvent('aibo:close-tab', { detail }))
      if (detail.done) return
      // No desk of this window holds the tab, for example right after a start.
      const tabs = scopePath(projectPath(workspace.id, projectId) + '/tabs', areaId)
      const space = TabSpace.parse(await client.request(tabs))
      const rest = space.tabs.filter((t) => t.id !== id)
      if (rest.length === space.tabs.length) return
      const activeTabId = space.activeTabId === id ? rest[0].id : space.activeTabId
      await client.request(tabs, updated('PUT', { ...space, tabs: rest, activeTabId }))
    }
    return {
      list,
      all,
      ready,
      refresh: reload,
      current,
      look,
      open,
      takeOut,
      rename: (s, name) => say(change(s.id, { name })),
      bring: (s) => void bring(s),
      end: (s) =>
        say(
          (async () => {
            if (s.open) await closeTab(s)
            if (s.alive) await client.request(path + '/' + encodeURIComponent(s.id) + '/end', post())
            notify(tr('Ended the session “{title}”', { title: s.title }), () => open(s))
            reload()
          })()
        ),
      putAway: (s) =>
        say(
          change(s.id, { hidden: true }).then(() =>
            notify(tr('Removed the session “{title}” from the list', { title: s.title }), () =>
              say(change(s.id, { hidden: false }))
            )
          )
        )
    }
  }, [client, path, list, all, ready, current, open, takeOut, reload, notify, workspace.id, handOver])
  return <Sessions.Provider value={store}>{children}</Sessions.Provider>
}

export function SessionIcon({
  session,
  agent = 'shell'
}: {
  session?: Pick<Session, 'state' | 'kind' | 'agent' | 'alive'>
  agent?: AgentChoice['agent']
}) {
  const state = session && (session.alive || session.state === 'done') ? session.state : undefined
  return (
    <span className="ws-icon" data-state={state}>
      <AgentIcon agent={session?.agent ?? agent} />
      {state && state !== 'idle' && <span className="d-sr">{doing(session!)}</span>}
    </span>
  )
}

function since(iso: string) {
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

const copyWords = ({ branch, waits }: NonNullable<Session['copy']>) =>
  waits
    ? tr('Something in its copy is not in the project yet')
    : tr('Works in a copy of its own ({branch})', { branch })
function CopySign({ copy }: { copy: NonNullable<Session['copy']> }) {
  const words = copyWords(copy)
  return (
    <GitBranch className="ws-copy" data-waits={copy.waits} role="img" aria-label={words}>
      <title>{words}</title>
    </GitBranch>
  )
}

function Row({ session: s, past, mini }: { session: Session; past?: boolean; mini?: boolean }) {
  const { current, open, takeOut, rename, end, putAway, bring } = useSessions()
  const host = useHost()
  const [editing, edit] = useState(false)
  const [menu, show] = useState<{ x: number; y: number }>()
  const label = doing(s)
  const input = useRef<HTMLInputElement>(null)
  // What needs the person comes first. The menu still leads to the issue.
  const issue = mini || s.state === 'blocked' ? undefined : s.issue
  const copy = mini ? undefined : s.copy
  const openIssue = () => host.open('issue', s.issue!.id)
  // The key leaves no room for the time beside it, which the tooltip keeps.
  const time = past ? since(s.changedAt) : undefined
  const working = s.alive && s.state === 'working'
  const acts: [string, () => void][] = []
  if (s.copy?.waits && !working) acts.push([tr('Bring into the project'), () => bring(s)])
  if (s.issue) acts.push([tr('Open {key}', { key: s.issue.key }), openIssue])
  if (editing)
    return (
      <input
        ref={input}
        className="ws-rename"
        aria-label={tr('Session name')}
        defaultValue={s.title}
        maxLength={200}
        autoFocus
        onFocus={(e) => e.target.select()}
        onBlur={(e) => {
          const name = e.target.value.trim()
          if (name !== s.title) rename(s, name || null)
          edit(false)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') e.currentTarget.value = s.title
          if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur()
          e.stopPropagation()
        }}
      />
    )
  return (
    <div
      className="ws-row"
      data-state={s.state}
      data-rest={!s.alive || undefined}
      data-kept={!!(issue || copy) || undefined}
      data-testid="session"
      onContextMenu={(e) => {
        e.preventDefault()
        show({ x: e.clientX, y: e.clientY })
      }}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move'
        carry(e, s.projectId, { window: 'session', refId: s.id })
      }}
    >
      <button
        title={[s.title, label, s.say, issue && time].filter(Boolean).join('\n')}
        aria-label={[s.title, label, copy && copyWords(copy)].filter(Boolean).join(' · ')}
        aria-current={current === s.id || undefined}
        onClick={() => open(s)}
      >
        <SessionIcon session={s} />
        {!mini && (
          <>
            <span className="d-truncate">{s.title}</span>
            {s.phone && (
              <Smartphone className="ws-phone" role="img" aria-label={tr('On the phone now')}>
                <title>{tr('On the phone now')}</title>
              </Smartphone>
            )}
            {past ? !issue && <small>{time}</small> : s.state === 'blocked' && <em>{label}</em>}
            {copy && <CopySign copy={copy} />}
          </>
        )}
      </button>
      {issue && (
        <button
          className="ws-key"
          title={tr('Open {key}', { key: issue.key })}
          aria-label={tr('Open {key}', { key: issue.key })}
          onClick={openIssue}
        >
          {issue.key}
        </button>
      )}
      {!mini && (
        <button
          className="ws-close"
          title={past ? tr('Remove from the list') : tr('End session')}
          aria-label={s.title + (past ? ' ' + tr('Remove from the list') : ' ' + tr('End session'))}
          onClick={() => (past ? putAway(s) : end(s))}
        >
          <X />
        </button>
      )}
      {menu && (
        <PopupMenu
          {...menu}
          close={() => show(undefined)}
          rows={[
            ...acts,
            [tr('Take out onto the canvas'), () => takeOut(s)],
            [tr('Rename'), () => edit(true)],
            past ? [tr('Remove from the list'), () => putAway(s)] : [tr('End session'), () => end(s)]
          ]}
        />
      )}
    </div>
  )
}

/** The agents of a project, under its name. `brief` shows only those that go on without you. */
export function SessionList({
  project,
  area,
  mini,
  brief
}: {
  project: string
  area?: string
  mini?: boolean
  brief?: boolean
}) {
  const { list } = useSessions()
  const [unfolded, unfold] = useState(false)
  const mine = list.filter(
    (s) => s.agent !== 'shell' && s.projectId === project && (!area || s.areaId === area)
  )
  const now = mine.filter((s) => (brief ? s.alive && s.state !== 'idle' && s.state : s.alive || s.open))
  const past = brief || mini ? [] : mine.filter((s) => !now.includes(s)).reverse()
  if (!now.length && !past.length) return null
  return (
    <div className="ws-list" role="group" aria-label={tr('Sessions')}>
      {now.map((s) => (
        <div key={s.id}>
          <Row session={s} mini={mini} />
          {!mini &&
            s.parts.slice(0, 8).map((part) => (
              <button
                key={part.id}
                className="ws-part"
                data-state={part.state}
                title={[part.title, doing(part), part.say].filter(Boolean).join('\n')}
              >
                <i />
                <span className="d-truncate">{part.title ?? part.id}</span>
              </button>
            ))}
        </div>
      ))}
      {past.length > 0 && (
        <button className="ws-past" aria-expanded={unfolded} onClick={() => unfold(!unfolded)}>
          <ChevronRight />
          {rich('Earlier sessions {count}', { count: <small>{past.length}</small> })}
        </button>
      )}
      {unfolded && past.map((s) => <Row key={s.id} session={s} past />)}
    </div>
  )
}

/** On a folded sidebar, the one thing worth knowing about a project. */
export function ProjectMark({ project }: { project: string }) {
  const { list } = useSessions()
  const mine = list.filter((s) => s.projectId === project && s.alive)
  const state = (['blocked', 'error', 'done'] as const).find((v) => mine.some((s) => s.state === v))
  return state ? <i className="ws-dot" data-state={state} /> : null
}

/** Who is at an issue. In a list the marks of those who are at it now or left something waiting,
 * in the opened issue a line for each who is or was. */
export function AtWork({ issue, brief }: { issue: string; brief?: boolean }) {
  const { list, open } = useSessions()
  const all = list.filter((s) => s.issue?.id === issue)
  const shown = brief
    ? all.filter((s) => s.alive || s.copy?.waits).slice(0, 3)
    : [
        ...all.filter((s) => s.alive),
        ...all.filter((s) => !s.alive).sort((a, b) => b.changedAt.localeCompare(a.changedAt))
      ].slice(0, 5)
  if (!shown.length) return null
  return (
    <div className={brief ? 'ws-marks' : 'ws-at'} role="group" aria-label={tr('Sessions')}>
      {shown.map((s) => {
        const state = s.alive ? doing(s) : since(s.changedAt)
        const words = [s.title, state, s.copy?.waits && copyWords(s.copy)].filter(Boolean).join(' · ')
        return (
          <button
            key={s.id}
            type="button"
            title={words}
            aria-label={words}
            data-rest={!s.alive || undefined}
            onClick={() => open(s)}
          >
            <SessionIcon session={s} />
            {!brief && (
              <>
                <span className="d-truncate">{s.title}</span>
                {s.copy?.waits && <CopySign copy={s.copy} />}
                <small>{state}</small>
              </>
            )}
          </button>
        )
      })}
    </div>
  )
}
