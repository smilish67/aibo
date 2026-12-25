import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  AlongProvider,
  Mark,
  Part,
  WorkspaceGate,
  workspacePath,
  projectPath,
  post,
  readThere,
  useLanguageOpen,
  wayBack,
  type MorningQuestion,
  type ShellProps
} from '@aibo/client'
import { guideTo, useAttention, visibleDestination, whenVisible, type ReportTarget } from './guidance'
import { isFront } from './hand'
import { hands } from './hands'
import type { AssistantLink, BoardCard, FolderSelection, WorkViewProps } from '@aibo/protocol'
import {
  Brain,
  Check,
  ChevronDown,
  CircleDashed,
  CircleUserRound,
  Code,
  LogOut,
  MessagesSquare,
  PanelLeft,
  Plus,
  Search,
  Settings2,
  Smartphone,
  Sun,
  UserPlus,
  VenetianMask,
  X
} from 'lucide-react'
import { tr } from '@aibo/words'
import {
  Context,
  Dialog,
  Entry,
  failure,
  hue,
  labels,
  localReview,
  useEvents,
  standsAt,
  useHost,
  type Host,
  type Lead,
  type Section,
  type Route,
  type Spotlight
} from './shared'
import { useReportMarkdown } from '@aibo/work-ui'
import {} from './orca'
import { useConversation, createDraftStore } from './assistant'
import { Assistant } from './stage'
import { channelFragment, consumeLink, replaceLink, type DocumentTarget } from './links'
import { Desk, type Reopened } from './desk'
import { useWayBack } from './way-back'
import { ProjectMark, SessionList, SessionStore, type Session } from './sessions'
import { getProjectHome } from './documents/preferences'
import { Global, useWaiting } from './global'
import { Finder } from './finder'
import { sit, useSeat } from './seat'
import './style.css'
import './machine.css'
import { Machine } from './machine'
import { FolderPicker, HostSelect, usePC } from './pc'
import { LanguageNotice, LanguageSettings } from './languages'
import { Notices, PhoneStore } from './phones'
import {
  Areas,
  scopeKey,
  useAreas as useProjectAreasDisplay,
  useProjectAreas,
  Workspaces
} from './areas'

/** `from` is where something was said, when that is not on screen. */
type Notice = { text: string; action: () => void; label: string; from?: string }

function useNotice() {
  const [notice, set] = useState<Notice>()
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => set(undefined), 10000)
    return () => clearTimeout(timer)
  }, [notice])
  const close = () => set(undefined)
  const content = notice && (
    <div className="d-toast" role="status">
      <span>
        {notice.from && <small>{notice.from}</small>}
        {notice.text}
      </span>
      <button
        onClick={() => {
          close()
          notice.action()
        }}
      >
        {notice.label}
      </button>
      <button aria-label={tr('Close the notice of {label}', { label: notice.label })} onClick={close}>
        <X size={15} />
      </button>
    </div>
  )
  return [content, set] as const
}

