import { useEffect, useMemo, useState } from 'react'
import {
  ArrowRight,
  Bell,
  Bookmark,
  Check,
  Clipboard,
  Clock3,
  Download,
  FileText,
  FolderOpen,
  Image,
  Pause,
  Play,
  Presentation,
  ScanText,
  Search as SearchIcon,
  Square,
  Table2
} from 'lucide-react'
import {
  Modal,
  SimpleModal,
  useDesk,
  useAction,
  ipc,
  type Sheet,
  Loading,
  errorText,
  fileRef,
  useClock,
  secondsLabel
} from './app'
import { Badge } from './character/Character'
import { EventEditor } from './calendar/Editor'
import { JobEditor } from './team/JobEditor'
import { dayOf, clock, prettyDay } from '../../shared/schedule'
import type { Message } from '../../shared/domain'
import { hasPublishTable } from '../../shared/publish'
import type { RoomFile, RoomPreview } from '../../shared/workroom'
import './modals.css'
import { SearchAll } from './guide/Links'

function Search({ initial = 'all' }: { initial?: 'all' | 'stars' | 'archive' }) {
  const { state, activate, run, notify } = useDesk()
  const [tab, choose] = useState(initial),
    [q, set] = useState('')
  const [results, fill] = useState<Message[]>([])
  useEffect(() => {
    let mounted = true
    if ((!q && tab !== 'stars') || tab === 'archive') {
      fill([])
      return
    }
    const timer = setTimeout(() => {
      void ipc<Message[]>('chat:search', { query: q, stars: tab === 'stars' })
        .then((list) => {
          if (mounted) fill(list)
        })
        .catch((e) => notify(errorText(e)))
    }, 120)
    return () => {
      clearTimeout(timer)
      mounted = false
    }
  }, [tab, q, notify])
  const rows = state.chats
    .filter(
      (c) =>
        tab !== 'stars' &&
        c.archived === (tab === 'archive') &&
        c.title.toLowerCase().includes(q.toLowerCase())
    )
    .slice(0, 80)
  const items = [
    ...rows.map((chat) => ({ chat, message: undefined as Message | undefined })),
    ...results.map((m) => ({ chat: state.chats.find((c) => c.id === m.chatId), message: m }))
  ]
  return (
    <Modal title="대화 찾기" wide>
      <label className="find-input">
        <SearchIcon size={17} />
        <input
          type="search"
          placeholder="제목이나 대화 내용 검색"
          maxLength={500}
          data-focus
          value={q}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <div className="segment find-tabs">
        {(['all', 'stars', 'archive'] as const).map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => choose(t)}>
            {{ all: '최근 대화', stars: '표시한 메시지', archive: '보관된 대화' }[t]}
          </button>
        ))}
      </div>
      <div className="found-items">
        {!items.length && <div className="empty">표시할 대화가 없어요.</div>}
        {items.map(({ chat, message }) => {
          const p = state.profiles.find((p) => p.id === chat?.owner)
          if (!p || !chat) return null
          return (
            <button
              key={message?.id ?? chat.id}
              onClick={() =>
                run(async () => {
                  if (p.archived) {
                    notify('제작소에서 이 캐릭터를 복원해 주세요.')
                    return
                  }
                  await activate(p.id, chat.id, message ? { message: message.id } : {})
                })
              }
            >
              <Badge who={p} size={34} />
              <span className="grow">
                <b className="clip">{chat.title}</b>
                <span className="clip">
                  {message?.body ??
                    p.name + ' · ' + prettyDay(dayOf(chat.updated, state.settings.timezone), true)}
                </span>
              </span>
              {message?.star ? <Bookmark size={16} /> : <ArrowRight size={15} />}
            </button>
          )
        })}
      </div>
    </Modal>
  )
}
function AlertList() {
  const { state, run, go, open, activate, close, notify } = useDesk()
  return (
    <Modal
      title="알림"
      actions={
        <button className="subtle" onClick={() => run(() => ipc('alert:clear'))}>
          <Check size={15} />
          모두 읽음
        </button>
      }
    >
      {state.alerts.length ? (
        state.alerts.map((a) => (
          <div className={'alert-item ' + (a.seen ? 'seen' : '')} key={a.id}>
            <button
              onClick={() =>
                run(async () => {
                  await ipc('alert:seen', { id: a.id })
                  close()
                  const goal = a.target
                  if (goal.view === 'today' || goal.view === 'tasks') go(goal.view)
                  if (goal.view === 'calendar') go('calendar', { day: goal.day })
                  if (goal.view === 'team') go('team', { jobId: goal.jobId })
                  if (goal.view === 'chat') await activate(a.owner, goal.chatId)
                  if (goal.view === 'focus') open({ type: 'focus' })
                })
              }
            >
              <small>
                {prettyDay(dayOf(a.at, state.settings.timezone))} ·{' '}
                {clock(a.at, state.settings.timezone)}
              </small>
              <b>{a.title}</b>
              <span>{a.body}</span>
            </button>
            {!a.seen && (
              <button
                className="icon-button"
                aria-label="10분 후 다시 알림"
                title="10분 후 다시 알림"
                onClick={() =>
                  run(async () => {
                    await ipc('alert:snooze', { id: a.id, minutes: 10 })
                    close()
                    notify('10분 뒤에 다시 알려드릴게요.')
                  })
                }
              >
                <Clock3 size={15} />
              </button>
            )}
          </div>
        ))
      ) : (
        <div className="empty">
          <Bell size={28} />
          새로운 알림이 없어요.
        </div>
      )}
    </Modal>
  )
}
function Focus() {
  const { state, who, close, run, react } = useDesk()
  const [minutes, set] = useState(state.settings.workspace.plan.focus)
  const [title, setTitle] = useState('')
  const { busy, act } = useAction()
  const f = state.focus,
    zone = state.settings.timezone
  const now = useClock(1000)
  const finished = state.history.filter(
    (h) => h.finished && dayOf(h.finished, zone) === dayOf(now, zone)
  )
  const current = f ? (state.profiles.find((p) => p.id === f.owner) ?? who) : who
  return (
    <Modal
      title="집중 시간"
      actions={
        f ? (
          <>
            <button
              className="subtle"
              onClick={() =>
                run(async () => {
                  await ipc('focus:stop', { id: f.id })
                  close()
                })
              }
            >
              <Square size={14} />
              끝내기
            </button>
            <button
              className="primary"
              onClick={() =>
                run(() =>
                  ipc(f.remaining !== undefined ? 'focus:resume' : 'focus:pause', { id: f.id })
                )
              }
            >
              {f.remaining !== undefined ? (
                <>
                  <Play size={15} />
                  계속하기
                </>
              ) : (
                <>
                  <Pause size={15} />
                  일시 정지
                </>
              )}
            </button>
          </>
        ) : (
          <>
            <button className="subtle" onClick={close}>
              취소
            </button>
            <button
              className="primary"
              disabled={
                !who.tools.includes('focus') ||
                busy ||
                !Number.isInteger(minutes) ||
                minutes < 1 ||
                minutes > 240
              }
              onClick={() =>
                act(async () => {
                  await ipc('focus:start', { owner: who.id, title, minutes })
                  close()
                  react('focus', 1900, '같이 집중해요.')
                })
              }
            >
              <Play size={15} />
              집중 시작
            </button>
          </>
        )
      }
    >
      <div className="focus-face">
        <Badge who={current} size={74} />
        <span>{current.name}와 함께</span>
        <b>
          {f ? secondsLabel(f.until, now, f.remaining) : String(minutes).padStart(2, '0') + ':00'}
        </b>
        {f && <h3>{f.title}</h3>}
      </div>
      {!f && (
        <>
          <label className="field">
            집중할 일
            <input
              data-focus
              value={title}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="예를 들면 책 한 장 읽기"
            />
          </label>
          <div className="row wrap">
            <div className="segment">
              {[5, 15, 25, 50].map((n) => (
                <button key={n} aria-pressed={minutes === n} onClick={() => set(n)}>
                  {n}분
                </button>
              ))}
            </div>
            <input
              aria-label="집중 시간 직접 입력"
              className="grow"
              style={{ minWidth: 70 }}
              type="number"
              min={1}
              max={240}
              value={minutes || ''}
              onChange={(e) => set(+e.target.value)}
            />
            <span>분</span>
          </div>
          {!who.tools.includes('focus') && (
            <p className="error-note">제작소에서 집중 도구를 켜 주세요.</p>
          )}
        </>
      )}
      <p className="hint">
        {state.settings.remindersInFocus
          ? '집중 중에도 알림을 받아요.'
          : '집중하는 동안 알림을 모아 두었다가 끝나면 알려드려요.'}{' '}
        아이보를 닫으면 다음 실행 때 완료 여부를 확인해요.
      </p>
      {!!finished.length && (
        <div className="fine">
          오늘 마친 집중 시간 · {finished.reduce((n, f) => n + f.minutes, 0)}분
        </div>
      )}
    </Modal>
  )
}
function Picker() {
  const { who, insert, notify } = useDesk()
  const [files, set] = useState<RoomFile[]>()
  const [picked, choose] = useState<RoomFile[]>([])
  const [q, query] = useState('')
  useEffect(() => {
    void ipc<RoomFile[]>('files:list', { characterId: who.id })
      .then(set)
      .catch((e) => {
        set([])
        notify(errorText(e))
      })
  }, [who.id])
  return (
    <Modal
      title="보관함에서 첨부"
      actions={
        <button
          className="primary"
          disabled={!picked.length}
          onClick={() => insert({ files: picked.map(fileRef) })}
        >
          {picked.length}개 첨부
        </button>
      }
    >
      <input
        data-focus
        type="search"
        placeholder="파일 찾기"
        value={q}
        onChange={(e) => query(e.target.value)}
      />
      {!files ? (
        <Loading />
      ) : !files.length ? (
        <div className="empty">먼저 파일을 가져와 주세요.</div>
      ) : (
        <div className="found-items">
          {files
            .filter((f) => !f.trashedAt && f.name.toLowerCase().includes(q.toLowerCase()))
            .map((f) => {
              const active = picked.includes(f)
              return (
                <button
                  key={f.id}
                  aria-pressed={active}
                  disabled={!active && picked.length >= 12}
                  onClick={() => choose(active ? picked.filter((x) => x !== f) : [...picked, f])}
                >
                  {f.kind === 'image' ? <Image size={17} /> : <FileText size={17} />}
                  <span className="grow">
                    <b>{f.name}</b>
                    <span>
                      {f.group} · v{f.revision}
                      {!f.canAttach ? ' · 이름만 전달' : ''}
                    </span>
                  </span>
                  {active && <Check size={16} />}
                </button>
              )
            })}
        </div>
      )}
    </Modal>
  )
}

