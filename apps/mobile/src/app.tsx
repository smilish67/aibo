import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import {
  CalendarCheck2,
  ChevronDown,
  ChevronLeft,
  CircleDot,
  LayoutDashboard,
  SquareTerminal
} from 'lucide-react'
import {
  AlongProvider,
  Part,
  post,
  projectPath,
  request,
  RequestError,
  useReadRequests,
  wayBack,
  workspacePath,
  type ScheduledTask,
  type ShellProps
} from '@aibo/client'
import type { AssistantLink, InstructionResult, ProjectArea } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { rich } from '@aibo/words/react'
import {
  failure,
  HostProvider,
  useLatest,
  useRead,
  type Host,
  type Page,
  type Place,
  type Route,
  type Session,
  type Subject
} from './host'
import { Mark } from './mark'
import { Capsule, Figure, Words } from './stage'
import { Sheet, useLeaving } from './sheet'
import { useTalk, type Talk } from './talk'
import { useVoice } from './voice'
import { Today, useToday } from './today'
import { ToolPage } from './apps'
import { TaskPage, Tasks } from './scheduled'
import { Issue, Issues, NewIssue } from './issues'
import { Work } from './work'
import { Board } from './board'
import { Paper, Text } from './paper'
import { MakingPage } from './making'
import { Memory, Menu, Settings, Talks } from './menu'
import HandPage from './hand'

/** A part that is fetched when it is first opened. While it can't be, the page stays on its way, for
 * boot.ts to load it anew. A part that is still missing after that says that something is wrong. */
const held =
  <T,>(load: () => Promise<T>) =>
  () =>
    load().catch((error): Promise<T> => {
      if (sessionStorage.getItem('aibo:again')) throw error
      return new Promise(() => {})
    })
const Terminal = lazy(held(() => import('./terminal')))
const View = lazy(held(() => import('./view')))
const Channels = lazy(held(() => import('./original').then((m) => ({ default: m.Channels }))))
const AllIssues = lazy(held(() => import('./original').then((m) => ({ default: m.AllIssues }))))

const first: Route = { place: 'aibo', pages: [] }
type Kept = { aibo?: Route; depth?: number } | null
/** Where the person is, kept in the history of the page so that a swipe back works. */
function useRoute() {
  const [route, set] = useState<Route>(() => (history.state as Kept)?.aibo ?? first)
  useEffect(() => {
    const pop = (e: PopStateEvent) => set((e.state as Kept)?.aibo ?? first)
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])
  const current = useLatest(route)
  return useMemo(() => {
    const depth = () => (history.state as Kept)?.depth ?? 0
    const to = (next: Route, deeper = true) => {
      const state = { aibo: next, depth: depth() + Number(deeper) }
      if (deeper) history.pushState(state, '')
      else history.replaceState(state, '')
      set(next)
    }
    return {
      route,
      go: (place: Place, ...pages: Page[]) => to({ place, pages }),
      push(page: Page) {
        const { place, pages } = current.current
        if (JSON.stringify(pages.at(-1)) !== JSON.stringify(page)) to({ place, pages: [...pages, page] })
      },
      back() {
        const { place, pages } = current.current
        if (depth()) history.back()
        else to(pages.length ? { place, pages: pages.slice(0, -1) } : first, false)
      },
      swap(page: Page) {
        const { place, pages } = current.current
        to({ place, pages: [...pages.slice(0, -1), page] }, false)
      }
    }
  }, [route, current])
}

