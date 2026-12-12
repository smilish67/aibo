import { useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  Archive,
  Cloud,
  Columns3,
  Filter,
  FolderPlus,
  Keyboard,
  List,
  ListChecks,
  Monitor,
  PenLine,
  Plus,
  Search,
  Settings2,
  X
} from 'lucide-react'
import {
  completed,
  priorityLabels,
  taskColors,
  taskPriorities,
  type TaskBoard,
  type TaskItem,
  type TaskWorkspace
} from '../../../shared/tasks'
import { dayOf } from '../../../shared/schedule'
import { Badge } from '../character/Character'
import { errorText, ipc, Loading, useAction, useDesk, useEvents } from '../app'
import { TaskEditor, type EditTask } from './TaskEditor'
import { BoardEditor } from './BoardEditor'
import { Cards } from './Cards'
import { PlaneView } from './PlaneView'
import { editable, initialFilters, localDraft, matchesFilters, ref, type Filters } from './model'
import './tasks.css'

export { TasksSettings } from './Settings'

function Local({
  space: w,
  show,
  edit
}: {
  space: TaskWorkspace
  show: (next: TaskWorkspace) => void
  edit: (value: EditTask) => void
}) {
  const { state, who, now, notify, react } = useDesk()
  const { act, busy } = useAction()
  const b = w.boards.find((b) => b.id === w.board)!
  const day = dayOf(now, state.settings.timezone)
  const [board, manage] = useState<TaskBoard | 'new'>()
  const [archive, toggleArchive] = useState(false)
  const [filters, setFilters] = useState(initialFilters)
  const [expanded, expand] = useState(false)
  const [keyboard, help] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const active = w.tasks.filter((t) => !t.archived)
  const archived = w.tasks.filter((t) => t.archived)
  const done = active.filter((t) => completed(b, t)).length
  const visible = active.filter((t) => matchesFilters(t, b, filters, day))
  const today = active.filter((t) => t.due === day && !completed(b, t)).length
  const late = active.filter((t) => t.due && t.due < day && !completed(b, t)).length
  const count = [filters.assignee, filters.due, filters.priority, filters.onlyOpen].filter(
    Boolean
  ).length
  const filter = (update: Partial<Filters>) => setFilters((x) => ({ ...x, ...update }))
  const reset = () => {
    setFilters(initialFilters)
    expand(false)
    toggleArchive(false)
  }
  const add = (column?: string) => {
    const desired = filters.assignee || who.id
    const d = localDraft(b, desired === '*' ? undefined : desired, '', column)
    if (filters.priority) d.priority = filters.priority as TaskItem['priority']
    if (filters.due === 'today') d.due = day
    edit({ draft: d })
  }
  const choose = (board: string, layout?: TaskWorkspace['layout']) =>
    act(async () => {
      const next = await ipc<TaskWorkspace>('tasks:choose', { board, layout })
      if (board !== w.board) reset()
      show(next)
    })
  const move = (item: TaskItem, to: { column: string; before?: string }) =>
    act(async () => {
      const focus = document.activeElement?.getAttribute('data-ticket') === item.id
      try {
        await ipc('tasks:move', { ...ref(item), ...to })
        if (!completed(b, item) && b.columns.at(-1)!.id === to.column)
          react('celebrate', 2100, '하나 끝냈어요!')
      } finally {
        show(await ipc<TaskWorkspace>('tasks:get', { board: w.board }))
        if (focus)
          requestAnimationFrame(() =>
            document.querySelector<HTMLButtonElement>('[data-ticket="' + item.id + '"]')?.focus()
          )
      }
    })
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        e.isComposing ||
        document.querySelector('dialog[open]')
      )
        return
      if (
        e.target instanceof Element &&
        e.target.closest('input,select,textarea,[contenteditable=true]')
      )
        return
      if (e.key === '/' && !archive) {
        e.preventDefault()
        input.current?.focus()
      }
      if (e.key.toLowerCase() === 'n' && !archive) {
        e.preventDefault()
        add()
      }
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  })
  return (
    <div className="tk-local" style={{ '--tk-color': taskColors[b.color] } as CSSProperties}>
      <div className="tk-project">
        <div className="tk-picker">
          <span className="tk-swatch" />
          <select
            value={w.board}
            disabled={busy}
            aria-label="프로젝트 선택"
            onChange={(e) => choose(e.target.value)}
          >
            {w.boards.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <button
          className="icon-button"
          title="프로젝트 편집"
          aria-label="프로젝트 편집"
          onClick={() => manage(b)}
        >
          <PenLine size={16} />
        </button>
        <button
          className="icon-button"
          title="새 프로젝트"
          aria-label="새 프로젝트"
          onClick={() => manage('new')}
        >
          <FolderPlus size={17} />
        </button>
        <span className="grow" />
        <button
          className="light tk-archived"
          aria-pressed={archive}
          onClick={() => toggleArchive(!archive)}
        >
          <Archive size={15} />
          보관 {archived.length}
        </button>
        <button className="primary" onClick={() => add()}>
          <Plus size={16} />새 할 일
        </button>
      </div>
      {archive ? (
        <div className="tk-archive">
          <div className="between">
            <h3>보관한 할 일</h3>
            <button className="link-button" onClick={() => toggleArchive(false)}>
              프로젝트로 돌아가기
            </button>
          </div>
          {archived.length ? (
            archived.map((t) => (
              <button key={t.id} onClick={() => edit({ original: t, draft: editable(t) })}>
                <span className="clip">{t.title}</span>
                <small>복원 또는 삭제</small>
              </button>
            ))
          ) : (
            <p className="empty">보관한 할 일이 없어요.</p>
          )}
        </div>
      ) : (
        <>
          <div className="tk-overview">
            <Badge who={who} size={44} />
            <div className="grow">
              <strong>
                {!active.length
                  ? '오늘, 어떤 일부터 시작할까요?'
                  : done === active.length
                    ? '이 프로젝트의 할 일을 모두 마쳤어요!'
                    : late
                      ? '마감이 지난 일부터 살펴볼까요?'
                      : today
                        ? '오늘 마감인 일이 ' + today + '개 있어요.'
                        : '남은 할 일은 ' + (active.length - done) + '개예요.'}
              </strong>
              <div className="tk-progress">
                <span>
                  {done} / {active.length} 완료
                </span>
                <progress max={active.length || 1} value={done} />
              </div>
            </div>
            <div className="tk-shortcuts">
              {late > 0 && (
                <button
                  className="tk-late"
                  aria-pressed={filters.due === 'late'}
                  onClick={() => filter({ due: filters.due === 'late' ? '' : 'late' })}
                >
                  기한 지남 {late}
                </button>
              )}
              <button
                aria-pressed={filters.due === 'today'}
                onClick={() => filter({ due: filters.due === 'today' ? '' : 'today' })}
              >
                오늘 마감 {today}
              </button>
            </div>
          </div>
          <div className="tk-bar">
            <label className="tk-query">
              <Search size={16} />
              <input
                ref={input}
                type="search"
                placeholder="제목, 메모, 체크리스트 찾기"
                aria-label="할 일 검색"
                value={filters.text}
                maxLength={200}
                onChange={(e) => filter({ text: e.target.value })}
              />
            </label>
            <button className="subtle" aria-expanded={expanded} onClick={() => expand((v) => !v)}>
              <Filter size={14} />
              필터 {count || ''}
            </button>
            <span className="grow" />
            <div className="segment">
              {(['board', 'list'] as const).map((type, i) => (
                <button
                  key={type}
                  disabled={busy}
                  aria-pressed={w.layout === type}
                  onClick={() => choose(w.board, type)}
                >
                  {i ? <List size={15} /> : <Columns3 size={15} />}
                  {i ? '목록' : '보드'}
                </button>
              ))}
            </div>
            <button
              className="icon-button"
              title="키보드 사용법"
              aria-label="키보드 사용법"
              aria-expanded={keyboard}
              onClick={() => help(!keyboard)}
            >
              <Keyboard size={17} />
            </button>
          </div>
          {keyboard && (
            <div className="tk-help">
              <span>
                <kbd>N</kbd> 새 할 일
              </span>
              <span>
                <kbd>/</kbd> 검색
              </span>
              <span>
                <kbd>Enter</kbd> 편집
              </span>
              <span>
                <kbd>Space</kbd> 완료 전환
              </span>
              <span>
                <kbd>Alt + ← →</kbd> 열 이동
              </span>
              <span>
                <kbd>Alt + ↑ ↓</kbd> 순서 변경
              </span>
            </div>
          )}
          {expanded && (
            <div className="tk-filter">
              <select
                value={filters.assignee}
                aria-label="담당 필터"
                onChange={(e) => filter({ assignee: e.target.value })}
              >
                <option value="">모든 담당자</option>
                <option value="*">미지정</option>
                {state.profiles
                  .filter((p) => !p.archived || active.some((t) => t.assignee === p.id))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.archived ? ' (보관)' : ''}
                    </option>
                  ))}
              </select>
              <select
                value={filters.priority}
                aria-label="우선순위 필터"
                onChange={(e) => filter({ priority: e.target.value })}
              >
                <option value="">모든 우선순위</option>
                {taskPriorities.map((p) => (
                  <option value={p} key={p}>
                    {priorityLabels[p]}
                  </option>
                ))}
              </select>
              <select
                value={filters.due}
                aria-label="마감 필터"
                onChange={(e) => filter({ due: e.target.value })}
              >
                <option value="">모든 마감일</option>
                <option value="late">기한 지남</option>
                <option value="today">오늘 마감</option>
                <option value="week">오늘부터 7일</option>
                <option value="empty">마감 없음</option>
              </select>
              <label>
                <input
                  type="checkbox"
                  checked={filters.onlyOpen}
                  onChange={(e) => filter({ onlyOpen: e.target.checked })}
                />
                미완료만
              </label>
            </div>
          )}
          {(count > 0 || filters.text) && (
            <div className="tk-filter-info">
              <span role="status">{visible.length}개 표시</span>
              <button className="link-button" onClick={reset}>
                <X size={14} />
                검색 및 필터 해제
              </button>
            </div>
          )}
          <Cards
            board={b}
            key={b.id}
            items={visible}
            list={w.layout === 'list'}
            day={day}
            busy={busy}
            edit={(t) => edit({ original: t, draft: editable(t) })}
            add={add}
            move={move}
          />
        </>
      )}
      {board && (
        <BoardEditor
          space={w}
          board={board === 'new' ? undefined : board}
          close={() => manage(undefined)}
          done={(next) => {
            reset()
            manage(undefined)
            show(next)
            notify('프로젝트 변경을 저장했어요.')
          }}
        />
      )}
    </div>
  )
}

