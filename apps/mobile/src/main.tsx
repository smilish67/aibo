import { useState, useRef, useEffect, useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import {
  post,
  ReplyReceipts,
  RequestError,
  WorkspaceGate,
  workspacePath,
  type ShellProps
} from '@aibo/client'
import type { ServerEvent, WorkViewProps } from '@aibo/protocol'
import { IssuesView, ChannelsView, SearchView } from '@aibo/work-ui'
import {
  Boxes,
  ChevronDown,
  FolderOpen,
  MessagesSquare,
  Search,
  Sparkles,
  Plus,
  LogOut,
  Check,
  WifiOff
} from 'lucide-react'
import { Context, Sheet, message, useMobile, useData, type Mobile } from './common'
import { Briefing, Hud, useInbox } from './briefing'
import { Stage, type Reply, type Draft, type Line } from './stage'
import { Apps } from './apps'
import { Board } from './board'
import { Terminal, useTerminalMemory } from './terminal'
import './style.css'

const nav = [
  ['home', '아이보', Sparkles],
  ['work', '업무', MessagesSquare],
  ['apps', '전역 앱', Boxes],
  ['project', '프로젝트', FolderOpen]
] as const
type Page = (typeof nav)[number][0]
type Focus = Extract<ServerEvent, { type: 'aibo:spotlight' }>
type Modal = 'account' | 'brief' | 'search' | null

function Shell(props: ShellProps) {
  const { workspace, projectId, client, selectProject } = props
  const [page, setPage] = useState<Page>('home')
  const [work, setWork] = useState<'issue' | 'thread'>('thread')
  const [terminal, showTerminal] = useState(false)
  const [focus, setFocus] = useState<Focus>()
  const [modal, setModal] = useState<Modal>(null)
  useEffect(() => {
    if (location.hash !== '#google-briefing' || location.search) return
    window.history.replaceState(window.history.state, '', location.pathname)
    setModal('brief')
  }, [])
  const [toast, setToast] = useState('')
  // Session-only state. A delayed response can update only the original project's draft.
  const [drafts, setDrafts] = useState(new Map<string, Draft>())
  const terminals = useTerminalMemory()
  const [selection, setSelection] = useState<{
    projectId: string | null
    issue?: string
    thread?: string
    room?: string
    wide?: boolean
  }>({ projectId })
  function remember(kind: 'issue' | 'thread', id?: string, project = projectId) {
    setSelection((old) => ({
      ...(old.projectId === project ? old : {}),
      projectId: project,
      ...(kind === 'thread' && id ? { room: undefined, wide: undefined } : {}),
      [kind]: id
    }))
  }
  const channel = useRef<string | undefined>(undefined)
  const [preview, setPreview] = useState<{ id: string; heading?: string }>()
  const draft = drafts.get(projectId ?? '')
  function updateDraft(id: string, patch: Partial<Draft>) {
    setDrafts((old) => new Map(old).set(id, { ...old.get(id), ...patch }))
  }
  // A spotlight belongs to the device and action that asked for it.
  // History remains available from other screens without taking them over.
  const foreground = useRef<string | undefined>(undefined)
  function begin() {
    const id = crypto.randomUUID()
    foreground.current = id
    return id
  }
  const voiceTurn = useRef<{ project: string; target?: Focus } | undefined>(undefined)
  useEffect(() => {
    voiceTurn.current = undefined
    foreground.current = undefined
  }, [projectId, modal])
  // Keep only the last few turns in memory, scoped to the signed-in workspace.
  const [history, setHistory] = useState(new Map<string, Line[]>())
  // The first project can arrive via WS before its creation reply. Move the
  // opening conversation only after that request settles. Later projects keep
  // independent drafts. Never send or persist history as project context.
  const first = useRef(projectId)
  const opening = drafts.get('')
  const initialLines = history.get('')
  useEffect(() => {
    if (!projectId) {
      first.current = null
      return
    }
    const target = (first.current ??= projectId)
    if (opening?.busy) return
    if (opening)
      setDrafts((all) => {
        if (all.get('') !== opening) return all
        const next = new Map(all)
        next.delete('')
        const current = all.get(target)
        next.set(target, { ...opening, ...current })
        return next
      })
    if (initialLines)
      setHistory((all) => {
        if (all.get('') !== initialLines) return all
        const next = new Map(all)
        next.delete('')
        next.set(target, [...initialLines, ...(all.get(target) ?? [])].slice(-40))
        return next
      })
  }, [projectId, opening, initialLines])
  const append = useCallback((project: string, line: Line) => {
    setHistory((old) => new Map(old).set(project, [...(old.get(project) ?? []).slice(-39), line]))
    return () =>
      setHistory((old) =>
        new Map(old).set(
          project,
          (old.get(project) ?? []).filter((item) => item !== line)
        )
      )
  }, [])
  const timer = useRef<number>(undefined)
  const notify = useCallback((s: string) => {
    clearTimeout(timer.current)
    setToast(s)
    timer.current = window.setTimeout(() => setToast(''), 3400)
  }, [])
  const pending = useRef(
    new Map<string, { url: string; body: Record<string, unknown>; expires: number }>()
  )
  const recent = useRef(new ReplyReceipts())
  const receive = useCallback(
    (reply: Reply, via: 'ws' | 'http') => {
      const receipt = recent.current.receive(reply.projectId, via, reply)
      if (receipt.duplicate) {
        if (reply.links?.length)
          setHistory((old) =>
            new Map(old).set(
              reply.projectId,
              (old.get(reply.projectId) ?? []).map((line) =>
                line.receipt === receipt.line && !line.links?.length
                  ? { ...line, links: reply.links }
                  : line
              )
            )
          )
        return
      }
      const line: Line = { from: 'aibo', text: reply.text, links: reply.links, receipt: receipt.line }
      append(reply.projectId, line)
    },
    [append]
  )
  function go(next: Page) {
    voiceTurn.current = undefined
    foreground.current = undefined
    setToast('')
    setModal(null)
    setPage(next)
    setFocus(undefined)
    setPreview(undefined)
  }
  function room(id: string, project?: string) {
    if (project && !props.projects.some((p) => p.id === project))
      return notify('프로젝트를 열 수 없어요.')
    if (project) selectProject(project)
    go('work')
    setSelection({ projectId: project ?? projectId, room: id, wide: !project })
    setWork('thread')
  }
  function target(f: Focus) {
    if (!['board', 'issues', 'channels'].includes(f.tabId)) return
    if (f.areaId && f.areaId !== 'main') return
    if (f.projectId && !props.projects.some((p) => p.id === f.projectId)) {
      notify('프로젝트를 열 수 없어요.')
      return
    }
    if (f.channelId && f.tabId === 'channels' && !f.blockId)
      return room(f.channelId, f.projectId || undefined)
    if (f.projectId) selectProject(f.projectId)
    if (f.tabId === 'board') {
      go('project')
      showTerminal(false)
      setFocus(f)
    } else {
      go('work')
      const kind = f.tabId === 'issues' ? 'issue' : 'thread'
      remember(kind, f.blockId, f.projectId || projectId)
      setWork(kind)
    }
  }
  const open: Mobile['open'] = (kind, id, p) =>
    target({
      type: 'aibo:spotlight',
      projectId: p || projectId || '',
      blockId: id || undefined,
      tabId: kind === 'issue' ? 'issues' : kind === 'thread' ? 'channels' : 'board',
      durationMs: 2500
    })
  useEffect(() => {
    const sweep = window.setInterval(() => {
      for (const [id, item] of pending.current)
        if (item.expires <= Date.now()) pending.current.delete(id)
    }, 30000)
    const shortcuts = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'k' &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault()
        setModal('search')
      }
    }
    window.addEventListener('keydown', shortcuts)
    const unsubscribe = client.subscribe((e) => {
      if (e.type === 'aibo:reply' && (!e.areaId || e.areaId === 'main')) receive(e, 'ws')
      if (e.type === 'aibo:spotlight') {
        if (e.requestId) {
          if (e.requestId !== foreground.current || document.hidden) return
          foreground.current = undefined
        }
        if (e.tabId === 'channels' && !e.areaId && (!e.channelId || e.channelId !== channel.current))
          return
        const turn = voiceTurn.current
        if (turn && turn.project === e.projectId) turn.target = e
        else target(e)
      }
      if (e.type === 'auth:notice') notify(e.label)
      if (e.type === 'auth:resolved') {
        const action = pending.current.get(e.id)
        if (!action) return
        pending.current.delete(e.id)
        if (action.expires > Date.now())
          void client.request(action.url, post({ ...action.body, approvalId: e.id })).then(
            () => notify('승인한 작업을 전송했어요.'),
            (error) => notify(message(error))
          )
      }
    })
    return () => {
      unsubscribe()
      clearInterval(sweep)
      window.removeEventListener('keydown', shortcuts)
    }
  }, [client, receive, notify, selectProject, props.projects, projectId])
  useEffect(() => () => clearTimeout(timer.current), [])
  const rememberChannel = useCallback((id?: string) => {
    channel.current = id
  }, [])
  const ctx: Mobile = {
    ...props,
    selectProject: (id) => {
      if (id !== projectId) {
        setFocus(undefined)
        setPreview(undefined)
        setSelection({ projectId: id })
      }
      selectProject(id)
    },
    open,
    room,
    section: (which) => {
      if (which === 'inbox' || which === 'search') setModal(which === 'inbox' ? 'brief' : 'search')
      else if (which === 'apps') go('apps')
      else {
        go('work')
        setSelection({ projectId })
        setWork(which === 'issues' ? 'issue' : 'thread')
      }
    },
    preview: (id, project, heading) => {
      open('board', id, project)
      setPreview({ id, heading })
    },
    notify,
    choose: () => setModal('account'),
    openBrief: () => setModal('brief'),
    edit: (text, blocks) => {
      if (!projectId) return
      go('home')
      if (draft?.text || draft?.file || draft?.busy || draft?.blocks?.length) {
        notify('작성 중인 메시지를 먼저 보내거나 지워 주세요.')
        return
      }
      updateDraft(projectId, { text, blocks, expanded: true, focus: true })
    },
    delegate: async (text, p = projectId ?? undefined) => {
      if (!p) {
        setModal('account')
        return
      }
      selectProject(p)
      go('home')
      const undo = append(p, {
        from: 'me',
        text: /^스레드 위임: [0-9a-f-]{36}$/i.test(text) ? '이 대화에서 후속 작업을 정리해 줘.' : text
      })
      try {
        const result = await client.instruct(p, text, [], undefined, begin())
        if (result.queued) notify('재연결하면 지시를 보낼게요.')
        else receive({ ...result, projectId: p }, 'http')
      } catch (e) {
        undo()
        notify(message(e))
        setDrafts((old) =>
          old.get(p)?.text || old.get(p)?.file || old.get(p)?.busy || old.get(p)?.blocks?.length
            ? old
            : new Map(old).set(p, { text, expanded: true })
        )
      }
    },
    guarded: async (url, body) => {
      try {
        await client.request(url, post(body))
        return true
      } catch (e) {
        if (
          !(e instanceof RequestError) ||
          e.code !== 'approval_required' ||
          typeof e.details.approvalId !== 'string'
        )
          throw e
        pending.current.set(e.details.approvalId, { url, body, expires: Date.now() + 900000 })
        setModal('brief')
        return false
      }
    }
  }
  const workProps: WorkViewProps = {
    client,
    userId: props.user.id,
    workspaceId: workspace.id,
    currentProjectId: projectId ?? undefined,
    compact: true,
    onOpen: open,
    onDelegate: ctx.delegate,
    focusId: selection.projectId === projectId ? selection[work] : undefined
  }
  return (
    <Context.Provider value={ctx}>
      <main className="mobile">
        <Chrome
          page={page}
          go={go}
          modal={modal}
          close={() => setModal(null)}
          search={() => setModal('search')}
          workProps={workProps}
        >
          {page === 'home' && (
            <Stage
              key={projectId}
              covered={modal !== null}
              lines={history.get(projectId ?? '') ?? []}
              line={(from, text, links) => {
                return append(projectId ?? '', { from, text, links })
              }}
              draft={draft ?? {}}
              update={(patch) => {
                updateDraft(projectId ?? '', patch)
              }}
              begin={begin}
              hold={(project) => {
                const turn: { project: string; target?: Focus } = { project }
                voiceTurn.current = turn
                return () => {
                  if (voiceTurn.current !== turn) return
                  voiceTurn.current = undefined
                  if (turn.target && !document.hidden) target(turn.target)
                }
              }}
              receive={(r) => receive(r, 'http')}
            />
          )}
          {page === 'work' && (
            <>
              <div className="switch">
                <button
                  aria-pressed={work === 'thread'}
                  onClick={() => {
                    setWork('thread')
                    setFocus(undefined)
                  }}
                >
                  채널
                </button>
                <button
                  aria-pressed={work === 'issue'}
                  onClick={() => {
                    setWork('issue')
                    setFocus(undefined)
                  }}
                >
                  이슈
                </button>
              </div>
              <div key={projectId} className="fill">
                {work === 'thread' ? (
                  <ChannelsView
                    {...workProps}
                    initialChannelId={selection.projectId === projectId ? selection.room : undefined}
                    workspaceWide={selection.projectId === projectId && selection.wide}
                    onChannelChange={rememberChannel}
                    onFocusChange={(id) => remember('thread', id)}
                  />
                ) : (
                  <IssuesView {...workProps} onFocusChange={(id) => remember('issue', id)} />
                )}
              </div>
            </>
          )}
          {page === 'apps' && <Apps />}
          {page === 'project' && (
            <>
              <div className="switch">
                <button aria-pressed={!terminal} onClick={() => showTerminal(false)}>
                  보드 열람
                </button>
                <button aria-pressed={terminal} onClick={() => showTerminal(true)}>
                  오르카 터미널
                </button>
              </div>
              {!projectId ? (
                <div className="empty">
                  <FolderOpen />
                  <h2>프로젝트를 선택하세요</h2>
                  <button className="primary" onClick={ctx.choose}>
                    프로젝트 관리
                  </button>
                </div>
              ) : terminal ? (
                <Terminal key={projectId} id={projectId} memory={terminals} />
              ) : (
                <Board
                  key={projectId}
                  id={projectId}
                  focus={focus?.projectId === projectId ? focus : undefined}
                  preview={preview}
                />
              )}
            </>
          )}
        </Chrome>
        {toast && (
          <div role="status" className="toast">
            {toast}
          </div>
        )}
      </main>
    </Context.Provider>
  )
}

