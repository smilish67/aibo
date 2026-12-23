import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Mark, WorkspaceGate, workspacePath, projectPath, post, type ShellProps } from '@aibo/client'
import { guideTo, useAttention, visibleDestination, whenVisible, type ReportTarget } from './guidance'
import type { AssistantLink, BoardCard, FolderSelection, WorkViewProps } from '@aibo/protocol'
import {
  Boxes,
  Brain,
  Check,
  ChevronDown,
  CircleDashed,
  CircleUserRound,
  Code,
  Inbox as InboxIcon,
  LogOut,
  MessagesSquare,
  PanelLeft,
  Plus,
  Search,
  Settings2,
  Smartphone,
  UserPlus,
  VenetianMask,
  X
} from 'lucide-react'
import {
  Context,
  Dialog,
  Entry,
  failure,
  hue,
  labels,
  localReview,
  useEvents,
  useHost,
  type Host,
  type Section,
  type Route,
  type Spotlight
} from './shared'
import {} from './orca'
import { useConversation, createDraftStore } from './assistant'
import { Assistant } from './stage'
import { channelFragment, consumeLink, replaceLink, type DocumentTarget } from './links'
import { Desk, type Reopened } from './desk'
import { ProjectMark, SessionList, SessionStore, type Session } from './sessions'
import { getProjectHome } from './documents/preferences'
import { Global, useInbox } from './global'
import { Finder } from './finder'
import { sit, useSeat } from './seat'
import './style.css'
import './machine.css'
import { Machine, FolderPicker, HostSelect, usePC } from './machine'
import { Notices, PhoneStore } from './phones'
import {
  Areas,
  scopeKey,
  useAreas as useProjectAreasDisplay,
  useProjectAreas,
  Workspaces
} from './areas'