function FileView({ file: f }: Extract<Sheet, { type: 'file' }>) {
  const { who, insert, notify, close, go } = useDesk()
  const { act, busy } = useAction()
  const [error, setError] = useState(''),
    [preview, set] = useState<RoomPreview>(),
    [text, read] = useState('')
  const [partial, setPartial] = useState(false)
  useEffect(() => {
    let alive = true
    ipc<RoomPreview>('files:preview', { ...f, characterId: who.id })
      .then((p) => {
        if (alive) set(p)
      })
      .catch((e) => {
        if (alive) setError(errorText(e))
      })
    return () => {
      alive = false
    }
  }, [f.id, f.revision, who.id])
  const ocr =
    window.aibo.platform === 'win32' && preview?.imageUrl?.match(/^data:image\/(png|jpeg)/)
  return (
    <Modal
      title={f.name}
      wide
      actions={
        <>
          <button className="subtle" onClick={() => go('files')}>
            <FolderOpen size={15} />
            보관함
          </button>
          <div className="grow" />
          {!!ocr && !text && (
            <button
              className="subtle"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  try {
                    const result = await ipc('image:read', { id: f.id, revision: f.revision })
                    read(result.text)
                    setPartial(result.partial)
                    setError('')
                  } catch (e) {
                    setError(errorText(e))
                  }
                })
              }
            >
              <ScanText size={16} />
              {busy ? '글자 읽는 중' : '한국어 글자 읽기'}
            </button>
          )}
          {text ? (
            <button className="primary" onClick={() => insert({ text })}>
              초안에 넣기
            </button>
          ) : (
            <button
              className="primary"
              disabled={!preview || busy}
              onClick={() =>
                act(async () => {
                  const r = await ipc('files:export', { ...f, characterId: who.id })
                  if (!r.canceled) {
                    close()
                    notify('파일을 내보냈어요.')
                  }
                })
              }
            >
              <Download size={16} />
              사본 저장
            </button>
          )}
        </>
      }
    >
      {!preview && !error && <Loading />}
      {preview && (
        <>
          <div className="fine">
            {preview.file.group} · v{f.revision} · {(preview.file.size / 1024).toFixed(1)} KB
          </div>
          {preview.imageUrl && (
            <img src={preview.imageUrl} className="material-view" alt={f.name} />
          )}
          {preview.text && <pre className="material-text">{preview.text}</pre>}
          {preview.warnings.map((msg, i) => (
            <p key={i} className="hint">
              {msg}
            </p>
          ))}
          {text && (
            <label className="field">
              인식한 글자{partial ? ' (일부)' : ''}
              <textarea rows={6} value={text} onChange={(e) => read(e.target.value)} />
            </label>
          )}
        </>
      )}
      {error && <p className="error-note">{error}</p>}
    </Modal>
  )
}
function Publish({ id, markdown, source }: Extract<Sheet, { type: 'publish' }>) {
  const { state, close, notify } = useDesk()
  const [format, choose] = useState('docx')
  const [title, setTitle] = useState(
    () =>
      (source === 'job'
        ? state.jobs.find((j) => j.id === id)?.brief
        : state.chats.find((c) => c.id === state.activeChat)?.title
      )?.slice(0, 65) || '작업 결과'
  )
  const [error, setError] = useState('')
  const { busy, act } = useAction()
  const tables = useMemo(() => hasPublishTable(markdown), [markdown])
  return (
    <Modal
      title="문서로 내보내기"
      actions={
        <>
          <button className="subtle" onClick={close}>
            취소
          </button>
          <button
            className="primary"
            disabled={busy || !title.trim()}
            onClick={() =>
              act(async () => {
                try {
                  if (await ipc('document:export', { id, source, format, title })) {
                    close()
                    notify('문서를 내보냈어요.')
                  }
                } catch (e) {
                  setError(errorText(e))
                }
              })
            }
          >
            <Download size={15} />
            저장 위치 선택
          </button>
        </>
      }
    >
      <label className="field">
        제목
        <input maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <div className="found-items">
        {(
          [
            ['docx', 'Word 문서', FileText],
            ['pptx', 'PowerPoint 슬라이드', Presentation],
            ['xlsx', 'Excel 표', Table2],
            ['md', 'Markdown', Clipboard]
          ] as const
        ).map(([k, name, I]) => (
          <button
            key={k}
            disabled={k === 'xlsx' && !tables}
            aria-pressed={format === k}
            onClick={() => choose(k)}
          >
            <I size={19} />
            <span className="grow">
              <b>{name}</b>
              <span>
                .{k}
                {k === 'xlsx' && !tables ? ' · 표가 있는 결과에서 사용 가능' : ''}
              </span>
            </span>
            {format === k && <Check size={17} />}
          </button>
        ))}
      </div>
      {error && <p className="error-note">{error}</p>}
    </Modal>
  )
}
export function Modals({ sheet }: { sheet: Sheet }) {
  switch (sheet.type) {
    case 'text':
    case 'confirm':
      return <SimpleModal sheet={sheet} />
    case 'find':
      return <SearchAll initial={sheet.query} />
    case 'search':
      return <Search initial={sheet.tab} />
    case 'event':
      return <EventEditor sheet={sheet} />
    case 'job':
      return <JobEditor sheet={sheet} />
    case 'alerts':
      return <AlertList />
    case 'focus':
      return <Focus />
    case 'file':
      return <FileView {...sheet} />
    case 'pick':
      return <Picker />
    case 'publish':
      return <Publish {...sheet} />
  }
}