/** Tells the PC that someone looks here, so that nothing is announced to a phone in hand. */
function useHere(pc: boolean) {
  useEffect(() => {
    if (!pc) return
    const tell = () => {
      void fetch('/api/phone/here', {
        ...post({ visible: !document.hidden }),
        headers: { 'content-type': 'application/json' },
        keepalive: true
      }).catch(() => {})
      if (document.hidden) return
      void navigator.clearAppBadge?.().catch(() => {})
      void navigator.serviceWorker?.ready
        .then((r) => r.getNotifications())
        .then((all) => all.forEach((n) => n.close()))
        .catch(() => {})
    }
    tell()
    const timer = setInterval(() => document.hidden || tell(), 25000)
    document.addEventListener('visibilitychange', tell)
    window.addEventListener('pagehide', tell)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tell)
      window.removeEventListener('pagehide', tell)
    }
  }, [pc])
}
/** Where a notification that was touched leads. */
function useLetters(open: (to: string) => void) {
  const latest = useLatest(open)
  useEffect(() => {
    if (!('caches' in window)) return
    async function look() {
      if (document.hidden) return
      const cache = await caches.open('aibo-to')
      const note = await cache.match('to')
      if (!note) return
      await cache.delete('to')
      latest.current(await note.text())
    }
    const read = () => void look().catch(() => {})
    read()
    document.addEventListener('visibilitychange', read)
    navigator.serviceWorker?.addEventListener('message', read)
    return () => {
      document.removeEventListener('visibilitychange', read)
      navigator.serviceWorker?.removeEventListener('message', read)
    }
  }, [latest])
}
/** Aibo tells how the work went that she gave away or did at its set time, once she has time. What
 * belongs to the open project comes first. Of any other, her words show for a moment and lead there. */
function useNews(
  { client, workspace, projects, projectId, selectProject }: ShellProps,
  sessions: Session[] | undefined,
  tasks: ScheduledTask[] | undefined,
  talk: Talk,
  go: Host['go'],
  notify: Host['notify'],
  /** Projects whose finished things the person has just asked about. */
  wanted: Set<string>
) {
  const entry = (project: string, area: string, what: string, session?: Session) => ({
    project,
    area,
    mark: [project, area, what].join(),
    session,
    made: false
  })
  // What she made beside the talk, in the project on screen. She tells one of them at a time.
  const made = talk.made.filter((one) => one.news)
  const own = made.length
    ? {
        ...entry(projectId!, 'main', made.map((one) => one.id + one.turn).join()),
        made: true
      }
    : undefined
  // Where it was wanted from another device, that one tells first.
  const soon = made.some((one) => one.mine) || wanted.has(projectId!)
  const listed = [
    ...(own ? [own] : []),
    ...(sessions ?? []).filter((s) => s.news).map((s) => entry(s.projectId, s.areaId, s.id + s.news, s)),
    ...(tasks ?? [])
      .filter((one) => one.news)
      .map((one) => entry(projectId!, 'main', one.id + one.last?.at))
  ]
  // What was asked for already, for as long as it is still listed.
  const asked = useRef(new Set<string>())
  const open = listed.filter((one) => !asked.current.has(one.mark))
  const next = open.find((one) => one.project === projectId && one.area === 'main') ?? open[0]
  const [fetching, fetch] = useState(false)
  const [again, retry] = useState(0)
  const shown = useLatest(projectId)
  useEffect(() => {
    const now = new Set(listed.map((one) => one.mark))
    for (const mark of asked.current) if (!now.has(mark)) asked.current.delete(mark)
  }, [sessions, tasks, own?.mark])
  useEffect(() => {
    const seen = () => document.hidden || retry((n) => n + 1)
    document.addEventListener('visibilitychange', seen)
    return () => document.removeEventListener('visibilitychange', seen)
  }, [])
  const patience = !next?.made ? 1500 : soon ? 300 : 20_000
  useEffect(() => {
    if (!next || !projectId || talk.turn || !talk.linked || fetching) return
    const { project, area, session } = next
    const timer = setTimeout(async () => {
      if (document.hidden) return
      // One answer tells everything the sessions of a conversation have to say, or what the set times
      // brought. Never both, so what it leaves out is asked for next.
      const here = open.filter((o) => o.project === project && o.area === area)
      const together = next.made
        ? [next]
        : here.filter((o) => !o.made && !o.session === !here[0]!.session)
      const marks = together.map((o) => o.mark)
      marks.forEach((mark) => asked.current.add(mark))
      wanted.delete(project)
      fetch(true)
      const path = projectPath(workspace.id, project)
      try {
        const { text } = await client.request<InstructionResult>(
          path + '/companion' + (area === 'main' ? '' : '?area=' + encodeURIComponent(area)),
          post({ action: 'news', id: crypto.randomUUID() })
        )
        // Its conversation shows the words, unless the person has been elsewhere meanwhile.
        if (project === projectId && project === shown.current && area === 'main') return
        const areas =
          area === 'main' ? [] : await client.request<ProjectArea[]>(path + '/areas').catch(() => [])
        const place = [
          projects.find((p) => p.id === project)?.name,
          areas.find((a) => a.id === area)?.name
        ]
        const open = () => {
          selectProject(project)
          // The phone shows the conversation of a project, and not those of its work areas.
          if (area === 'main' || !session) go('aibo')
          else go('work', { at: 'session', id: session.id, title: session.title })
        }
        notify(text, open, tr('See result'), place.filter(Boolean).join(' · '))
      } catch (error) {
        // Busy, or the line broke: worth another try. Any other answer stays the same.
        if (error instanceof RequestError && error.code !== 'conversation_busy') return
        setTimeout(() => {
          marks.forEach((mark) => asked.current.delete(mark))
          retry((n) => n + 1)
        }, 8000)
      } finally {
        fetch(false)
      }
    }, patience)
    return () => clearTimeout(timer)
  }, [client, workspace.id, projectId, next?.mark, patience, again, !talk.turn, talk.linked, fetching])
}
/** The keyboard of the phone covers the page instead of making it smaller. */
function useKeyboard() {
  useEffect(() => {
    const view = window.visualViewport
    if (!view) return
    const root = document.documentElement
    let full = view.height
    const fit = () => {
      full = Math.max(full, view.height, window.innerHeight)
      root.style.setProperty('--high', view.height + 'px')
      root.style.setProperty('--shift', view.offsetTop + 'px')
      root.toggleAttribute('data-typing', full - view.height > 120)
      if (window.scrollY) window.scrollTo(0, 0)
    }
    const turned = () => {
      full = view.height
      fit()
    }
    fit()
    view.addEventListener('resize', fit)
    view.addEventListener('scroll', fit)
    window.addEventListener('orientationchange', turned)
    return () => {
      view.removeEventListener('resize', fit)
      view.removeEventListener('scroll', fit)
      window.removeEventListener('orientationchange', turned)
    }
  }, [])
}