export function TasksView() {
  const { route, go, who, notify } = useDesk()
  const [remote, switchTo] = useState(route.tab === 'plane')
  const [w, show] = useState<TaskWorkspace>()
  const [edit, select] = useState<EditTask>()
  const [error, fail] = useState('')
  const [visit, reset] = useState(0)
  const [attempt, retry] = useState(0)
  const updates = useRef(0)
  useEvents((e) => {
    if (e.kind !== 'records' || e.view !== 'tasks' || !w) return
    const turn = ++updates.current
    // Preserve filters, an in-progress edit and the selected board during a panel approval.
    void ipc<TaskWorkspace>('tasks:get', { board: w.board }).then(
      (next) =>
        show((current) =>
          turn === updates.current && current?.board === next.board ? next : current
        ),
      (error) => notify(errorText(error))
    )
  })
  useEffect(() => {
    let alive = true
    const task = route.tab && !['new', 'plane'].includes(route.tab) ? route.tab : undefined
    const init = async () => {
      let space: TaskWorkspace
      try {
        space = await ipc<TaskWorkspace>('tasks:get', { task })
      } catch (e) {
        if (!task) throw e
        space = await ipc<TaskWorkspace>('tasks:get', {})
        if (alive) notify('이 할 일을 찾을 수 없어요.')
      }
      if (!alive) return
      show(space)
      fail('')
      const original = space.tasks.find((t) => t.id === task)
      if (original) select({ original, draft: editable(original) })
      else if (route.task || route.tab === 'new') {
        const b = space.boards.find((b) => b.id === space.board)!
        select({ draft: localDraft(b, who.id, route.task) })
      }
    }
    void init().catch((e) => {
      if (alive) fail(errorText(e))
    })
    return () => {
      alive = false
    }
  }, [route.seq, attempt])
  const saved = (board: string, text: string) => {
    select(undefined)
    switchTo(false)
    notify(text)
    reset((v) => v + 1)
    void ipc<TaskWorkspace>('tasks:choose', { board }).then(show, (e) => fail(errorText(e)))
  }
  return (
    <main className="tk-root">
      <header className="tk-head">
        <h1>
          <ListChecks size={23} />할 일
        </h1>
        <div className="segment">
          <button aria-pressed={!remote} onClick={() => switchTo(false)}>
            <Monitor size={15} />이 기기
          </button>
          <button aria-pressed={remote} onClick={() => switchTo(true)}>
            <Cloud size={15} />
            Plane
          </button>
        </div>
        <button
          className="icon-button"
          onClick={() => go('settings', { tab: 'tasks' })}
          title="할 일과 Plane 설정"
          aria-label="할 일과 Plane 설정"
        >
          <Settings2 size={18} />
        </button>
      </header>
      {error ? (
        <div className="empty">
          <p role="alert" className="error-note">
            {error}
          </p>
          <button className="subtle" onClick={() => retry((n) => n + 1)}>
            다시 불러오기
          </button>
        </div>
      ) : !w ? (
        <Loading />
      ) : remote ? (
        <PlaneView
          space={w}
          copy={(item, project, done) => {
            const b = w.boards.find((b) => b.id === w.board)!
            const d = localDraft(
              b,
              who.id,
              item.title,
              done ? b.columns.at(-1)!.id : b.columns[0].id
            )
            select({
              draft: {
                ...d,
                priority: item.priority,
                due: item.due,
                notes: ['Plane · ' + project.name + ' · ' + (item.code || item.id), d.notes]
                  .filter(Boolean)
                  .join('\n')
              },
              source: 'Plane'
            })
          }}
        />
      ) : (
        <Local key={visit} space={w} show={show} edit={select} />
      )}
      {w && edit && (
        <TaskEditor space={w} edit={edit} close={() => select(undefined)} saved={saved} />
      )}
    </main>
  )
}
