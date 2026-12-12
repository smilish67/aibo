import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive,
  Bell,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  CodeXml,
  Ellipsis,
  FileDown,
  FolderClosed,
  Globe,
  Maximize2,
  MessageCircle,
  Minus,
  Monitor,
  PanelLeft,
  PenLine,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings2,
  Square,
  SquarePen,
  Timer,
  Trash2,
  UsersRound,
  Volume2,
  VolumeOff,
  WandSparkles,
  X
} from 'lucide-react'
import { History, BookMarked, Sun, Blocks, ListChecks } from 'lucide-react'
import { pageNames, type Page } from '../../shared/guide'
import { Stage, Badge } from './character/Character'
import { useDesk, useOutside, ipc, Loading, labels, fileRef, useClock, secondsLabel } from './app'
import type { Chat as ChatInfo } from '../../shared/domain'
import type { RoomFile } from '../../shared/workroom'
import { between, dayOf, prettyDay } from '../../shared/schedule'
import { Chat } from './chat/Chat'
import { AssistantPane } from './guide/AssistantPane'
import './desktop.css'
const Today = lazy(() => import('./guide/Today'))
const Activity = lazy(() => import('./activity').then((m) => ({ default: m.ActivityView })))
const Knowledge = lazy(() => import('./knowledge').then((m) => ({ default: m.KnowledgeView })))
const Connectors = lazy(() => import('./connectors').then((m) => ({ default: m.ConnectorsView })))
const Tasks = lazy(() => import('./tasks').then((m) => ({ default: m.TasksView })))
const Calendar = lazy(() => import('./calendar/Calendar'))
const Studio = lazy(() => import('./studio/Studio'))
const Team = lazy(() => import('./team/Team'))
const Settings = lazy(() => import('./settings/Settings'))
const Files = lazy(() => import('./workroom/Workspace').then((m) => ({ default: m.Workspace })))
const Browser = lazy(() => import('./surfaces/Browser').then((m) => ({ default: m.Browser })))
const Project = lazy(() => import('./project/Project').then((m) => ({ default: m.Project })))