function Shell(props: ShellProps) {
  const { workspace, projectId: p, selectProject, projects, client } = props
  const root = workspacePath(workspace.id)
  const [route, navigate] = useState<Route>()
  // Every view says it for itself, and the one that is kept for the way back has said it already.
  const [subjects, setSubjects] = useState<Record<number, string | undefined>>({})
  const subjectProject = route && (route.key in subjects ? subjects[route.key] : route.subject)
  const setSubjectProject = useCallback(
    (view: number, id?: string) =>
      setSubjects((all) => (all[view] === id ? all : { ...all, [view]: id })),
    []
  )
  const way = useWayBack<{ route?: Route; project: string | null; area: string }>((where) => {
    waitForProject(undefined)
    openReport(undefined)
    direct(undefined)
    replaceLink()
    if (where.project) {
      selectProject(where.project)
      areas.choose(where.project, where.area)
    }
    navigate(where.route)
  })
  // Global views can show another project's issue or room. The assistant follows
  // that item, while Escape still returns to the originating desk and its draft.
  const speakingIn =
    route?.section === 'issues' || route?.section === 'channels' ? (subjectProject ?? p) : p
  const areas = useProjectAreas(props, speakingIn)
  const scoped = (project: string) => scopeKey(project, areas.selected(project))
  const currentSlot = p ? scoped(p) : ''
  const conversationArea = speakingIn ? areas.selected(speakingIn) : 'main'
  const conversationSlot = speakingIn ? scopeKey(speakingIn, conversationArea) : ''
  const [homeVisits, bumpVisit] = useState<Record<string, number>>({})
  const [target, direct] = useState<Spotlight>()
  const [waiting, waitForProject] = useState<Spotlight>()
  const [documentTarget, openDocument] = useState<DocumentTarget>()
  const [reportTarget, openReport] = useState<ReportTarget & { areaId: string; requestId?: string }>()
  const [settings, openSettings] = useState<Extract<AssistantLink, { kind: 'settings' }>>()
  const attention = useAttention((id) => {
    // The receipt can precede the board read. Interrupt pending previews as
    // well as tab lookups, leaving the saved link in its conversation.
    openReport((target) => (target?.requestId === id ? undefined : target))
    direct((target) =>
      target?.type === 'aibo:spotlight' && target.requestId === id ? undefined : target
    )
  })
  useEffect(() => {
    if (route?.section !== 'channels' && route?.section !== 'issues') return
    const selector = route.channelId
      ? '[data-aibo-room="' + CSS.escape(route.channelId) + '"]'
      : route.section === 'issues' && route.id
        ? '.pl-detail[data-aibo-issue="' + CSS.escape(route.id) + '"]'
        : undefined
    if (!selector) return
    return whenVisible(() => document.querySelector<HTMLElement>(selector), guideTo)
  }, [route])
  const channels = useRef<Record<number, string | undefined>>({})
  const setActiveChannel = useCallback((view: number, id?: string) => {
    channels.current[view] = id
  }, [])
  const [undoNotice, offerUndo] = useNotice()
  const [replyNotice, show] = useNotice()
  const [languageOpen, closeLanguage] = useLanguageOpen()
  const [background, queue] = useState<string>()
  const [draftStore] = useState(() => createDraftStore(props.user.id + ':' + workspace.id))
  const { write } = draftStore
  const forgetRefs = useCallback(
    (project: string, area: string, removed: ReadonlySet<string>) => {
      const key = scopeKey(project, area)
      write((all) => {
        const draft = all[key]
        if (!draft) return all
        const refs = draft.refs.filter((r) => !removed.has(r.id))
        if (refs.length === draft.refs.length && !draft.sending?.refs.some((r) => removed.has(r.id)))
          return all
        return { ...all, [key]: { text: draft.text, refs } }
      })
    },
    [write]
  )
  const [sights, update] = useState<Record<string, string>>({})
  const key = useRef(0)
  const writable = workspace.role !== 'guest'
  const notify: Host['notify'] = (text, act, label = tr('Undo')) => {
    if (act) offerUndo({ text, action: act, label })
    else queue(text)
  }
  useEffect(() => {
    if (!background) return
    const t = setTimeout(() => queue(undefined), 4200)
    return () => clearTimeout(t)
  }, [background])
  const run: Host['run'] = (f, s) => {
    void f().then(
      () => {
        if (s) notify(s)
      },
      (e) => notify(failure(e))
    )
  }
  const [finding, find] = useState(false)
  const go = (
    section: Section,
    id?: string,
    channelId?: string,
    {
      returnTo = route?.returnTo ?? p ?? undefined,
      workspaceWide
    }: Pick<Route, 'returnTo' | 'workspaceWide'> = {}
  ) => {
    // Looking for something is no place of its own: what one was at stays where it is.
    if (section === 'search') return find(true)
    section = standsAt(section)
    waitForProject(undefined)
    openReport(undefined)
    if (id && (section === 'issues' || section === 'channels'))
      replaceLink(workspace.id, { kind: section === 'issues' ? 'issue' : 'thread', id })
    else if (section === 'channels' && channelId)
      replaceLink(workspace.id, { kind: 'channel', id: channelId, workspaceWide })
    else replaceLink()
    const subject = id || channelId ? subjectProject : undefined
    navigate({ section, id, channelId, workspaceWide, key: ++key.current, returnTo, subject })
    direct(undefined)
  }
  function openFragment() {
    if (!localReview && !location.search && location.hash === '#google-inbox') {
      history.replaceState(history.state, '', location.pathname)
      go('apps', 'google')
      return true
    }
    const link = channelFragment(new URL(location.href))
    if (!link) return false
    if (link.kind === 'invalid') {
      replaceLink()
      notify(tr("This link can't be opened. Check the workspace and your access."))
    } else if (link.workspace !== workspace.id) {
      // A same-document hash can refer to a workspace just joined in
      // another window. Let WorkspaceGate fetch the latest memberships.
      replaceLink(link.workspace, link)
      location.reload()
    } else go('channels', undefined, link.id)
    return true
  }
  useEffect(() => {
    window.addEventListener('hashchange', openFragment)
    return () => window.removeEventListener('hashchange', openFragment)
  })
  useEffect(() => {
    if (openFragment()) return
    const link = consumeLink(workspace.id)
    if (!link) return
    if (link.kind === 'issue' || link.kind === 'thread') {
      go(link.kind === 'issue' ? 'issues' : 'channels', link.id)
    } else if (link.kind === 'channel') {
      go('channels', undefined, link.id, { workspaceWide: link.workspaceWide })
    } else if (link.kind === 'document' && projects.some((project) => project.id === link.projectId)) {
      selectProject(link.projectId)
      openDocument(link)
    } else {
      notify(tr("This link can't be opened. Check the workspace and your access."))
    }
  }, [workspace.id])
  const back = (project?: string) => {
    waitForProject(undefined)
    openReport(undefined)
    replaceLink()
    const destination = project ?? route?.returnTo
    if (destination && projects.some((item) => item.id === destination)) selectProject(destination)
    navigate(undefined)
    direct(undefined)
  }
  function spot(event: Spotlight & { session?: true }, requested = false) {
    if (!projects.some((x) => x.id === event.projectId)) {
      waitForProject(event)
      void props.refresh()
      return
    }
    // The sessions know where each of them belongs.
    if (event.session) {
      window.dispatchEvent(new CustomEvent('aibo:session', { detail: event.tabId }))
      return
    }
    const later = (text: string, label: string) => show({ text, label, action: () => spot(event, true) })
    // Aibo answered a mention. Whoever is not in that channel, or is at something, decides when to
    // look.
    if (
      !requested &&
      event.type === 'aibo:spotlight' &&
      !event.areaId &&
      event.tabId === 'channels' &&
      event.blockId &&
      (route?.section !== 'channels' ||
        !event.channelId ||
        channels.current[route.key] !== event.channelId ||
        !hands.off())
    )
      return later(tr('A reply arrived in the channel.'), tr('See reply'))
    if (event.type === 'anchor:takeover') {
      const slot = scopeKey(event.projectId, event.areaId ?? 'main')
      if (!requested && !hands.off() && !isFront(slot, event.tabId))
        return later(tr('A web page needs you.'), tr('Go to this tab'))
      const request = attention.leading()
      if (request) keep(request)
    }
    if (event.areaId) areas.choose(event.projectId, event.areaId)
    if (event.type === 'aibo:spotlight' && (event.tabId === 'issues' || event.tabId === 'channels')) {
      // Reopening the detail remounts Plane's editors and loses their selection.
      // An acknowledgement for the visible item only needs to point at it.
      if (
        event.projectId === speakingIn &&
        route?.section === 'issues' &&
        event.tabId === 'issues' &&
        event.blockId
      ) {
        const detail = document.querySelector<HTMLElement>(
          '.d-global .pl-detail[data-aibo-issue="' + CSS.escape(event.blockId) + '"]'
        )
        if (detail?.getClientRects().length) {
          guideTo(detail)
          return
        }
      }
      const channelId = event.tabId === 'channels' && !event.blockId ? event.channelId : undefined
      if (requested && event.areaId) {
        selectProject(event.projectId)
        go(event.tabId, event.blockId, channelId, { returnTo: event.projectId })
      } else go(event.tabId, event.blockId, channelId)
      return
    }
    back(event.projectId)
    direct(event)
  }
  useEffect(() => {
    if (!waiting) return
    if (projects.some((item) => item.id === waiting.projectId)) {
      spot(waiting)
      return
    }
    const timeout = setTimeout(() => {
      waitForProject(undefined)
      notify(tr("Couldn't find this project. Check your access and the connection."))
    }, 4000)
    return () => clearTimeout(timeout)
  }, [waiting, projects])
  function focus(projectId: string, blockId?: string, areaId?: string, requestId?: string) {
    if (areaId && !areas.list(projectId).some((area) => area.id === areaId)) areas.reload()
    spot(
      {
        type: 'aibo:spotlight',
        requestId,
        projectId,
        areaId,
        blockId,
        tabId: 'board',
        durationMs: 2500
      },
      true
    )
  }
  const open: NonNullable<WorkViewProps['onOpen']> = (kind, id, project) => {
    if (kind === 'board') {
      if (project || p) focus(project || p!, id)
    } else go(kind === 'thread' ? 'channels' : 'issues', id)
  }
  function visit(link: Lead, requestId?: string, areaId?: string) {
    if (link.kind === 'tab') return spot(link, true)
    // What belongs to a project opens in one of its work areas, which may not be the one in front.
    const changeArea = areaId && 'projectId' in link && areaId !== areas.selected(link.projectId)
    const visible = !changeArea && visibleDestination(link)
    if (visible) {
      if (link.kind === 'report' && link.heading)
        visible.dispatchEvent(
          new CustomEvent('aibo:report-heading', { detail: { heading: link.heading } })
        )
      if (!requestId) guideTo(visible)
      return
    }
    switch (link.kind) {
      case 'channel':
        go('channels', undefined, link.id)
        break
      case 'thread':
        go('channels', link.id)
        break
      case 'issue':
        go('issues', link.id)
        break
      case 'section':
        go(link.section)
        break
      case 'settings':
        openSettings({ ...link })
        break
      case 'board':
        focus(link.projectId, link.id, undefined, requestId)
        break
      case 'report':
        if (changeArea) areas.choose(link.projectId, areaId)
        back(link.projectId)
        openReport({ ...link, requestId, areaId: areaId ?? areas.selected(link.projectId) })
        break
      case 'document':
        back(link.projectId)
        openDocument({ ...link, mode: link.mode ?? 'page' })
        break
      case 'project': {
        if (!projects.some((item) => item.id === link.projectId)) {
          run(async () => {
            await props.refresh()
            if (requestId && !attention.follows(requestId)) return
            selectProject(link.projectId)
            navigate(undefined)
          })
        } else back(link.projectId)
        break
      }
      case 'area':
        areas.choose(link.projectId, link.areaId)
        areas.reload()
        back(link.projectId)
        break
    }
  }
  /** Right before Aibo moves the screen. */
  const keep = (request: string) =>
    way.keep(request, {
      route,
      project: p,
      area: p ? areas.selected(p) : 'main'
    })
  /** An answer is here. Where its conversation is not on the screen any more, the person hears of
   * it and decides when to go there. One that was cut in on before its first word says nothing. */
  function arrived(id: string, project: string, area: string, text: string, links?: Lead[]) {
    const turn = attention.answered(id)
    const here = project === speakingIn && area === areas.selected(project)
    if (!turn || !project || here || !/[\p{L}\p{N}]/u.test(text)) return
    const shown = turn.shown ?? links?.[0]
    const place = [
      project !== speakingIn && projects.find((row) => row.id === project)?.name,
      (project === speakingIn || area !== 'main') &&
        areas.list(project).find((row) => row.id === area)?.name
    ]
    show({
      from: place.filter(Boolean).join(' · '),
      text,
      label: shown ? tr('See result') : tr('Open work area'),
      action: () => {
        way.drop()
        areas.choose(project, area)
        back(project)
        readThere(client, scopeKey(project, area), text)
        if (!shown) return
        if ('tabId' in shown) navigation.current.spot(shown, true)
        else navigation.current.visit(shown, undefined, area)
      }
    })
  }
  // The conversation points back at pages and files Aibo worked with. They open
  // in the project of that conversation, whatever is on screen.
  const [reopened, reopen] = useState<Reopened & { slot: string }>()
  function openSession(session: Session, what: Reopened) {
    areas.choose(session.projectId, session.areaId)
    back(session.projectId)
    reopen({ ...what, slot: scopeKey(session.projectId, session.areaId) })
  }
  const sessionOpener = useRef(openSession)
  sessionOpener.current = openSession
  const toSession = useCallback((session: Session) => sessionOpener.current(session, { session }), [])
  const takeOutSession = useCallback(
    (session: Session) =>
      sessionOpener.current(session, { out: { window: 'session', refId: session.id } }),
    []
  )
  type Elsewhere = Reopened & { areaId?: string }
  const toWork = useRef((_: Elsewhere) => {})
  toWork.current = ({ areaId, ...detail }) => {
    if (route) back(p ?? undefined)
    if (areaId && p) areas.choose(p, areaId)
    reopen({ ...detail, slot: areaId && p ? scopeKey(p, areaId) : currentSlot })
  }
  useEffect(() => {
    const show = (e: Event) => toWork.current((e as CustomEvent<Elsewhere>).detail)
    window.addEventListener('aibo:open', show)
    return () => window.removeEventListener('aibo:open', show)
  }, [])
  useEffect(() => {
    const go = (e: Event) => navigation.current.visit((e as CustomEvent<Lead>).detail)
    window.addEventListener('aibo:visit', go)
    return () => window.removeEventListener('aibo:visit', go)
  }, [])
  // Stream callbacks outlive the render that submitted the question. Read the
  // current project and return route especially after an earlier tool moved us.
  const navigation = useRef({ visit, spot, arrived, keep, drop: way.drop })
  navigation.current = { visit, spot, arrived, keep, drop: way.drop }
  const chat = useConversation(
    props,
    notify,
    areas.selected,
    (id, leads = true, handsOff) => {
      if (leads) navigation.current.drop()
      attention.begin(id, leads, handsOff)
    },
    (...answer) => navigation.current.arrived(...answer),
    (id, event, projectId, areaId) => {
      if (event.type === 'release') attention.release(id)
      else if (event.type === 'undo')
        notify(
          event.text,
          wayBack(() => client.request(root + '/assistant/undo/' + event.id, post({})), notify, failure)
        )
      else if (event.type === 'show') {
        const area =
          event.link.kind === 'report' && event.link.projectId === projectId ? areaId : undefined
        const show = () => {
          const { link } = event
          // Settings are a dialog, which closes back to where it was opened.
          if (link.kind !== 'settings' && !visibleDestination(link)) navigation.current.keep(id)
          navigation.current.visit(link, id, area)
        }
        attention.progress(id, event.link, show, event)
      } else if (event.type === 'tab' && 'quiet' in event)
        window.dispatchEvent(
          new CustomEvent('aibo:quiet-tab', {
            detail: {
              projectId,
              areaId,
              id: event.tabId,
              ...('url' in event ? { url: event.url, title: event.title } : {})
            }
          })
        )
      else if (event.type === 'tab') {
        const tab = {
          ...(event.title ? { kind: 'tab', label: event.title } : {}),
          type: 'aibo:spotlight',
          requestId: id,
          projectId,
          areaId,
          tabId: event.tabId,
          ...(event.startShell ? { startShell: true as const } : {}),
          ...(event.session ? { session: true as const } : {}),
          durationMs: 2500
        } as const
        const show = () => {
          navigation.current.keep(id)
          navigation.current.spot(tab, true)
        }
        attention.progress(id, tab, show, event)
      }
    },
    attention.withMissed
  )
  const hearing = useRef(chat.hear)
  hearing.current = chat.hear
  const hear = useCallback((project: string, area: string) => hearing.current(project, area), [])
  const host: Host = {
    ...props,
    setActiveChannel,
    setSubjectProject,
    root,
    notify,
    writable,
    run,
    go,
    open,
    focus,
    ask: chat.ask,
    makings: chat.makings,
    forgetRefs,
    suggest: (text) => {
      const key = conversationSlot
      write((all) => {
        const typed = all[key]?.text.trimEnd()
        const next = typed ? typed + ' ' + text : text
        return { ...all, [key]: { ...all[key], text: next, refs: all[key]?.refs ?? [] } }
      })
      document.querySelector<HTMLElement>('.st-bar textarea')?.focus()
    },
    chooseRefs: (id, refs) => {
      const key = scoped(id)
      write((all) => ({ ...all, [key]: { text: all[key]?.text ?? '', refs } }))
    },
    insert: (id, cardType, payload, at) =>
      client.request<BoardCard>(
        projectPath(workspace.id, id) + '/board',
        post({ cardType, payload, ...at })
      )
  }
  const current = projects.find((v) => v.id === p)
  const sight = route ? labels[route.section] : p ? sights[currentSlot] || tr('Board') : tr('Workspace')
  return (
    <Context.Provider value={host}>
      <AlongProvider
        client={client}
        root={root}
        guest={workspace.role === 'guest'}
        notify={notify}
        failure={failure}
        Words={Words}
      >
        <Areas.Provider value={areas}>
          <SessionStore
            open={toSession}
            takeOut={takeOutSession}
            place={
              chat.pending[conversationSlot]
                ? undefined
                : { project: speakingIn ?? '', area: conversationArea }
            }
            hear={hear}
          >
            <PhoneStore>
              <Machine>
                <Layout
                  route={route}
                  kept={way.kept?.route}
                  going={!!target}
                  finding={finding}
                  find={find}
                  back={back}
                  visitProject={(id) => {
                    back(id)
                    if (!getProjectHome(props.user.id, id)) return
                    const slot = scoped(id)
                    bumpVisit((all) => ({ ...all, [slot]: (all[slot] ?? 0) + 1 }))
                  }}
                  spot={spot}
                  assistant={
                    <Context.Provider
                      value={speakingIn === p ? host : { ...host, projectId: speakingIn }}
                    >
                      <Part>
                        <Assistant
                          section={route?.section}
                          sight={sight}
                          back={way.button}
                          draftStore={draftStore}
                          visit={(link) => {
                            way.drop()
                            visit(link)
                          }}
                          settings={settings}
                          first={chat.first}
                          lines={chat.lines[conversationSlot] ?? []}
                          pending={!!chat.pending[conversationSlot]}
                          answer={chat.answer}
                        />
                      </Part>
                    </Context.Provider>
                  }
                >
                  {areas.visited.map(({ p: id, area }) => {
                    const project = projects.find((v) => v.id === id)
                    if (!project) return null
                    const key = scopeKey(id, area)
                    const selected = currentSlot === key
                    return (
                      <Desk
                        key={key}
                        project={project}
                        areaId={area}
                        active={!route && selected}
                        homeVisits={homeVisits[key] ?? 0}
                        reopened={reopened?.slot === key ? reopened : undefined}
                        target={
                          selected &&
                          target?.projectId === id &&
                          (!target.areaId || target.areaId === area)
                            ? target
                            : undefined
                        }
                        reportTarget={
                          selected && reportTarget?.projectId === id && reportTarget.areaId === area
                            ? reportTarget
                            : undefined
                        }
                        documentTarget={
                          selected && documentTarget?.projectId === id ? documentTarget : undefined
                        }
                        setSight={(value) =>
                          update((prev) => (prev[key] === value ? prev : { ...prev, [key]: value }))
                        }
                      />
                    )
                  })}
                  {!route && !current && <Welcome />}
                  <Notices>
                    {background && (
                      <div className="d-toast" role="status" key="background">
                        {background}
                        <button aria-label={tr('Close notice')} onClick={() => queue(undefined)}>
                          <X size={15} />
                        </button>
                      </div>
                    )}
                    {languageOpen && <LanguageNotice close={closeLanguage} key="language" />}
                    {replyNotice}
                    {undoNotice}
                  </Notices>
                </Layout>
              </Machine>
            </PhoneStore>
          </SessionStore>
        </Areas.Provider>
      </AlongProvider>
    </Context.Provider>
  )
}