function Chrome({
  page,
  go,
  modal,
  close,
  search,
  children,
  workProps
}: {
  page: Page
  go: (p: Page) => void
  modal: Modal
  close: () => void
  search: () => void
  children: React.ReactNode
  workProps: WorkViewProps
}) {
  const { workspace, character, projectId, projects, network, queued, choose, openBrief } = useMobile()
  const inbox = useInbox(modal === 'brief')
  const channels = useData<{ unreadCount: number }[]>(workspacePath(workspace.id) + '/channels', [
    'channel:message',
    'channel:changed'
  ])
  const unread = channels.data?.reduce((n, c) => n + c.unreadCount, 0) ?? 0
  const current = projects.find((p) => p.id === projectId)
  const title =
    page === 'home' ? (character?.manifest.displayName ?? '아이보') : nav.find(([id]) => id === page)![1]
  const online = network === 'online'
  return (
    <>
      <header className="mast">
        <div className="brand">
          <Sparkles />
        </div>
        <div className="grow">
          <h1>{title}</h1>
          <span className={online ? 'net' : 'net offline'}>
            {online ? <i /> : <WifiOff size={12} />}
            {online
              ? 'Aibo Core · 연결됨'
              : network === 'connecting'
                ? '연결 중'
                : '오프라인 · 재연결 중'}
            {queued > 0 && ' · 대기 ' + queued}
          </span>
        </div>
        {page === 'work' && (
          <button className="round" aria-label="통합 검색" onClick={search}>
            <Search />
          </button>
        )}
        {page !== 'home' && inbox.count > 0 && (
          <button className="urgent" onClick={openBrief}>
            확인 {inbox.count}
          </button>
        )}
        <button className="project-pill" onClick={choose} aria-label="프로젝트 및 계정">
          <i />
          <span>{current?.name ?? '프로젝트 선택'}</span>
          <ChevronDown />
        </button>
      </header>
      <section className="view">
        {page === 'home' && <Hud count={inbox.count} failed={inbox.failed} calendar={inbox.calendar} />}
        {children}
      </section>
      <nav aria-label="주 메뉴">
        {nav.map(([key, label, Icon]) => {
          const n = key === 'home' ? inbox.count : key === 'work' ? unread : 0
          return (
            <button
              key={key}
              aria-label={label}
              aria-current={page === key ? 'page' : undefined}
              onClick={() => go(key)}
            >
              <Icon />
              {label}
              {n > 0 && <b>{Math.min(99, n)}</b>}
            </button>
          )
        })}
      </nav>
      {modal === 'brief' && (
        <Sheet title="오늘 · 주간 브리핑" close={close}>
          <Briefing inbox={inbox} />
        </Sheet>
      )}
      {modal === 'account' && (
        <Sheet title="프로젝트 및 계정" close={close}>
          <Account close={close} />
        </Sheet>
      )}
      {modal === 'search' && (
        <Sheet title="통합 검색" close={close}>
          <div className="search">
            <SearchView {...workProps} />
          </div>
        </Sheet>
      )}
    </>
  )
}

