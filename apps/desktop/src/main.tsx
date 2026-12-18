import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { WorkspaceGate, workspacePath, projectPath, post, type ShellProps } from '@aibo/client'
import type { BoardCard, WorkViewProps } from '@aibo/protocol'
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
  type Spotlight,
  type RefChip
} from './shared'
import { clampRightSidebarPanelWidth } from './orca'
import { Assistant, useConversation } from './assistant'
import { replaceLink } from './links'
import { Desk } from './desk'
import { Global, useInbox } from './global'
import { consumeLink, type DocumentTarget } from './links'
import './style.css'

function Shell(props: ShellProps) {
  const { workspace, projectId: p, selectProject, projects, client } = props
  const root = workspacePath(workspace.id)
  const [route, navigate] = useState<Route>()
  const [target, direct] = useState<Spotlight>()
  const [waiting, waitForProject] = useState<Spotlight>()
  const [documentTarget, openDocument] = useState<DocumentTarget>()
  const [toast, show] = useState<{ text: string; undo?: () => void }>()
  const [background, queue] = useState<string>()
  const [refs, remember] = useState<Record<string, RefChip[]>>({})
  const [sights, update] = useState<Record<string, string>>({})
  const key = useRef(0)
  const writable = workspace.role !== 'guest'
  const notify: Host['notify'] = (text, undo) => {
    if (undo) show({ text, undo })
    else queue(text)
  }
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => show(undefined), 10000)
      return () => clearTimeout(t)
    }
  }, [toast])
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
  const go = (section: Section, id?: string) => {
    waitForProject(undefined)
    if (id && (section === 'issues' || section === 'channels'))
      replaceLink(workspace.id, { kind: section === 'issues' ? 'issue' : 'thread', id })
    else replaceLink()
    navigate({ section, id, key: ++key.current, returnTo: route?.returnTo ?? p ?? undefined })
    direct(undefined)
  }
  useEffect(() => {
    const link = consumeLink(workspace.id)
    if (!link) return
    if (link.kind === 'issue' || link.kind === 'thread') {
      go(link.kind === 'issue' ? 'issues' : 'channels', link.id)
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
  function spot(event: Spotlight) {
    if (!projects.some((x) => x.id === event.projectId)) {
      waitForProject(event)
      void props.refresh()
      return
    }
    if (event.type === 'aibo:spotlight' && (event.tabId === 'issues' || event.tabId === 'channels')) {
      go(event.tabId, event.blockId)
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
  function focus(projectId: string, blockId?: string) {
    spot({ type: 'aibo:spotlight', projectId, blockId, tabId: 'board', durationMs: 2500 })
  }
  const open: NonNullable<WorkViewProps['onOpen']> = (kind, id, project) => {
    if (kind === 'board') {
      if (project || p) focus(project || p!, id)
    } else go(kind === 'thread' ? 'channels' : 'issues', id)
  }
  const chat = useConversation(props, notify)
  const host: Host = {
    ...props,
    root,
    notify,
    writable,
    run,
    go,
    open,
    focus,
    ask: chat.ask,
    chooseRefs: (id, list) => remember((all) => ({ ...all, [id]: list })),
    insert: (id, cardType, payload) =>
      client.request<BoardCard>(projectPath(workspace.id, id) + '/board', post({ cardType, payload }))
  }
  const [visited, keep] = useState<string[]>([])
  useEffect(() => {
    if (p) keep((list) => (list.includes(p) ? list : [...list, p]))
  }, [p])
  const current = projects.find((v) => v.id === p)
  const sight = route ? labels[route.section] : p ? sights[p] || '보드' : '작업공간'
  return (
    <Context.Provider value={host}>
      <Layout
        route={route}
        back={back}
        spot={spot}
        assistant={
          <Assistant
            section={route?.section}
            sight={sight}
            refs={p ? (refs[p] ?? []) : []}
            lines={p ? (chat.lines[p] ?? []) : []}
            pending={!!p && !!chat.pending[p]}
          />
        }
      >
        {projects
          .filter((v) => visited.includes(v.id) || v.id === p)
          .map((v) => (
            <Desk
              key={v.id}
              project={v}
              active={!route && p === v.id}
              target={target?.projectId === v.id ? target : undefined}
              documentTarget={documentTarget?.projectId === v.id ? documentTarget : undefined}
              setSight={(value) => update((prev) => ({ ...prev, [v.id]: value }))}
            />
          ))}
        {!route && !current && <Welcome />}
      </Layout>
      {background && (
        <div className="d-toast" style={toast ? { bottom: 80 } : undefined} role="status">
          {background}
          <button aria-label="알림 닫기" onClick={() => queue(undefined)}>
            <X size={15} />
          </button>
        </div>
      )}
      {toast && (
        <div className="d-toast" role="status">
          {toast.text}
          <button
            onClick={() => {
              show(undefined)
              toast.undo?.()
            }}
          >
            실행 취소
          </button>
          <button aria-label="실행 취소 알림 닫기" onClick={() => show(undefined)}>
            <X size={15} />
          </button>
        </div>
      )}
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
  spot,
  children,
  assistant
}: {
  route?: Route
  back: (p?: string) => void
  spot: (s: Spotlight) => void
  children: React.ReactNode
  assistant: React.ReactNode
}) {
  const h = useHost()
  const { workspace, workspaces, projects, projectId: p, network, user, writable, go, run, notify } = h
  const [modal, setModal] = useState<'project' | 'invite' | 'account'>()
  const [collapsed, toggle] = useState(false),
    [expanded, expand] = useState(true)
  const [width, resize] = useState(innerWidth)
  const [size, change] = useState(356)
  const mini = collapsed || width < 1100
  const right = clampRightSidebarPanelWidth(size, width, mini ? 50 : 232)
  const [reauth, banner] = useState(false)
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
        banner(true)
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
          <AudioLines /> Aibo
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
        <span className="d-activity d-truncate" role="status" title={activity?.label}>
          {activity?.label}
        </span>
        {reauth && !localReview && (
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
              {localReview ? '로컬 검토판' : '연결됨'}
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
        <button title="계정 및 작업공간" className="d-avatar" onClick={() => setModal('account')}>
          {user.name[0]}
        </button>
      </header>
      <nav className="d-rail" aria-label="작업공간">
        <button className="d-search" title="통합 검색" onClick={() => go('search')}>
          <Search />
          {!mini && (
            <>
              통합 검색 <kbd className="d-end">{modKey}K</kbd>
            </>
          )}
        </button>
        {!mini && <small>작업공간</small>}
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
            <button
              key={v.id}
              title={v.name}
              data-testid={'project-switch-' + v.keyPrefix.toLowerCase()}
              aria-current={p === v.id && !route}
              onClick={() => back(v.id)}
            >
              {mini ? (
                <b>{v.keyPrefix.slice(0, 2)}</b>
              ) : (
                <>
                  {p === v.id ? <FolderOpen /> : <FolderClosed />}
                  <span className="d-truncate">{v.name}</span>
                  <code className="d-end">{v.keyPrefix}</code>
                </>
              )}
            </button>
          ))}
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
            label="작업공간에 추가"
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
                이 PC의 로컬 검토판입니다. 자료는 %APPDATA%\AiboLocalReview에 저장됩니다. 마지막 창을
                닫으면 전용 서버가 종료됩니다.
              </small>
            )}
            <button
              onClick={() =>
                run(() => navigator.clipboard.writeText(user.id), '사용자 ID를 복사했습니다.')
              }
            >
              사용자 ID 복사
            </button>
            <small>작업공간</small>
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
  return (
    <Dialog title="프로젝트 만들기" close={close}>
      <Entry
        label="만들기"
        submit={async (data) => {
          const p = await createProject({
            name: String(data.get('name')).trim(),
            keyPrefix: String(data.get('keyPrefix')).toUpperCase(),
            description: String(data.get('description'))
          })
          done(p.id)
        }}
      >
        <label>
          프로젝트 이름
          <input name="name" required maxLength={200} />
        </label>
        <label>
          이슈 키
          <input
            name="keyPrefix"
            pattern="[a-zA-Z][a-zA-Z0-9]{0,9}"
            required
            placeholder="영문으로 시작하는 1~10자"
            style={{ textTransform: 'uppercase' }}
          />
        </label>
        <label>
          설명
          <textarea name="description" maxLength={10000} />
        </label>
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
          <p>프로젝트마다 보드와 작업 탭이 따로 저장됩니다.</p>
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
createRoot(document.getElementById('root')!).render(<WorkspaceGate shell={Shell} />)