const Words = ({ source }: { source: string }) => useReportMarkdown(source).content

const sections = {
  apps: Sun,
  issues: CircleDashed,
  channels: MessagesSquare,
  arcadia: Brain,
  studio: VenetianMask
}
function newWindow() {
  window.open(location.origin + '/', '_blank', 'noopener,noreferrer')
}
function Layout({
  route,
  kept,
  going,
  finding,
  find,
  back,
  visitProject,
  spot,
  children,
  assistant
}: {
  route?: Route
  /** A global view that stays built while there is a way back to it. */
  kept?: Route
  /** Something on the desk is about to be shown, and gets the focus. */
  going: boolean
  finding: boolean
  find: (on: boolean) => void
  back: (p?: string) => void
  visitProject: (id: string) => void
  spot: (s: Spotlight) => void
  children: React.ReactNode
  assistant: React.ReactNode
}) {
  const h = useHost()
  const { workspace, workspaces, projects, projectId: p, network, user, writable, go, run, notify } = h
  const pc = usePC()
  const showWorkspaces = !localReview || workspaces.length > 1
  const canInvite = !localReview && workspace.role === 'owner'
  const areas = useProjectAreasDisplay()
  const [modal, setModal] = useState<'project' | 'invite' | 'account'>()
  const [collapsed, toggle] = useState(false),
    [expanded, expand] = useState(true)
  const [width, resize] = useState(innerWidth)
  const seat = useSeat()
  const mini = collapsed || width < 1100
  const right = Math.min(seat.width, Math.round(width * 0.34))
  const waiting = useWaiting()
  const current = projects.find((v) => v.id === p)
  const stage = useRef<HTMLElement>(null)
  const previous = useRef<HTMLElement | null>(null)
  const told = useRef('')
  // A night is over. Only a question is worth a word, and each one once.
  const tellQuestion = () =>
    h.client.request<MorningQuestion>(h.root + '/arcadia/vault/question').then(
      ({ date, text, body }) => {
        if (!text || told.current === date + text + body) return
        told.current = date + text + body
        notify(tr('A question from overnight is waiting in Arcadia.'))
      },
      () => {}
    )
  useEvents((e) => {
    switch (e.type) {
      case 'anchor:takeover':
      case 'aibo:spotlight':
        spot(e)
        break
      case 'google:reauth':
        waiting.setReauth(true)
        break
      case 'auth:2fa_required':
      case 'auth:approval_required':
        notify(tr('Look under “Today” · {label}', { label: e.label }))
        break
      case 'auth:notice':
        // A shared server also names every routine change, which is visible where
        // it happens. On the person's own PC only what needs their eyes comes here.
        if (localReview) notify(e.label)
        break
      case 'ws:error':
        notify(tr("Couldn't finish that. Check your access and the connection."))
        break
      case 'arcadia:question':
        void tellQuestion()
        break
    }
  })
  useEffect(() => {
    function onResize() {
      resize(innerWidth)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  useEffect(() => {
    const el = stage.current!
    if (route) {
      el.focus({ preventScroll: true })
      if (route.section === 'apps' && route.id === 'google') {
        return whenVisible(
          () => el.querySelector<HTMLElement>('[data-aibo-google]'),
          (target) => {
            if (document.activeElement !== el) return
            target.focus({ preventScroll: true })
            target.scrollIntoView({ block: 'center' })
          }
        )
      }
    } else if (!going && previous.current?.isConnected && !previous.current.closest('[hidden]'))
      previous.current.focus({ preventScroll: true })
  }, [route])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]')) return
      const mod = e.ctrlKey || e.metaKey
      if (
        mod &&
        e
          .composedPath()
          .some((el) => el instanceof HTMLElement && el.classList.contains('aibo-document'))
      )
        return
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        go('search')
      } else if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        newWindow()
      } else if (e.key === 'Escape' && (finding || route)) {
        e.preventDefault()
        if (finding) find(false)
        else back()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const amount = waiting.count
  const modKey = /Mac|iPad|iPhone/.test(navigator.platform) ? '⌘' : 'Ctrl+'
  const close = () => setModal(undefined)
  return (
    <div
      className={'desktop' + (mini ? ' d-mini' : '')}
      style={{ '--side': right + 'px' } as React.CSSProperties}
    >
      <div className="d-grip" />
      <nav className="d-rail" aria-label={showWorkspaces ? tr('Workspace') : tr('Aibo menu')}>
        <div className="d-rail-head">
          {!mini &&
            (showWorkspaces ? (
              <button className="d-truncate" onClick={() => setModal('account')}>
                {workspace.name}
                <ChevronDown />
              </button>
            ) : (
              <strong className="d-brand">
                <Mark />
                {tr('Aibo')}
              </strong>
            ))}
          <button
            title={tr('Search ({modKey}K)', { modKey })}
            aria-label={tr('Search everything')}
            onClick={() => go('search')}
          >
            <Search />
          </button>
          {width >= 1100 && (
            <button
              title={mini ? tr('Open menu') : tr('Fold menu')}
              aria-label={tr('Switch sidebar')}
              onClick={() => toggle(!collapsed)}
            >
              <PanelLeft />
            </button>
          )}
        </div>
        {(Object.keys(sections) as (keyof typeof sections)[]).map((s) => {
          const Icon = sections[s]
          return (
            <button
              key={s}
              title={labels[s]}
              data-testid={'nav-' + s}
              aria-current={route?.section === s}
              onClick={() => go(s)}
            >
              <Icon />
              {!mini && labels[s]}
              {s === 'apps' && amount > 0 && <em>{amount}</em>}
            </button>
          )
        })}
        <div className="d-rail-projects">
          {!mini && (
            <button onClick={() => expand(!expanded)} aria-expanded={expanded}>
              {tr('Projects')}
            </button>
          )}
          {writable && (
            <button title={tr('Create project')} onClick={() => setModal('project')}>
              <Plus />
            </button>
          )}
        </div>
        {(mini || expanded) &&
          projects.map((v) => (
            <div className="pc-project" key={v.id}>
              <button
                title={v.name}
                data-testid={'project-switch-' + v.keyPrefix.toLowerCase()}
                aria-current={p === v.id && !route}
                onClick={() => visitProject(v.id)}
              >
                <i className="d-project-mark" style={{ '--hue': hue(v.id) } as React.CSSProperties}>
                  {Array.from(v.name)[0]}
                </i>
                {mini ? <ProjectMark project={v.id} /> : <span className="d-truncate">{v.name}</span>}
              </button>
              {v.id === p ? (
                <Workspaces project={p} mini={mini} onSelect={() => back(v.id)} />
              ) : (
                !mini && <SessionList project={v.id} brief />
              )}
            </div>
          ))}
        <div className="d-rail-foot">
          {waiting.reauth && !localReview && (
            <a className="d-warning" href="/api/google/start">
              {tr('Reconnect Google')}
            </a>
          )}
          <span className={'d-network ' + network} role="status">
            <i />
            {network === 'online' ? (
              <span className="d-sr">{localReview ? tr('This PC') : tr('Connected')}</span>
            ) : network === 'connecting' ? (
              !mini && tr('Connecting')
            ) : (
              !mini && tr('Offline · reconnecting')
            )}
            {h.queued > 0 && !mini && ' ' + tr('· {queued} waiting', { queued: h.queued })}
          </span>
          {canInvite && (
            <button title={tr('Invite members')} onClick={() => setModal('invite')}>
              <UserPlus />
            </button>
          )}
          {!localReview && (
            <a
              title={tr('Source code and licences')}
              aria-label={tr('Source code and licences')}
              href="./source.html"
              target="_blank"
              rel="noopener noreferrer"
            >
              <Code />
            </a>
          )}
          {!localReview && (
            <button
              title={showWorkspaces ? tr('Account and workspace') : tr('My account')}
              aria-label={showWorkspaces ? tr('Account and workspace') : tr('My account')}
              onClick={() => setModal('account')}
            >
              <CircleUserRound />
            </button>
          )}
          {localReview && workspace.role === 'owner' && (
            <button
              title={tr('Use on your phone')}
              aria-label={tr('Use on your phone')}
              onClick={() => pc.open('phone')}
            >
              <Smartphone />
            </button>
          )}
          {localReview && (
            <button
              title={tr('Aibo settings')}
              aria-label={tr('Aibo settings')}
              className="pc-preferences"
              onClick={() => pc.open()}
            >
              <Settings2 />
            </button>
          )}
        </div>
      </nav>
      <main
        ref={stage}
        className="d-stage"
        tabIndex={-1}
        onFocusCapture={(e) => {
          if (!route && e.target !== e.currentTarget) previous.current = e.target
        }}
      >
        {children}
        {[...new Map([kept, route].flatMap((r) => (r ? [[r.key, r]] : [])))]
          .sort(([a], [b]) => a - b)
          .map(([key, view]) => {
            const shown = key === route?.key
            return (
              <section
                className={shown ? 'd-global' : 'd-global-kept'}
                hidden={!shown}
                data-section={view.section}
                key={key}
                aria-label={labels[view.section]}
              >
                <div className="d-flex">
                  <Part>
                    <Global route={view} waiting={waiting} />
                  </Part>
                </div>
              </section>
            )
          })}
        {finding && <Finder signs={sections} close={() => find(false)} />}
      </main>
      {assistant}
      <div
        role="separator"
        aria-label={tr("Width of Aibo's place")}
        aria-orientation="vertical"
        aria-valuenow={right}
        tabIndex={0}
        className="d-resize"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) sit({ width: innerWidth - e.clientX })
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
            sit({ width: right + (e.key === 'ArrowLeft' ? 16 : -16) })
        }}
      />
      {pc.dialog}
      {modal === 'project' && (
        <ProjectDialog
          close={close}
          done={(id) => {
            close()
            back(id)
          }}
        />
      )}
      {canInvite && modal === 'invite' && (
        <Dialog title={tr('Invite members')} close={close}>
          <Entry
            label={tr('Add to workspace')}
            submit={async (data) => {
              await h.client.request(h.root + '/invites', post(Object.fromEntries(data)))
              notify(tr('Member added.'))
              close()
            }}
          >
            <p>{tr('Check the user ID that the other person copied from their account.')}</p>
            <label>
              {tr('User ID')}
              <input required name="userId" autoComplete="off" />
            </label>
            <label>
              {tr('Role')}
              <select name="role">
                <option value="member">{tr('Member')}</option>
                <option value="guest">{tr('Guest · read only')}</option>
              </select>
            </label>
          </Entry>
        </Dialog>
      )}
      {modal === 'account' && (
        <Dialog title={user.name} close={close}>
          <div className="d-stack">
            {!localReview && (
              <button
                onClick={() =>
                  run(() => navigator.clipboard.writeText(user.id), tr('Copied the user ID.'))
                }
              >
                {tr('Copy user ID')}
              </button>
            )}
            {!localReview && <LanguageSettings />}
            {showWorkspaces && <small>{tr('Workspace')}</small>}
            {showWorkspaces &&
              workspaces.map((w) => (
                <button
                  key={w.id}
                  onClick={() => {
                    close()
                    replaceLink()
                    h.selectWorkspace(w.id)
                  }}
                >
                  {workspace.id === w.id && <Check />}
                  {w.name}
                </button>
              ))}
            <button
              onClick={() => {
                replaceLink()
                run(h.logout)
              }}
            >
              <LogOut />
              {tr('Log out')}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  )
}
function ProjectDialog({ close, done }: { close: () => void; done: (p: string) => void }) {
  const { createProject } = useHost()
  const pc = usePC()
  const [directory, pick] = useState<FolderSelection>()
  const [choice, select] = useState<string>()
  const name = useRef<HTMLInputElement>(null)
  const host = choice ?? pc.status?.settings.preferredHost ?? 'local'
  return (
    <Dialog title={tr('Create project')} close={close}>
      <Entry
        label={tr('Create')}
        submit={async (data) => {
          const project = await createProject({
            name: String(data.get('name')).trim(),
            keyPrefix:
              String(data.get('keyPrefix') ?? '')
                .trim()
                .toUpperCase() || undefined,
            description: String(data.get('description') ?? ''),
            area: pc.status ? { host, directory } : undefined
          })
          done(project.id)
        }}
      >
        <label>
          {tr('Project name')}
          <input ref={name} name="name" required maxLength={200} autoFocus />
        </label>
        {localReview && (
          <>
            {pc.status && (
              <FolderPicker
                value={directory}
                change={(folder) => {
                  pick(folder)
                  const input = name.current
                  if (folder && input && !input.value.trim())
                    input.value = folder.path.split(/[/\\]/).filter(Boolean).pop() ?? ''
                }}
              />
            )}
            {!directory && <small>{tr('Aibo makes a working folder for this project.')}</small>}
            {(pc.status?.machines.length ?? 0) > 1 && <HostSelect value={host} change={select} />}
          </>
        )}
        <details className="pc-advanced">
          <summary>{tr('Advanced options')}</summary>
          <label>
            {tr('Issue key')}
            <input
              name="keyPrefix"
              pattern="[a-zA-Z][a-zA-Z0-9]{0,9}"
              maxLength={10}
              placeholder={tr('Made from the project name')}
              style={{ textTransform: 'uppercase' }}
            />
          </label>
          <small>{tr('If you like, type 1 to 10 characters that start with a letter.')}</small>
          <label>
            {tr('Description')}
            <textarea name="description" maxLength={10000} />
          </label>
        </details>
      </Entry>
    </Dialog>
  )
}
function Welcome() {
  const { writable } = useHost()
  const [show, set] = useState(false)
  return (
    <div className="d-welcome">
      <h2>{writable ? tr('First project') : tr("You aren't in any project")}</h2>
      {writable && (
        <button className="d-primary" onClick={() => set(true)}>
          <Plus />
          {tr('Create project')}
        </button>
      )}
      {show && <ProjectDialog close={() => set(false)} done={() => set(false)} />}
    </div>
  )
}
// Resolve a pasted path before WorkspaceGate chooses the initial workspace.
const initialLink = channelFragment(new URL(location.href))
if (initialLink?.kind === 'channel') replaceLink(initialLink.workspace, initialLink)
// The first page of the window looks the same (native/main.cjs), so nothing jumps as the app takes over.
const opening = (
  <main className="d-opening" role="status" aria-label={tr('Aibo is opening')}>
    <Mark />
  </main>
)
createRoot(document.getElementById('root')!).render(
  <Part>
    <WorkspaceGate shell={Shell} waiting={opening} />
  </Part>
)