type Notice = { text: string; action: () => void; label: string }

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
      {notice.text}
      <button
        onClick={() => {
          close()
          notice.action()
        }}
      >
        {notice.label}
      </button>
      <button aria-label={notice.label + ' 알림 닫기'} onClick={close}>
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
  const [subjectProject, setSubjectProject] = useState<string>()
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
  const activeChannel = useRef<string | undefined>(undefined)
  const setActiveChannel = useCallback((id?: string) => {
    activeChannel.current = id
  }, [])
  const [undoNotice, offerUndo] = useNotice()
  const [replyNotice, show] = useNotice()
  const [background, queue] = useState<string>()
  const [draftStore] = useState(createDraftStore)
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
  const notify: Host['notify'] = (text, undo) => {
    if (undo) offerUndo({ text, action: undo, label: '실행 취소' })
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
    waitForProject(undefined)
    openReport(undefined)
    if (id && (section === 'issues' || section === 'channels'))
      replaceLink(workspace.id, { kind: section === 'issues' ? 'issue' : 'thread', id })
    else if (section === 'channels' && channelId)
      replaceLink(workspace.id, { kind: 'channel', id: channelId, workspaceWide })
    else replaceLink()
    navigate({ section, id, channelId, workspaceWide, key: ++key.current, returnTo })
    direct(undefined)
  }
  function openFragment() {
    if (!localReview && !location.search && location.hash === '#google-inbox') {
      history.replaceState(history.state, '', location.pathname)
      go('inbox', 'google')
      return true
    }
    const link = channelFragment(new URL(location.href))
    if (!link) return false
    if (link.kind === 'invalid') {
      replaceLink()
      notify('이 링크를 열 수 없어요. 워크스페이스와 접근 권한을 확인하세요.')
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
      notify('이 링크를 열 수 없어요. 워크스페이스와 접근 권한을 확인하세요.')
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
  function spot(event: Spotlight, requested = false) {
    if (!projects.some((x) => x.id === event.projectId)) {
      waitForProject(event)
      void props.refresh()
      return
    }
    // A reply can arrive after the user switches desks. Offer navigation
    // before opening *any* target, including global issues and threads.
    if (!requested && event.type === 'aibo:spotlight') {
      if (event.requestId && !attention.accept(event.requestId, event)) return
      if (
        event.areaId &&
        (event.projectId !== speakingIn || areas.selected(event.projectId) !== event.areaId)
      ) {
        const project = projects.find((row) => row.id === event.projectId)
        const area = areas.list(event.projectId).find((row) => row.id === event.areaId)
        const name = [event.projectId !== speakingIn && project?.name, area?.name]
          .filter(Boolean)
          .join(' · ')
        show({
          text: (name || '다른') + ' 작업공간에 답변이 도착했어요.',
          label: '작업공간 열기',
          action: () => spot(event, true)
        })
        return
      }
      if (event.requestId && !attention.follows(event.requestId)) {
        show({ text: '결과가 준비됐어요.', label: '결과 보기', action: () => spot(event, true) })
        return
      }
      // Channel mentions belong to the conversation, independent of a desk.
      if (
        !event.areaId &&
        event.tabId === 'channels' &&
        event.blockId &&
        (route?.section !== 'channels' || !event.channelId || activeChannel.current !== event.channelId)
      ) {
        show({
          text: '채널에 답글이 도착했어요.',
          label: '답글 보기',
          action: () => spot(event, true)
        })
        return
      }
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
      notify('이 프로젝트를 찾지 못했어요. 접근 권한과 연결을 확인하세요.')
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
  function visit(link: AssistantLink, requestId?: string, areaId?: string) {
    // Reports are project resources, but their preview tabs belong to one desk.
    const changeArea = link.kind === 'report' && areaId && areaId !== areas.selected(link.projectId)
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
    const go = (e: Event) => navigation.current.visit((e as CustomEvent<AssistantLink>).detail)
    window.addEventListener('aibo:visit', go)
    return () => window.removeEventListener('aibo:visit', go)
  }, [])
  // Stream callbacks outlive the render that submitted the question. Read the
  // current project and return route especially after an earlier tool moved us.
  const navigation = useRef({ visit, spot })
  navigation.current = { visit, spot }
  const chat = useConversation(
    props,
    notify,
    areas.selected,
    attention.begin,
    (id, link) => {
      if (!attention.accept(id, link)) return
      const area = link.kind === 'report' && link.projectId === speakingIn ? conversationArea : undefined
      if (attention.follows(id)) navigation.current.visit(link, id, area)
      else
        show({
          text: '결과가 준비됐어요.',
          label: '결과 보기',
          action: () => navigation.current.visit(link, undefined, area)
        })
    },
    (id, event, projectId, areaId) => {
      if (event.type === 'release') {
        const pending = attention.release(id)
        if (pending) navigation.current.spot(pending)
      } else if (event.type === 'undo')
        notify(event.text, () =>
          run(() => client.request(root + '/assistant/undo/' + event.id, post({})), '되돌렸어요.')
        )
      else if (event.type === 'show') {
        const area =
          event.link.kind === 'report' && event.link.projectId === projectId ? areaId : undefined
        attention.progress(id, event.link, () => navigation.current.visit(event.link, id, area))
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
      else if (event.type === 'tab' && event.session)
        window.dispatchEvent(new CustomEvent('aibo:session', { detail: event.tabId }))
      else if (event.type === 'tab') {
        const tab = {
          type: 'aibo:spotlight',
          requestId: id,
          projectId,
          areaId,
          tabId: event.tabId,
          ...(event.startShell ? { startShell: true as const } : {}),
          durationMs: 2500
        } as const
        attention.progress(id, tab, () => navigation.current.spot(tab, true))
      }
    }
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
    forgetRefs,
    suggest: (text) => {
      const key = conversationSlot
      write((all) => ({ ...all, [key]: { text, refs: all[key]?.refs ?? [] } }))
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
  const sight = route ? labels[route.section] : p ? sights[currentSlot] || '보드' : '워크스페이스'
  return (
    <Context.Provider value={host}>
      <Areas.Provider value={areas}>
        <SessionStore
          open={toSession}
          takeOut={takeOutSession}
          place={
            speakingIn && !chat.pending[conversationSlot]
              ? { project: speakingIn, area: conversationArea }
              : undefined
          }
          hear={hear}
        >
          <PhoneStore>
            <Machine>
              <Layout
                route={route}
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
                  <Context.Provider value={speakingIn === p ? host : { ...host, projectId: speakingIn }}>
                    <Assistant
                      section={route?.section}
                      sight={sight}
                      draftStore={draftStore}
                      visit={visit}
                      settings={settings}
                      first={chat.first}
                      lines={chat.lines[conversationSlot] ?? []}
                      pending={!!chat.pending[conversationSlot]}
                      answer={chat.answer}
                    />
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
                      <button aria-label="알림 닫기" onClick={() => queue(undefined)}>
                        <X size={15} />
                      </button>
                    </div>
                  )}
                  {replyNotice}
                  {undoNotice}
                </Notices>
              </Layout>
            </Machine>
          </PhoneStore>
        </SessionStore>
      </Areas.Provider>
    </Context.Provider>
  )
}

const sections = {
  inbox: InboxIcon,
  issues: CircleDashed,
  channels: MessagesSquare,
  arcadia: Brain,
  apps: Boxes,
  studio: VenetianMask
}
function newWindow() {
  window.open(location.origin + '/', '_blank', 'noopener,noreferrer')
}
function Layout({
  route,
  finding,
  find,
  back,
  visitProject,
  spot,
  children,
  assistant
}: {
  route?: Route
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
  const inbox = useInbox()
  const current = projects.find((v) => v.id === p)
  const stage = useRef<HTMLElement>(null)
  const previous = useRef<HTMLElement | null>(null)
  useEvents((e) => {
    switch (e.type) {
      case 'aibo:spotlight':
      case 'anchor:takeover':
        spot(e)
        break
      case 'google:reauth':
        inbox.setReauth(true)
        break
      case 'auth:2fa_required':
      case 'auth:approval_required':
        notify('받은 편지함에서 확인하세요 · ' + e.label)
        break
      case 'auth:notice':
        // A shared server also names every routine change, which is visible where
        // it happens. On the person's own PC only what needs their eyes comes here.
        if (localReview) notify(e.label)
        break
      case 'ws:error':
        notify('요청을 완료하지 못했어요. 권한과 연결을 확인하세요.')
        break
      case 'app:changed':
        notify('전역 앱이 업데이트됐어요.')
        break
      case 'arcadia:question':
        notify('아르카디아에 새 아침 질문이 있어요.')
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
      if (route.section === 'inbox' && route.id === 'google') {
        return whenVisible(
          () => el.querySelector<HTMLElement>('[data-aibo-google]'),
          (target) => {
            if (document.activeElement !== el) return
            target.focus({ preventScroll: true })
            target.scrollIntoView({ block: 'center' })
          }
        )
      }
    } else if (previous.current?.isConnected && !previous.current.closest('[hidden]'))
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
  const amount = inbox.count
  const modKey = /Mac|iPad|iPhone/.test(navigator.platform) ? '⌘' : 'Ctrl+'
  const close = () => setModal(undefined)
  return (
    <div
      className={'desktop' + (mini ? ' d-mini' : '')}
      style={{ '--side': right + 'px' } as React.CSSProperties}
    >
      <div className="d-grip" />
      <nav className="d-rail" aria-label={showWorkspaces ? '워크스페이스' : '아이보 메뉴'}>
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
                아이보
              </strong>
            ))}
          <button title={'찾기 (' + modKey + 'K)'} aria-label="통합 검색" onClick={() => go('search')}>
            <Search />
          </button>
          {width >= 1100 && (
            <button
              title={mini ? '메뉴 펼치기' : '메뉴 접기'}
              aria-label="레일 전환"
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
              {s === 'inbox' && amount > 0 && <em>{amount}</em>}
            </button>
          )
        })}
        <div className="d-rail-projects">
          {!mini && (
            <button onClick={() => expand(!expanded)} aria-expanded={expanded}>
              프로젝트
            </button>
          )}
          {writable && (
            <button title="프로젝트 만들기" onClick={() => setModal('project')}>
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
          {inbox.reauth && !localReview && (
            <a className="d-warning" href="/api/google/start">
              Google 다시 연결
            </a>
          )}
          <span className={'d-network ' + network} role="status">
            <i />
            {network === 'online' ? (
              <span className="d-sr">{localReview ? '이 PC' : '연결됨'}</span>
            ) : network === 'connecting' ? (
              !mini && '연결 중'
            ) : (
              !mini && '오프라인 · 재연결 중'
            )}
            {h.queued > 0 && !mini && ' · 대기 ' + h.queued}
          </span>
          {canInvite && (
            <button title="멤버 초대" onClick={() => setModal('invite')}>
              <UserPlus />
            </button>
          )}
          {!localReview && (
            <a
              title="소스 코드와 라이선스"
              aria-label="소스 코드와 라이선스"
              href="./source.html"
              target="_blank"
              rel="noopener noreferrer"
            >
              <Code />
            </a>
          )}
          {!localReview && (
            <button
              title={showWorkspaces ? '계정 및 워크스페이스' : '내 계정'}
              aria-label={showWorkspaces ? '계정 및 워크스페이스' : '내 계정'}
              onClick={() => setModal('account')}
            >
              <CircleUserRound />
            </button>
          )}
          {localReview && workspace.role === 'owner' && (
            <button
              title="휴대폰에서 쓰기"
              aria-label="휴대폰에서 쓰기"
              onClick={() => pc.open('phone')}
            >
              <Smartphone />
            </button>
          )}
          {localReview && (
            <button
              title="아이보 설정"
              aria-label="아이보 설정"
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
        {route && (
          <section
            className="d-global"
            data-section={route.section}
            key={route.key}
            aria-label={labels[route.section]}
          >
            <div className="d-flex">
              <Global route={route} inbox={inbox} />
            </div>
          </section>
        )}
        {finding && <Finder signs={sections} close={() => find(false)} />}
      </main>
      {assistant}
      <div
        role="separator"
        aria-label="아이보 자리 너비"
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
        <Dialog title="멤버 초대" close={close}>
          <Entry
            label="워크스페이스에 추가"
            submit={async (data) => {
              await h.client.request(h.root + '/invites', post(Object.fromEntries(data)))
              notify('멤버를 추가했어요.')
              close()
            }}
          >
            <p>상대방의 계정에서 복사한 사용자 ID를 확인하세요.</p>
            <label>
              사용자 ID
              <input required name="userId" autoComplete="off" />
            </label>
            <label>
              권한
              <select name="role">
                <option value="member">멤버</option>
                <option value="guest">게스트 · 읽기 전용</option>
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
                  run(() => navigator.clipboard.writeText(user.id), '사용자 ID를 복사했어요.')
                }
              >
                사용자 ID 복사
              </button>
            )}
            {showWorkspaces && <small>워크스페이스</small>}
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
              로그아웃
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
    <Dialog title="프로젝트 만들기" close={close}>
      <Entry
        label="만들기"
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
          프로젝트 이름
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
            {!directory && <small>아이보가 이 프로젝트의 작업 폴더를 만들어요.</small>}
            {(pc.status?.machines.length ?? 0) > 1 && <HostSelect value={host} change={select} />}
          </>
        )}
        <details className="pc-advanced">
          <summary>고급 옵션</summary>
          <label>
            이슈 키
            <input
              name="keyPrefix"
              pattern="[a-zA-Z][a-zA-Z0-9]{0,9}"
              maxLength={10}
              placeholder="프로젝트 이름에서 자동 생성"
              style={{ textTransform: 'uppercase' }}
            />
          </label>
          <small>필요하면 영문으로 시작하는 1~10자를 입력하세요.</small>
          <label>
            설명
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
      <h2>{writable ? '첫 프로젝트' : '참여 중인 프로젝트가 없어요'}</h2>
      {writable && (
        <button className="d-primary" onClick={() => set(true)}>
          <Plus />
          프로젝트 만들기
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
  <main className="d-opening" role="status" aria-label="아이보를 여는 중이에요">
    <Mark />
  </main>
)
createRoot(document.getElementById('root')!).render(<WorkspaceGate shell={Shell} waiting={opening} />)
