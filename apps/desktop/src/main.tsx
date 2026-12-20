import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { WorkspaceGate, workspacePath, projectPath, post, type ShellProps } from '@aibo/client'
import { guideTo, useAttention, whenVisible, type ReportTarget } from './guidance'
import type { AssistantLink, BoardCard, FolderSelection, WorkViewProps } from '@aibo/protocol'
import {
  ArrowLeft,
  AudioLines,
  Boxes,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  FolderClosed,
  FolderOpen,
  Inbox as InboxIcon,
  MessagesSquare,
  PanelLeft,
  Plus,
  Search,
  Settings2,
  SquareArrowOutUpRight,
  UserPlus,
  VenetianMask,
  WifiOff,
  X,
  LogOut
} from 'lucide-react'
import {
  Context,
  Dialog,
  Entry,
  failure,
  labels,
  localReview,
  useEvents,
  useHost,
  type Host,
  type Section,
  type Route,
  type Spotlight
} from './shared'
import { clampRightSidebarPanelWidth } from './orca'
import { Assistant, useConversation, createDraftStore } from './assistant'
import { channelFragment, consumeLink, replaceLink, type DocumentTarget } from './links'
import { Desk } from './desk'
import { getProjectHome } from './documents/preferences'
import { Global, useInbox } from './global'
import './style.css'
import './machine.css'
import { Machine, DesktopWelcome, FolderPicker, HostSelect, usePC } from './machine'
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
  const conversationSlot = speakingIn ? scoped(speakingIn) : ''
  const [homeVisits, bumpVisit] = useState<Record<string, number>>({})
  const [target, direct] = useState<Spotlight>()
  const [waiting, waitForProject] = useState<Spotlight>()
  const [documentTarget, openDocument] = useState<DocumentTarget>()
  const [reportTarget, openReport] = useState<ReportTarget>()
  const [settings, openSettings] = useState<Extract<AssistantLink, { kind: 'settings' }>>()
  const attention = useAttention()
  useEffect(() => {
    if (route?.section !== 'channels' && route?.section !== 'issues') return
    const selector = route.channelId
      ? '[data-aibo-room="' + CSS.escape(route.channelId) + '"]'
      : route.section === 'issues' && route.id
        ? '.aw-detail.pl-detail'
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
  const go = (
    section: Section,
    id?: string,
    channelId?: string,
    {
      returnTo = route?.returnTo ?? p ?? undefined,
      workspaceWide
    }: Pick<Route, 'returnTo' | 'workspaceWide'> = {}
  ) => {
    waitForProject(undefined)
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
      notify('이 링크를 열 수 없습니다. 워크스페이스와 접근 권한을 확인하세요.')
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
      notify('이 링크를 열 수 없습니다. 워크스페이스와 접근 권한을 확인하세요.')
    }
  }, [workspace.id])
  const back = (project?: string) => {
    waitForProject(undefined)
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
      if (event.requestId && !attention.first(event.requestId)) return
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
          text: (name || '다른') + ' 작업공간에 답변이 도착했습니다.',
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
          text: '채널에 답글이 도착했습니다.',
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
      notify('이 프로젝트를 찾지 못했습니다. 접근 권한과 연결을 확인하세요.')
    }, 4000)
    return () => clearTimeout(timeout)
  }, [waiting, projects])
  function focus(projectId: string, blockId?: string, areaId?: string) {
    if (areaId && !areas.list(projectId).some((area) => area.id === areaId)) areas.reload()
    spot({ type: 'aibo:spotlight', projectId, areaId, blockId, tabId: 'board', durationMs: 2500 }, true)
  }
  const open: NonNullable<WorkViewProps['onOpen']> = (kind, id, project) => {
    if (kind === 'board') {
      if (project || p) focus(project || p!, id)
    } else go(kind === 'thread' ? 'channels' : 'issues', id)
  }
  function visit(link: AssistantLink) {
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
        focus(link.projectId, link.id)
        break
      case 'report':
        back(link.projectId)
        openReport({ ...link })
        break
      case 'document':
        back(link.projectId)
        openDocument({ ...link, mode: link.mode ?? 'page' })
        break
      case 'project': {
        if (!projects.some((item) => item.id === link.projectId)) {
          run(async () => {
            await props.refresh()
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
  const chat = useConversation(props, notify, areas.selected, attention.begin, (id, link) => {
    if (!attention.first(id)) return
    if (attention.follows(id)) visit(link)
    else show({ text: '결과가 준비됐어요.', label: '결과 보기', action: () => visit(link) })
  })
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
    chooseRefs: (id, refs) => {
      const key = scoped(id)
      write((all) => ({ ...all, [key]: { text: all[key]?.text ?? '', refs } }))
    },
    insert: (id, cardType, payload) =>
      client.request<BoardCard>(projectPath(workspace.id, id) + '/board', post({ cardType, payload }))
  }
  const current = projects.find((v) => v.id === p)
  const sight = route ? labels[route.section] : p ? sights[currentSlot] || '보드' : '워크스페이스'
  return (
    <Context.Provider value={host}>
      <Areas.Provider value={areas}>
        <Machine>
          <Layout
            route={route}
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
                  target={
                    selected && target?.projectId === id && (!target.areaId || target.areaId === area)
                      ? target
                      : undefined
                  }
                  reportTarget={selected && reportTarget?.projectId === id ? reportTarget : undefined}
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
          </Layout>
          {(background || replyNotice || undoNotice) && (
            <div className="d-notices">
              {background && (
                <div className="d-toast" role="status">
                  {background}
                  <button aria-label="알림 닫기" onClick={() => queue(undefined)}>
                    <X size={15} />
                  </button>
                </div>
              )}
              {replyNotice}
              {undoNotice}
            </div>
          )}
        </Machine>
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
  back,
  visitProject,
  spot,
  children,
  assistant
}: {
  route?: Route
  back: (p?: string) => void
  visitProject: (id: string) => void
  spot: (s: Spotlight) => void
  children: React.ReactNode
  assistant: React.ReactNode
}) {
  const h = useHost()
  const { workspace, workspaces, projects, projectId: p, network, user, writable, go, run, notify } = h
  const pc = usePC()
  const areas = useProjectAreasDisplay()
  const [modal, setModal] = useState<'project' | 'invite' | 'account'>()
  const [collapsed, toggle] = useState(false),
    [expanded, expand] = useState(true)
  const [width, resize] = useState(innerWidth)
  const [size, change] = useState(356)
  const mini = collapsed || width < 1100
  const right = clampRightSidebarPanelWidth(size, width, mini ? 50 : 232)
  const [activity, setActivity] = useState<{ label: string }>()
  useEffect(() => {
    setActivity(undefined)
  }, [route, p])
  useEffect(() => {
    if (!activity) return
    const timer = setTimeout(() => setActivity(undefined), 4200)
    return () => clearTimeout(timer)
  }, [activity])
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
        // The local issue view provides Undo and the page displays its actual
        // save state. A second generic toast would cover those controls.
        if (e.feedbackSurface === 'issues' && route?.section === 'issues') break
        if (
          e.feedbackSurface === 'document' &&
          !route &&
          document
            .querySelector(
              '.d-desk:not([hidden]) .dp-shell:is([aria-busy="true"], [data-active-document])'
            )
            ?.getClientRects().length
        )
          break
        // A routine Tier 1 notice belongs to the header. Keep the working
        // area, its own feedback and actionable alerts available.
        setActivity({ label: e.label })
        break
      case 'ws:error':
        notify('요청을 완료하지 못했습니다. 권한과 연결을 확인하세요.')
        break
      case 'app:changed':
        notify('전역 앱이 업데이트되었습니다.')
        break
      case 'arcadia:question':
        notify('아르카디아에 새 아침 질문이 있습니다.')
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
      if (route.section !== 'search') el.focus({ preventScroll: true })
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
      } else if (e.key === 'Escape' && route) {
        e.preventDefault()
        back()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const amount = inbox.count
  const returnName = projects.find((v) => v.id === route?.returnTo)?.name
  const backLabel = returnName ? returnName + ' 프로젝트로 돌아가기' : '이전 화면으로 돌아가기'
  const modKey = /Mac|iPad|iPhone/.test(navigator.platform) ? '⌘' : 'Ctrl+'
  const close = () => setModal(undefined)
  return (
    <div
      className={'desktop' + (mini ? ' d-mini' : '')}
      style={{ '--side': right + 'px' } as React.CSSProperties}
    >
      <header className="d-top d-row">
        {route && (
          <button
            className="d-return"
            title={backLabel + ' (Esc)'}
            aria-label={backLabel}
            aria-keyshortcuts="Escape"
            onClick={() => back()}
          >
            <ArrowLeft />
            <span className="d-truncate">{returnName || '돌아가기'}</span>
            <kbd>Esc</kbd>
          </button>
        )}
        {width >= 1100 && (
          <button
            title={mini ? '레일 펼치기' : '레일 접기'}
            aria-label="레일 전환"
            onClick={() => toggle(!collapsed)}
          >
            <PanelLeft />
          </button>
        )}
        <strong className="d-brand">
          <AudioLines /> 아이보
        </strong>
        <ChevronRight />
        <button className="d-truncate" onClick={() => setModal('account')}>
          {workspace.name}
          <ChevronDown />
        </button>
        <ChevronRight />
        <b className="d-truncate" aria-current="page">
          {route ? labels[route.section] : current?.name || '프로젝트'}
        </b>
        {current && !route && areas.list(current.id).length > 1 && (
          <>
            <ChevronRight />
            <span className="pc-breadcrumb d-truncate">{areas.current.name}</span>
          </>
        )}
        <span className="d-activity d-truncate" role="status" title={activity?.label}>
          {activity?.label}
        </span>
        {inbox.reauth && !localReview && (
          <a className="d-warning" href="/api/google/start">
            Google 다시 연결
          </a>
        )}
        <a
          className="d-source"
          title="소스 코드와 라이선스"
          aria-label="소스 코드와 라이선스"
          href="./source.html"
          target="_blank"
          rel="noopener noreferrer"
        >
          <span aria-hidden="true">&lt;/&gt;</span>
          <span>소스 코드</span>
        </a>
        <span
          className={'d-network ' + network}
          title={localReview ? '이 PC에 저장 · 마지막 창을 닫으면 로컬 서버도 종료됩니다.' : undefined}
        >
          {network === 'online' ? (
            <>
              <i />
              {localReview ? '이 PC' : '연결됨'}
            </>
          ) : network === 'connecting' ? (
            '연결 중'
          ) : (
            <>
              <WifiOff />
              오프라인 · 재연결 중
            </>
          )}
          {h.queued > 0 && ' · 대기 ' + h.queued}
        </span>
        <button onClick={newWindow} title={'새 창 (' + modKey + 'N)'}>
          <SquareArrowOutUpRight />
        </button>
        <button title="계정 및 워크스페이스" className="d-avatar" onClick={() => setModal('account')}>
          {user.name[0]}
        </button>
      </header>
      <nav className="d-rail" aria-label="워크스페이스">
        <button className="d-search" title="통합 검색" onClick={() => go('search')}>
          <Search />
          {!mini && (
            <>
              통합 검색 <kbd className="d-end">{modKey}K</kbd>
            </>
          )}
        </button>
        {!mini && <small>워크스페이스</small>}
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
        <hr />
        <div className="d-row">
          {!mini && (
            <button onClick={() => expand(!expanded)} aria-expanded={expanded}>
              {expanded ? <ChevronDown /> : <ChevronRight />}프로젝트
            </button>
          )}
          {writable && (
            <button
              className={mini ? '' : 'd-end'}
              title="프로젝트 만들기"
              onClick={() => setModal('project')}
            >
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
                {mini ? (
                  <b>{v.keyPrefix.slice(0, 2)}</b>
                ) : (
                  <>
                    {p === v.id ? <FolderOpen /> : <FolderClosed />}
                    <span className="d-truncate">{v.name}</span>
                  </>
                )}
              </button>
              {v.id === p && <Workspaces project={p} mini={mini} onSelect={() => back(v.id)} />}
            </div>
          ))}
        {localReview && (
          <button
            title="아이보 설정"
            aria-label="아이보 설정"
            className="pc-preferences"
            onClick={() => pc.open()}
          >
            <Settings2 />
            {!mini && '아이보 설정'}
          </button>
        )}
        {workspace.role === 'owner' && (
          <button title="멤버 초대" className="d-invite" onClick={() => setModal('invite')}>
            <UserPlus />
            {!mini && '멤버 초대'}
          </button>
        )}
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
          <section className="d-global" key={route.key} aria-label={labels[route.section]}>
            <div className="d-flex">
              <Global route={route} inbox={inbox} />
            </div>
          </section>
        )}
      </main>
      {assistant}
      <div
        role="separator"
        aria-label="비서 패널 너비"
        aria-orientation="vertical"
        aria-valuenow={right}
        tabIndex={0}
        className="d-resize"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) change(innerWidth - e.clientX)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
            change(right + (e.key === 'ArrowLeft' ? 16 : -16))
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
      {modal === 'invite' && (
        <Dialog title="멤버 초대" close={close}>
          <Entry
            label="워크스페이스에 추가"
            submit={async (data) => {
              await h.client.request(h.root + '/invites', post(Object.fromEntries(data)))
              notify('멤버를 추가했습니다.')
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
            {localReview && (
              <small>
                이 PC에서 서버가 함께 실행됩니다. 자료는 %APPDATA%\AiboLocalReview에 저장됩니다. 마지막
                창을 닫으면 전용 서버가 종료됩니다.
              </small>
            )}
            <button
              onClick={() =>
                run(() => navigator.clipboard.writeText(user.id), '사용자 ID를 복사했습니다.')
              }
            >
              사용자 ID 복사
            </button>
            <small>워크스페이스</small>
            {workspaces.map((w) => (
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
          <input name="name" required maxLength={200} autoFocus />
        </label>
        {localReview && (
          <>
            {pc.status && <FolderPicker value={directory} change={pick} />}
            {!directory && <small>아이보가 이 프로젝트의 작업 폴더를 만듭니다.</small>}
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
      <FolderOpen />
      <h2>{writable ? '첫 프로젝트를 시작하세요' : '참여 중인 프로젝트가 없습니다'}</h2>
      {writable && (
        <>
          <p>프로젝트의 홈과 문서를 여러 작업공간에서 함께 사용합니다.</p>
          <DesktopWelcome />
          <button className="d-primary" onClick={() => set(true)}>
            <Plus />
            프로젝트 만들기
          </button>
        </>
      )}
      {show && <ProjectDialog close={() => set(false)} done={() => set(false)} />}
    </div>
  )
}
// Resolve a pasted path before WorkspaceGate chooses the initial workspace.
const initialLink = channelFragment(new URL(location.href))
if (initialLink?.kind === 'channel') replaceLink(initialLink.workspace, initialLink)
createRoot(document.getElementById('root')!).render(<WorkspaceGate shell={Shell} />)