const titles: Record<Exclude<Place, 'aibo'>, string> = {
  today: tr('Today'),
  issues: tr('Issues'),
  work: tr('Work'),
  project: tr('Projects')
}
const names: Partial<Record<Page['at'], string>> = {
  talks: tr('Earlier talk'),
  menu: tr('Menu'),
  memory: tr('Memory'),
  settings: tr('Settings'),
  app: tr('Apps'),
  task: tr('Scheduled tasks'),
  tasks: tr('Scheduled tasks')
}
/** These need the whole screen. */
const whole = new Set<Page['at']>(['session', 'view', 'channels', 'all-issues', 'hand'])
type Toast = { text: string; action?: () => void; label?: string; from?: string; id: number }

export function App(props: ShellProps & { pc?: boolean }) {
  const { client, workspace, projects, projectId, character, network, selectProject } = props
  const pc = props.pc ?? false
  const root = workspacePath(workspace.id)
  const { route, go, push, back, swap } = useRoute()
  const { place, pages } = route
  const slot = projectId ?? ''
  const [toast, tell] = useState<Toast>()
  const notify = useCallback(
    (text: string, action?: () => void, label?: string, from?: string) =>
      tell({ text, action, label, from, id: Math.random() }),
    []
  )
  useEffect(() => {
    if (!toast) return
    const { action, from } = toast
    const timer = setTimeout(() => tell(undefined), from ? 12000 : action ? 7000 : 4000)
    return () => clearTimeout(timer)
  }, [toast])
  const run = useCallback(
    async (work: () => Promise<unknown>, done?: string) => {
      try {
        await work()
        if (done) notify(done)
        return true
      } catch (error) {
        notify(failure(error))
        return false
      }
    },
    [notify]
  )
  useKeyboard()
  useHere(pc)
  useEffect(
    () =>
      client.subscribe((e) => {
        // A shared server also names every routine change.
        if (e.type === 'auth:notice' && pc) notify(e.label)
      }),
    [client, pc, notify]
  )

  const show = useCallback(
    (link: AssistantLink) => {
      if ('projectId' in link && link.projectId !== projectId) selectProject(link.projectId)
      if (link.kind === 'issue') return go('issues', { at: 'issue', id: link.id })
      if (link.kind === 'document' || link.kind === 'report')
        return go('project', { at: 'paper', project: link.projectId, id: link.id })
      if (link.kind === 'board')
        return link.id
          ? go('project', { at: 'paper', project: link.projectId, id: link.id })
          : go('project')
      if (link.kind === 'channel') return push({ at: 'channels', id: link.id })
      if (link.kind === 'thread') return push({ at: 'channels', thread: link.id })
      if (link.kind === 'section') {
        if (link.section === 'issues') return go('issues')
        if (link.section === 'inbox') return go('today')
        if (link.section === 'apps') return go('today', { at: 'tasks' })
        if (link.section === 'channels') return push({ at: 'channels' })
        if (link.section === 'arcadia') return push({ at: 'memory' })
      }
      if (link.kind === 'settings') return push({ at: 'settings' })
      go('project')
    },
    [projectId, selectProject, go, push]
  )

  const sessions = useRead<Session[]>(client, pc ? root + '/sessions?shells=1' : undefined)
  const { today, count } = useToday(props, root, pc, sessions)
  const reading = useReadRequests(props)
  const speech = useRef<Pick<Host, 'say'>['say']>(() => {})
  const voice = useVoice(props, root, slot, (text) => speech.current(text), notify)
  // Whoever reads or types something finds what they were waiting for beside her words.
  const free = () =>
    place === 'aibo' && !pages.length && !document.documentElement.hasAttribute('data-typing')
  const talk = useTalk(props, slot, {
    quiet: voice.performance.say,
    show: (link, awaited) => (!awaited || free()) && show(link),
    reading: (turn, frame) => reading.receive(slot, turn, frame),
    answered: reading.settle,
    released: reading.finish,
    changed: (at) => (at === 'sessions' ? sessions : today.asks).reload(),
    undo: ({ id, text }) =>
      notify(
        text,
        wayBack(() => client.request(root + '/assistant/undo/' + id, post({})), notify, failure)
      ),
    notify
  })
  // She changes the language of her voice herself when asked to.
  useEffect(() => {
    if (!talk.turn) void voice.look()
  }, [!talk.turn, voice.look])
  // What stands in front of her on the stage is not counted as waiting elsewhere as well.
  const front = new Set([talk.asks[0]?.id, ...reading.requests.map((r) => r.frame.id)])
  const waiting = count - (today.asks.data?.filter((a) => front.has(a.id)).length ?? 0)
  const [wanted] = useState(() => new Set<string>())
  useNews(props, sessions.data, today.tasks.data, talk, go, notify, wanted)

  const [subject, about] = useState<Subject>()
  const input = useRef<HTMLTextAreaElement>(null)
  const [draft, begin] = useState<{ text: string }>()
  // Words for another project wait until that one is open.
  const [later, sayLater] = useState<{ text: string; on?: Subject; project: string }>()
  const say = useCallback(
    (text: string, on?: Subject, project?: string) => {
      voice.performance.clear()
      if (!project || project === projectId) return talk.say(text, on ?? subject)
      selectProject(project)
      sayLater({ text, on, project })
    },
    [voice.performance.clear, talk.say, subject, projectId, selectProject]
  )
  speech.current = say
  useEffect(() => {
    if (!later || later.project !== projectId) return
    sayLater(undefined)
    talk.say(later.text, later.on)
  }, [later, projectId, talk.say])

  useLetters((to) => {
    const [kind, id = ''] = to.split('/')
    if (kind === 'work') return go('work', { at: 'session', id })
    // Called in a channel, Aibo asks and answers there.
    if (kind === 'thread') return push({ at: 'channels', thread: id })
    if (kind !== 'aibo') return
    if (projects.some((p) => p.id === id) && id !== projectId) selectProject(id)
    go('aibo')
  })
  // A request on the home screen of the phone may reach a PC that knows it as somebody else by now.
  useEffect(() => {
    if (network !== 'offline') return
    const timer = setInterval(() => void request('/health').catch(() => {}), 15000)
    return () => clearInterval(timer)
  }, [network])

  const host: Host = {
    ...props,
    pc,
    root,
    route,
    go,
    push,
    back,
    swap,
    show,
    about,
    say,
    write: (text) => {
      if (text) begin({ text })
      input.current?.focus()
    },
    notify,
    run,
    sessions
  }
  const page = pages.at(-1)
  const over = page && whole.has(page.at) ? page : undefined
  // What lies under a page that covers everything stays as it was.
  const under = pages.findLast((p) => !whole.has(p.at))
  const open = place !== 'aibo' || !!under
  const [tall, grow] = useState(false)
  const key = JSON.stringify([place, under])
  useEffect(() => grow(['paper', 'making', 'talks'].includes(under?.at ?? '')), [key])
  // On her stage a result stays at hand. Over a list it is there until one moves on.
  const [old, settle] = useState<string>()
  useEffect(() => settle(talk.answer?.id), [key])
  const title = under
    ? (names[under.at] ?? titles[place as 'today'] ?? '')
    : (titles[place as 'today'] ?? '')
  const content = under ? (
    under.at === 'issue' ? (
      <Issue key={under.id} id={under.id} />
    ) : under.at === 'app' ? (
      <ToolPage key={under.id} id={under.id} />
    ) : under.at === 'task' ? (
      <TaskPage key={under.id} id={under.id} tasks={today.tasks} />
    ) : under.at === 'tasks' ? (
      <Tasks tasks={today.tasks} />
    ) : under.at === 'paper' ? (
      <Paper key={under.id} project={under.project} id={under.id} />
    ) : under.at === 'making' ? (
      <MakingPage key={under.id} talk={talk} project={under.project} id={under.id} />
    ) : under.at === 'talks' ? (
      <Talks />
    ) : under.at === 'memory' ? (
      <Memory />
    ) : under.at === 'settings' ? (
      <Settings voice={voice} />
    ) : (
      <Menu />
    )
  ) : place === 'today' ? (
    <Today today={today} reply={talk.reply} tell={(project) => wanted.add(project)} />
  ) : place === 'issues' ? (
    <Issues />
  ) : place === 'work' ? (
    <Work />
  ) : (
    <Board />
  )
  const sheet = useLeaving(open ? { title, content, key } : undefined, 340)
  const [face, picture] = useState<string>()
  // Whatever stands above the dock keeps clear of it, also while it grows with the words in it.
  const frame = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLElement>(null)
  const said = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => {
      const style = frame.current?.style
      // From the lower edge of the screen up to where the dock ends.
      style?.setProperty('--dock', frame.current!.offsetHeight - dock.current!.offsetTop + 'px')
      // A page scrolls on by as much as her words cover, so that nothing stays under them.
      style?.setProperty('--said', (said.current?.offsetHeight ?? 0) + 'px')
    })
    observer.observe(dock.current!)
    observer.observe(said.current!)
    return () => observer.disconnect()
  }, [])
  const blocked = sessions.data?.some((s) => s.state === 'blocked')
  const busy = sessions.data?.some((s) => s.alive && s.state === 'working')
  const project = projects.find((p) => p.id === projectId)
  const tab = (to: Place) => () =>
    pages.length ? go(to) : place === to && to !== 'aibo' ? go('aibo') : place !== to && go(to)

  return (
    <HostProvider value={host}>
      <AlongProvider
        client={client}
        root={root}
        guest={workspace.role === 'guest'}
        sheet={frame}
        notify={notify}
        failure={failure}
        Words={Text}
      >
        <div className="app" ref={frame} data-open={open ? (tall ? 'tall' : 'half') : undefined}>
          <Part>
            <Figure
              view={over || (open && tall) ? 'away' : open ? 'face' : 'whole'}
              voice={voice}
              turn={talk.turn}
              onFace={picture}
            />
          </Part>
          {/* A touch on her leads back to her. */}
          {open && (
            <button className="her" aria-label={tr('Back to the stage')} onClick={() => go('aibo')} />
          )}
          <header className="hud">
            <button
              className="glass"
              aria-label={tr('{note}, open menu', { note: project?.name ?? workspace.name })}
              onClick={() => push({ at: 'menu' })}
            >
              <span>{project?.name ?? workspace.name}</span>
              <ChevronDown />
            </button>
            {network !== 'online' ? (
              <span className="glass off" role="status">
                {tr('Connecting…')}
              </span>
            ) : (
              // Once a sheet is up, the number is on its tab.
              !!waiting &&
              !open && (
                <button className="glass due" onClick={() => go('today')}>
                  {rich('Needs you {waiting}', { waiting: <b>{waiting}</b> })}
                </button>
              )
            )}
            {today.next && !open && (
              <button className="next" onClick={() => go('today')}>
                {today.next}
              </button>
            )}
          </header>
          <Words
            area={said}
            talk={talk}
            voice={voice}
            requests={reading.requests}
            quiet={place === 'today' && !under}
            results={!open || talk.answer?.id !== old}
          />
          {sheet && (
            <div className="shelf" data-leaving={!open || undefined}>
              <Sheet
                title={sheet.title}
                scrollKey={sheet.key}
                tall={tall}
                onTall={grow}
                close={() => go('aibo')}
                back={under ? back : undefined}
                action={!under && place === 'issues' ? <NewIssue /> : undefined}
              >
                <Part key={sheet.key}>{sheet.content}</Part>
              </Sheet>
            </div>
          )}
          <footer className="dock" ref={dock}>
            <Capsule voice={voice} subject={subject} input={input} draft={draft} />
            <nav aria-label={tr('Main menu')}>
              <Tab
                label={tr('Today')}
                icon={<CalendarCheck2 />}
                on={place === 'today'}
                open={tab('today')}
                mark={count && open ? String(count) : undefined}
                hint={
                  count ? tr('Today, {count} {count/thing needs/things need} you', { count }) : undefined
                }
              />
              <Tab
                label={tr('Issues')}
                icon={<CircleDot />}
                on={place === 'issues'}
                open={tab('issues')}
              />
              <Tab
                label={tr('Aibo')}
                icon={
                  face ? <img src={face} alt="" /> : <span className="noface" children={<Mark calm />} />
                }
                on={place === 'aibo'}
                open={tab('aibo')}
              />
              <Tab
                label={tr('Work')}
                icon={<SquareTerminal />}
                on={place === 'work'}
                open={tab('work')}
                state={blocked ? 'blocked' : busy ? 'working' : undefined}
                hint={blocked ? tr('Work, needs you') : busy ? tr('Work, in progress') : undefined}
              />
              <Tab
                label={tr('Projects')}
                icon={<LayoutDashboard />}
                on={place === 'project'}
                open={tab('project')}
              />
            </nav>
          </footer>
          {over && (
            <div className="whole" key={JSON.stringify(over)}>
              <Part leave={back}>
                <Suspense
                  fallback={
                    <>
                      <button className="icon" aria-label={tr('Back')} onClick={back}>
                        <ChevronLeft />
                      </button>
                      <div className="waiting" role="status" aria-label={tr('Opening')} />
                    </>
                  }
                >
                  {over.at === 'session' ? (
                    <Terminal page={over} />
                  ) : over.at === 'view' ? (
                    <View project={over.project} id={over.id} />
                  ) : over.at === 'hand' ? (
                    <HandPage talk={talk} start={!!over.mine} />
                  ) : over.at === 'channels' ? (
                    <Channels page={over} />
                  ) : (
                    <AllIssues />
                  )}
                </Suspense>
              </Part>
            </div>
          )}
          {toast && (
            <div className="toast" role="status" key={toast.id}>
              <span>
                {toast.from && <small>{toast.from}</small>}
                {toast.text}
              </span>
              {toast.action && (
                <button
                  onClick={() => {
                    tell(undefined)
                    toast.action!()
                  }}
                >
                  {toast.label ?? tr('Undo§what Aibo did')}
                </button>
              )}
            </div>
          )}
        </div>
      </AlongProvider>
    </HostProvider>
  )
}

function Tab({
  label,
  icon,
  on,
  open,
  mark,
  state,
  hint
}: {
  label: string
  icon: ReactNode
  on: boolean
  open: () => void
  mark?: string
  state?: string
  hint?: string
}) {
  return (
    <button
      aria-label={hint ?? label}
      aria-current={on ? 'page' : undefined}
      data-state={state}
      onClick={open}
    >
      <i>
        {icon}
        {mark && <b>{mark}</b>}
      </i>
      <span>{label}</span>
    </button>
  )
}