const win = (kind: string) => void ipc('window:' + kind)
export function Logo() {
  return (
    <span className="brand">
      <svg width="31" height="31" viewBox="0 0 40 40" fill="none" aria-hidden>
        <path
          d="M4 15C2 4 4 1 13 7L16 9Q20 8 24 9L28 6Q37 0 36 14Q43 31 25 35L18 40L17 35Q-3 33 4 15Z"
          fill="var(--red)"
        />
        <path
          d="M11 20Q13 14 17 20M24 20Q27 14 30 20M17 26Q20 29 24 26"
          stroke="white"
          strokeWidth="2.9"
          strokeLinecap="round"
        />
      </svg>
      <b>aibo</b>
    </span>
  )
}
function Controls() {
  return (
    <div className="caption-controls">
      <button aria-label="최소화" onClick={() => win('minimize')}>
        <Minus size={16} />
      </button>
      <button aria-label="창 크기 전환" onClick={() => win('zoom')}>
        <Square size={12} />
      </button>
      <button aria-label="아이보 종료" onClick={() => win('quit')}>
        <X size={16} />
      </button>
    </div>
  )
}
export function ChatActions({ chat, onSelect }: { chat: ChatInfo; onSelect?: () => void }) {
  const { open, run, notify } = useDesk()
  const act = (fn: () => unknown) => {
    onSelect?.()
    run(fn)
  }
  return (
    <>
      <button onClick={() => act(() => ipc('chat:pin', { id: chat.id }))}>
        {chat.pinned ? <PinOff size={15} /> : <Pin size={15} />}
        {chat.pinned ? '고정 해제' : '대화 고정'}
      </button>
      <button
        onClick={() =>
          act(() =>
            open({
              type: 'text',
              title: '대화 이름 바꾸기',
              initial: chat.title,
              onSave: (title) => ipc('chat:rename', { id: chat.id, title })
            })
          )
        }
      >
        <PenLine size={15} />
        이름 바꾸기
      </button>
      <button
        onClick={() =>
          act(async () => {
            if (await ipc('chat:export', chat.id)) notify('대화를 Markdown 파일로 내보냈어요.')
          })
        }
      >
        <FileDown size={15} />
        내보내기
      </button>
      <button onClick={() => act(() => ipc('chat:archive', { id: chat.id }))}>
        <Archive size={15} />
        {chat.archived ? '대화 복원' : '보관하기'}
      </button>
      <hr />
      <button
        className="danger"
        onClick={() =>
          act(() =>
            open({
              type: 'confirm',
              title: '대화를 삭제할까요?',
              body:
                '“' +
                chat.title +
                '”의 메시지는 복구할 수 없어요. 보관함에 저장한 파일과 협업 결과는 남아요.',
              accept: '삭제',
              danger: true,
              onConfirm: () => ipc('chat:delete', { id: chat.id })
            })
          )
        }
      >
        <Trash2 size={15} />
        대화 삭제
      </button>
    </>
  )
}
function ConversationRow({ chat }: { chat: ChatInfo }) {
  const { state, route, activate, run } = useDesk()
  const [show, setShow] = useState(false)
  const pop = useRef<HTMLDivElement>(null)
  const [top, setTop] = useState(0)
  useOutside(pop, () => setShow(false), show)
  return (
    <div
      className={
        'conversation-row ' +
        (state.activeChat === chat.id && route.view === 'chat' ? 'selected' : '')
      }
      ref={pop}
    >
      <button
        className="row-main"
        onClick={() => run(() => activate(chat.owner, chat.id))}
        title={chat.title}
      >
        {chat.pinned ? (
          <Pin size={13} />
        ) : chat.running ? (
          <span className="busy-dot" />
        ) : chat.unread ? (
          <span className="new-dot" />
        ) : null}
        <span className="clip">{chat.title}</span>
      </button>
      <button
        aria-label={chat.title + ' 관리'}
        className="icon-button nav-more"
        onClick={(e) => {
          const b = e.currentTarget.getBoundingClientRect()
          setTop(Math.min(b.bottom, window.innerHeight - 235))
          setShow(!show)
        }}
      >
        <Ellipsis size={16} />
      </button>
      {show && (
        <div className="menu recent-menu" style={{ top }}>
          <ChatActions chat={chat} onSelect={() => setShow(false)} />
        </div>
      )}
    </div>
  )
}
const icons = {
  today: Sun,
  tasks: ListChecks,
  calendar: CalendarDays,
  team: UsersRound,
  files: FolderClosed,
  studio: WandSparkles,
  activity: History,
  knowledge: BookMarked,
  browser: Globe,
  project: CodeXml,
  connectors: Blocks
}
function Sidebar({ compact, toggle }: { compact: boolean; toggle: () => void }) {
  const { go, route, state, who, run, open, newChat, activate } = useDesk()
  const chats = state.chats
    .filter(
      (c) =>
        c.owner === who.id &&
        !c.archived &&
        (c.title !== '새 대화' || c.pinned || c.draft || c.files.length)
    )
    .sort((a, b) => Number(b.pinned) - Number(a.pinned))
  useEffect(() => {
    document
      .querySelector<HTMLElement>('.nav-people button[aria-current=true]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [who.id, compact])
  const pending = state.jobs.filter((j) => j.state === 'review').length
  const nav = state.settings.workspace.nav
  const low: Page[] = ['browser', 'project', 'connectors']
  const place = (id: Page) => {
    const Icon = icons[id],
      name = pageNames[id]
    return (
      <button
        title={name}
        aria-label={name}
        key={id}
        aria-current={route.view === id}
        onClick={() => go(id)}
      >
        <Icon size={18} />
        <span>{name}</span>
        {id === 'team' && pending > 0 && <em>{pending}</em>}
      </button>
    )
  }
  return (
    <aside className={'sidebar ' + (compact ? 'compact' : '')} aria-label="작업실 메뉴">
      <div className="sidebar-head">
        <button title="대화로" className="home-logo" onClick={() => go('chat')}>
          <Logo />
        </button>
        <button
          className="icon-button"
          title={compact ? '메뉴 펼치기' : '메뉴 접기'}
          aria-label="메뉴 전환"
          onClick={toggle}
        >
          <PanelLeft size={18} />
        </button>
      </div>
      <nav>
        <button className="nav-new" title="새 대화 (Ctrl+N)" onClick={() => run(() => newChat())}>
          <SquarePen size={18} />
          <span>새 대화</span>
          <kbd>Ctrl N</kbd>
        </button>
        <button
          title="작업실 검색 (Ctrl+K)"
          aria-label="작업실 검색"
          onClick={() => open({ type: 'find' })}
        >
          <Search size={18} />
          <span>작업실 검색</span>
          <kbd>Ctrl K</kbd>
        </button>
        {nav.filter((id) => !low.includes(id)).map(place)}
      </nav>
      {compact ? (
        <button title="현재 대화" className="compact-back icon-button" onClick={() => go('chat')}>
          <MessageCircle size={18} />
        </button>
      ) : (
        <>
          <div className="recent-heading">
            <button onClick={() => go('studio')}>내 아이보</button>
            <button
              aria-label="캐릭터 만들기"
              className="icon-button"
              onClick={() => go('studio', { tab: 'new' })}
            >
              <Plus size={16} />
            </button>
          </div>
          <div className="nav-people">
            {state.profiles
              .filter((p) => !p.archived)
              .map((p) => (
                <button
                  key={p.id}
                  aria-current={p.id === who.id}
                  onClick={() => run(() => activate(p.id))}
                  title={p.name + ' · ' + p.role}
                >
                  <Badge who={p} size={37} />
                  <span className="clip">{p.name}</span>
                </button>
              ))}
          </div>
          <div className="recent-heading second">
            <button onClick={() => go('chat')}>최근 대화</button>
            <button
              aria-label="모든 대화"
              className="icon-button"
              onClick={() => open({ type: 'search' })}
            >
              <ChevronRight size={15} />
            </button>
          </div>
          <div className="chat-scroll">
            {chats.slice(0, 40).map((c) => (
              <ConversationRow chat={c} key={c.id} />
            ))}
            {!chats.length && <p className="fine">첫 메시지부터 여기에 남아요.</p>}
          </div>
        </>
      )}
      <div className="nav-bottom">
        {nav.filter((id) => low.includes(id)).map(place)}
        <button
          title="설정"
          aria-current={route.view === 'settings'}
          onClick={() => go('settings')}
        >
          <Settings2 size={18} />
          <span>설정</span>
        </button>
      </div>
    </aside>
  )
}
export function CharacterSelect() {
  const { state, who, activate, go, run } = useDesk()
  const ref = useRef<HTMLDivElement>(null)
  const [expanded, set] = useState(false)
  useOutside(ref, () => set(false), expanded)
  return (
    <div ref={ref} className="character-select">
      <button
        className="row"
        title="캐릭터 바꾸기"
        aria-expanded={expanded}
        onClick={() => set(!expanded)}
      >
        <Badge who={who} size={31} />
        <strong className="clip">{who.name}</strong>
        <ChevronDown size={15} />
      </button>
      {expanded && (
        <div className="menu">
          <span className="fine">함께할 캐릭터</span>
          {state.profiles
            .filter((p) => !p.archived)
            .map((p) => (
              <button
                key={p.id}
                aria-current={p.id === who.id}
                onClick={() => {
                  set(false)
                  run(() => activate(p.id))
                }}
              >
                <Badge who={p} size={32} />
                <span className="grow">
                  <b>{p.name}</b>
                  <small>{p.role}</small>
                </span>
                {p.id === who.id && <Check size={16} />}
              </button>
            ))}
          <hr />
          <button
            onClick={() => {
              set(false)
              go('studio', { tab: 'new' })
            }}
          >
            <Plus size={16} />
            캐릭터 만들기
          </button>
        </div>
      )}
    </div>
  )
}
function Topbar({ toggle }: { toggle: () => void }) {
  const { open, state, go, route, run, who, panel, togglePanel } = useDesk()
  const unread = state.alerts.filter((a) => !a.seen).length
  const current = state.chats.find((c) => c.id === state.activeChat)!
  const f = state.focus
  return (
    <header
      className="topbar"
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget) win('zoom')
      }}
    >
      {route.view === 'chat' ? (
        <>
          <CharacterSelect />
          <span className="vdivider" />
          <button
            className="title-chat clip"
            title="대화 이름 바꾸기"
            onClick={() =>
              open({
                type: 'text',
                title: '대화 이름 바꾸기',
                initial: current.title,
                onSave: (title) => ipc('chat:rename', { id: current.id, title })
              })
            }
          >
            {current.title}
          </button>
        </>
      ) : (
        <>
          <button className="back-chat" onClick={() => go('chat')}>
            <MessageCircle size={16} />
            대화
          </button>
          <ChevronRight size={14} />
          <strong className="screen-name">{labels[route.view]}</strong>
        </>
      )}
      <div className="bar-right">
        {route.view !== 'chat' && (
          <button
            className="call-assistant"
            title="아이보와 나란히 대화 (Ctrl+J)"
            aria-label="아이보와 나란히 대화"
            aria-pressed={panel}
            onClick={togglePanel}
          >
            <Badge who={who} size={26} />
            <span className="clip">{who.name} 부르기</span>
          </button>
        )}
        {f && (
          <button className="timer-mini" onClick={() => open({ type: 'focus' })}>
            <Timer size={16} />
            <ClockRead />
          </button>
        )}
        <button
          className="icon-button"
          title="알림"
          aria-label="알림"
          onClick={() => open({ type: 'alerts' })}
        >
          <Bell size={18} />
          {!!unread && <span className="new-dot" />}
        </button>
        <button
          className="icon-button"
          title="캐릭터만 띄우기"
          aria-label="캐릭터만 띄우기"
          onClick={() => run(() => ipc('window:mini'))}
        >
          <Monitor size={18} />
        </button>
        {route.view === 'chat' && (
          <button
            className="icon-button side-toggle"
            title="캐릭터 패널"
            aria-label="캐릭터 패널"
            onClick={toggle}
          >
            <PanelLeft size={18} />
          </button>
        )}
        <Controls />
      </div>
    </header>
  )
}
export function ClockRead() {
  const { state } = useDesk()
  const now = useClock(1000),
    f = state.focus
  return (
    <>
      {f
        ? secondsLabel(f.until, now, f.remaining)
        : String(state.settings.workspace.plan.focus).padStart(2, '0') + ':00'}
    </>
  )
}
export function PetStage({ plain = false }: { plain?: boolean }) {
  const { state, who, motion, mood, react, reaction, speak, level, gestureKey, now } = useDesk()
  const count = useRef(0)
  const pat = () => {
    const time = dayOf(now, state.settings.timezone)
    const agenda = between(state.schedule, time, time, state.settings.timezone).filter(
      (o) => !o.complete && o.end > now
    )
    const choices = [
      '불렀어요? 여기 있어요.',
      agenda.length
        ? '다음 일정은 ' + agenda[0].event.title + '예요.'
        : '지금은 조금 쉬어도 좋겠어요.',
      who.greeting || '함께해서 좋아요.',
      '오늘도 한 걸음씩 가요!',
      '기지개 한 번 켜볼까요?'
    ]
    const n = count.current++ % choices.length
    react((['happy', 'wave', 'happy', 'celebrate', 'surprise'] as const)[n], 3300, choices[n])
    if (who.voice.enabled && who.voice.engine !== 'amadeus' && !state.call && !plain)
      speak(choices[n])
  }
  return (
    <>
      <Stage
        model={who}
        {...{ mood, motion, plain, pat }}
        nonce={gestureKey}
        voiceLevel={level}
        core={state.core}
      />
      {reaction && <span className="pet-bubble">{reaction}</span>}
    </>
  )
}
function Aside() {
  const { state, who, now, open, go, run, notify, stop, speaking } = useDesk()
  const { timezone: zone } = state.settings
  const day = dayOf(now, zone)
  const agenda = useMemo(() => between(state.schedule, day, day, zone), [state.schedule, day, zone])
  const active = agenda.filter((o) => !o.complete && o.end > now)
  const list = (active.length ? active : agenda).slice(0, 3)
  const sound = () =>
    run(async () => {
      if (speaking) stop()
      const enabled = !who.voice.enabled
      await ipc('character:save', {
        id: who.id,
        rev: who.rev,
        profile: { ...who, voice: { ...who.voice, enabled } }
      })
      notify(enabled ? '다음 답변부터 소리 내어 읽어요.' : '자동 읽기를 껐어요.')
    })
  return (
    <div className="side-content">
      <div className="stage-box">
        <PetStage />
      </div>
      <div className="pet-caption">
        <button
          className="pet-title"
          title="캐릭터 설정"
          onClick={() => go('studio', { studioId: who.id })}
        >
          <b className="clip">{who.name}</b>
          <span className="clip">{who.role}</span>
        </button>
        <div className="row">
          <button
            className="icon-button"
            aria-label={who.voice.enabled ? '자동 읽기 끄기' : '자동 읽기 켜기'}
            title="답변 자동 읽기"
            onClick={sound}
          >
            {who.voice.enabled ? <Volume2 size={18} /> : <VolumeOff size={18} />}
          </button>
          <button
            className="icon-button"
            title="모습과 목소리 꾸미기"
            aria-label="모습과 목소리 꾸미기"
            onClick={() => go('studio', { studioId: who.id })}
          >
            <WandSparkles size={17} />
          </button>
        </div>
      </div>
      <section className="side-agenda">
        <div className="between">
          <button className="agenda-link" onClick={() => go('calendar', { day })}>
            오늘 일정 <ChevronRight size={15} />
          </button>
          <button
            className="icon-button"
            title="일정 추가"
            aria-label="일정 추가"
            onClick={() => open({ type: 'event', day })}
          >
            <Plus size={18} />
          </button>
        </div>
        <p className="fine">{prettyDay(day)}</p>
        {list.length ? (
          <div className="mini-list">
            {list.map((o) => (
              <button
                key={o.key}
                onClick={() => open({ type: 'event', day: o.day, event: o.event })}
              >
                <i
                  style={{
                    background: ['#d76e48', '#328778', '#8d75bd', '#487bc2', '#d1952b', '#c35b88'][
                      o.event.color
                    ]
                  }}
                />
                <time>{o.event.allDay ? '종일' : o.time}</time>
                <span className="clip">{o.event.title}</span>
                {o.complete && <Check size={16} />}
              </button>
            ))}
          </div>
        ) : (
          <button className="mini-empty" onClick={() => open({ type: 'event', day })}>
            <CalendarDays size={19} />
            <span>등록된 일정이 없어요.</span>
          </button>
        )}
      </section>
      <button className="side-focus" onClick={() => open({ type: 'focus' })}>
        <span>
          <Timer size={19} />
        </span>
        <strong className="clip">{state.focus?.title ?? '집중 시간'}</strong>
        <em>
          <ClockRead />
        </em>
        <ChevronRight size={15} />
      </button>
    </div>
  )
}