function Account({ close }: { close: () => void }) {
  const {
    user,
    workspace,
    workspaces,
    projects,
    selectWorkspace,
    selectProject,
    projectId,
    createProject,
    logout
  } = useMobile()
  const [error, show] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <>
      <label>
        작업공간
        <select
          value={workspace.id}
          onChange={(e) => {
            selectWorkspace(e.target.value)
            close()
          }}
        >
          {workspaces.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </label>
      <h3>프로젝트</h3>
      {projects.map((p) => (
        <button
          className="line"
          key={p.id}
          onClick={() => {
            selectProject(p.id)
            close()
          }}
        >
          <small>{p.keyPrefix}</small>
          {p.name}
          {p.id === projectId && <Check />}
        </button>
      ))}
      {workspace.role === 'guest' ? (
        <p className="quiet">게스트는 프로젝트를 열람할 수 있어요.</p>
      ) : (
        <form
          className="card stack"
          onSubmit={async (e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            setBusy(true)
            try {
              await createProject({
                name: String(data.get('name')).trim(),
                keyPrefix:
                  String(data.get('prefix') ?? '')
                    .trim()
                    .toUpperCase() || undefined
              })
              close()
            } catch (e) {
              show(message(e))
            } finally {
              setBusy(false)
            }
          }}
        >
          <h3>새 프로젝트</h3>
          <input
            required
            name="name"
            aria-label="프로젝트 이름"
            placeholder="프로젝트 이름"
            maxLength={200}
          />
          <details>
            <summary>고급 설정</summary>
            <input
              name="prefix"
              pattern="[a-zA-Z][a-zA-Z0-9]{0,9}"
              minLength={1}
              maxLength={10}
              aria-label="이슈 키"
              placeholder="비워 두면 자동으로 정해요"
            />
          </details>
          <button className="primary" disabled={busy}>
            <Plus />
            프로젝트 만들기
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="row">
        <span className="grow">{user.name}</span>
        <button className="soft" onClick={() => void logout().catch((e) => show(message(e)))}>
          <LogOut />
          로그아웃
        </button>
      </div>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<WorkspaceGate shell={Shell} />)
if (import.meta.env.PROD && 'serviceWorker' in navigator)
  void navigator.serviceWorker.register('/mobile/sw.js').catch(() => {})

// iOS overlays the software keyboard even with interactive-widget=resizes-content.
const viewport = window.visualViewport
if (viewport) {
  const fit = () => {
    if (viewport.scale === 1) {
      document.documentElement.style.setProperty('--visible-height', viewport.height + 'px')
      document.documentElement.style.setProperty(
        '--visible-bottom',
        Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) + 'px'
      )
    }
  }
  viewport.addEventListener('resize', fit)
  viewport.addEventListener('scroll', fit)
  fit()
}