function Canvas() {
  const { state, who, route, notify, insert, go } = useDesk()
  const save = useCallback(
    async (title: string, text: string, ask = false) => {
      if (!who.tools.includes('files')) throw Error('제작소에서 보관함 도구를 켜 주세요.')
      const name =
        (title
          .replace(/[<>:?"*\\/\n\r|]/g, ' ')
          .trim()
          .slice(0, 45) || '참고 자료') + '.md'
      const file = await ipc<RoomFile>('files:create', {
        characterId: who.id,
        name,
        text,
        group: route.view === 'project' ? '코드 발췌' : '참고 자료'
      })
      if (ask) {
        insert({ files: [fileRef(file)] })
        return
      }
      notify('보관함에 ' + file.name + ' 파일을 저장했어요.', {
        label: '대화에 첨부',
        do: () => insert({ files: [fileRef(file)] })
      })
    },
    [who.id, who.tools, route.view, notify, insert]
  )
  const ask = useCallback((title: string, text: string) => save(title, text, true), [save])
  const help = { assistantName: who.name, onAsk: who.tools.includes('files') ? ask : undefined }
  const disabled =
    (!who.tools.includes('files') && ['files', 'project'].includes(route.view)) ||
    (!who.tools.includes('browser') && route.view === 'browser') ||
    (!who.tools.includes('team') && route.view === 'team')
  if (disabled)
    return (
      <div className="empty">
        <h2>{who.name}의 도구가 꺼져 있어요.</h2>
        <p>제작소에서 이 캐릭터가 사용할 도구를 선택할 수 있어요.</p>
        <button
          className="primary"
          onClick={() => go('studio', { studioId: who.id, tab: 'profile' })}
        >
          제작소 열기
        </button>
      </div>
    )
  switch (route.view) {
    case 'today':
      return <Today key={who.id} />
    case 'connectors':
      return who.tools.includes('connectors') ? (
        <Connectors key={who.id} />
      ) : (
        <div className="empty">
          <Blocks size={34} strokeWidth={1.5} />
          <h2>{who.name}와 쓸 외부 도구를 정해 보세요.</h2>
          <p>
            이 캐릭터의 비서 설정에서 외부 도구를 켠 뒤, 믿을 수 있는 MCP 서버를 추가하세요.
            <br />
            목록을 불러오고 실행할 때마다 먼저 전송할 내용을 보여 드려요.
          </p>
          <button className="primary" onClick={() => go('settings', { tab: 'guide' })}>
            비서 설정 열기
          </button>
        </div>
      )
    case 'tasks':
      return <Tasks key={route.seq} />
    case 'knowledge':
      return <Knowledge key={route.seq} />
    case 'activity':
      return <Activity key={route.seq} />
    case 'calendar':
      return <Calendar key={route.seq} />
    case 'team':
      return <Team key={route.seq} />
    case 'settings':
      return <Settings key={route.seq} />
    case 'studio':
      return <Studio key={route.seq} />
    case 'files':
      return (
        <Files
          key={who.id}
          assistantName={who.name}
          organize={route.tab === 'organize'}
          characterId={who.id}
          notify={notify}
          onAttach={(files) => insert({ files: files.map(fileRef) })}
          refresh={state.filesRevision}
        />
      )
    case 'project':
      return (
        <Project key={route.seq} characterId={who.id} notify={notify} onSave={save} {...help} />
      )
    case 'browser':
      return (
        <Browser
          key={route.seq}
          characterId={who.id}
          initialUrl={route.url}
          task={route.task}
          notify={notify}
          onSave={save}
          {...help}
        />
      )
    default:
      return <Chat key={state.activeChat} />
  }
}
export function Desktop() {
  const { route, panel } = useDesk()
  const [compact, setCompact] = useState(() => window.innerWidth <= 1110)
  const [showSide, setSide] = useState(true)
  const [narrow, setNarrow] = useState(() => window.innerWidth < 966)
  useEffect(() => {
    const onResize = () => {
      setNarrow(window.innerWidth < 966)
      if (window.innerWidth < 1000) setCompact(true)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const shown = route.view === 'chat' && showSide && !narrow
  return (
    <div
      className={
        'desktop ' +
        (compact ? 'is-small ' : '') +
        (shown ? 'is-stage' : panel ? 'with-assistant' : '')
      }
    >
      <Sidebar compact={compact} toggle={() => setCompact((v) => !v)} />
      <Topbar
        toggle={() => {
          if (route.view !== 'chat' || narrow) void ipc('window:mini')
          else setSide((v) => !v)
        }}
      />
      <div className="view" data-view={route.view}>
        <Suspense fallback={<Loading />}>
          <Canvas />
        </Suspense>
      </div>
      {route.view !== 'chat' && panel && <AssistantPane />}
      {shown && (
        <aside className="side" aria-label="캐릭터와 오늘 일정">
          <Aside />
        </aside>
      )}
    </div>
  )
}
export function Companion() {
  const { who, state } = useDesk()
  return (
    <div className="companion" onDoubleClick={() => win('restore')}>
      <div className="mini-actions">
        <button aria-label="작업실 열기" onClick={() => win('restore')}>
          <Maximize2 size={16} />
        </button>
        <span className="clip" title="이곳을 끌어 위치를 바꾸세요">
          {who.name}
        </span>
        <button aria-label="아이보 종료" onClick={() => win('quit')}>
          <X size={16} />
        </button>
      </div>
      <div className="mini-stage">
        <PetStage plain />
      </div>
      <button className="mini-chat" onClick={() => win('restore')}>
        {state.focus ? (
          <>
            <Timer size={14} />
            <ClockRead />
          </>
        ) : (
          <>
            <MessageCircle size={14} />
            대화하기
          </>
        )}
      </button>
    </div>
  )
}
