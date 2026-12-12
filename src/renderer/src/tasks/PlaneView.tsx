import { useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  Cloud,
  Copy,
  LockKeyhole,
  PenLine,
  Plus,
  RefreshCw,
  Search,
  Settings2
} from 'lucide-react'
import { clock, dayOf } from '../../../shared/schedule'
import {
  normalizeTask,
  priorityLabels,
  taskPriorities,
  type PlaneCatalog,
  type PlaneInfo,
  type PlaneItem,
  type PlanePreview,
  type PlaneProject,
  type PlaneResult,
  type PlaneValues,
  type PlaneView as Source,
  type TaskWorkspace
} from '../../../shared/tasks'
import { errorText, ipc, Modal, useAction, useDesk } from '../app'
import { relativeDue } from './model'

const labels = { title: '제목', priority: '우선순위', due: '마감일', state: '상태' }
function nameOf(v: Source, id: string) {
  const state = v.states.find((s) => s.id === id)
  if (!state) return '알 수 없는 상태'
  return v.states.some((s) => s.id !== id && normalizeTask(s.name) === normalizeTask(state.name))
    ? state.name + ' · ' + state.id
    : state.name
}
const valuesOf = (item: PlaneItem): PlaneValues => ({
  title: item.title,
  priority: item.priority,
  state: item.state,
  due: item.due
})
const textOf = (field: keyof PlaneValues, d: PlaneValues, v: Source) =>
  field === 'state'
    ? nameOf(v, d.state)
    : field === 'priority'
      ? priorityLabels[d.priority]
      : d[field] || '없음'

function PlaneEditor({
  view: v,
  space,
  item,
  close,
  done,
  blocked
}: {
  view: Source
  space: TaskWorkspace
  item?: PlaneItem
  close: () => void
  done: (r: PlaneResult) => void
  blocked: () => void
}) {
  const { busy, act } = useAction()
  const [values, set] = useState<PlaneValues>(() =>
    item
      ? valuesOf(item)
      : {
          title: '',
          state: (v.states.find((s) => s.preferred) ?? v.states[0])?.id ?? '',
          priority: 'none'
        }
  )
  const [review, show] = useState<PlanePreview>()
  const [error, fail] = useState('')
  const [locked, lock] = useState(false)
  const [discard, ask] = useState(false)
  const [approved, approve] = useState(false)
  const local = space.tasks.filter((t) => !t.archived)
  const dirty = item
    ? Object.keys(labels).some(
        (field) => item[field as keyof PlaneValues] !== values[field as keyof PlaneValues]
      )
    : !!values.title.trim()
  const change = (fields: Partial<PlaneValues>) => {
    set((x) => ({ ...x, ...fields }))
    ask(false)
    fail('')
  }
  function previous() {
    if (review) void ipc('tasks:planeDiscard', { token: review.token }).catch(() => {})
    show(undefined)
    fail('')
    approve(false)
  }
  function cancel() {
    if (busy) return
    if (review && !locked) previous()
    else if (dirty && !discard && !locked) ask(true)
    else close()
  }
  function prepare() {
    act(async () => {
      try {
        fail('')
        show(
          await ipc<PlanePreview>('tasks:planePreview', { token: v.token, id: item?.id, values })
        )
      } catch (e) {
        fail(errorText(e))
      }
    })
  }
  function send() {
    if (!review || locked || !approved) return
    act(async () => {
      try {
        fail('')
        done(await ipc<PlaneResult>('tasks:planeCommit', { token: review.token, approved: true }))
      } catch (e) {
        fail(errorText(e))
        lock(true)
        blocked()
      }
    })
  }
  const valid = !!values.title.trim() && !!values.state && dirty
  return (
    <Modal
      title={review ? 'Plane 변경 검토' : item ? 'Plane 항목 편집' : 'Plane에 새 항목 만들기'}
      wide
      className="tk-dialog"
      onClose={cancel}
      actions={
        locked ? (
          <button className="subtle" onClick={close}>
            닫기
          </button>
        ) : discard ? (
          <>
            <span className="tk-prompt">작성 중인 내용을 버릴까요?</span>
            <button className="subtle" onClick={() => ask(false)}>
              돌아가기
            </button>
            <button className="primary danger" onClick={close}>
              버리기
            </button>
          </>
        ) : (
          <>
            <button className="subtle" disabled={busy} onClick={cancel}>
              {review ? '돌아가기' : '취소'}
            </button>
            {review ? (
              <button className="primary" disabled={busy || !approved} onClick={send}>
                <Check size={15} />
                {busy ? 'Plane에서 확인 중' : review.before ? '확인하고 변경' : '확인하고 만들기'}
              </button>
            ) : (
              <button className="primary" disabled={busy || !valid} onClick={prepare}>
                보낼 내용 검토
              </button>
            )}
          </>
        )
      }
    >
      <div className="tk-destination">
        <b>
          {v.project.name}
          {item && ' · ' + (item.code || item.id)}
        </b>
        {review ? (
          <code dir="ltr">
            {review.method} {review.url}
          </code>
        ) : (
          <p className="hint">검토한 뒤 직접 승인하면 Plane의 프로젝트에 반영돼요.</p>
        )}
      </div>
      {review ? (
        <>
          <strong>{review.after.title}</strong>
          <div className="tk-changes">
            {review.fields.map((k) => (
              <div key={k}>
                <span>{labels[k]}</span>
                {review.before && <del>{textOf(k, review.before, v)}</del>}
                <b>{textOf(k, review.after, v)}</b>
              </div>
            ))}
          </div>
          {review.before && <p className="hint">조회 당시 마지막 수정 · {review.before.updated}</p>}
          {!locked && (
            <p className="hint">
              위 항목만 한 번 반영합니다. 2분 안에 승인해 주세요. 전송 직전에 대상과 상태를 다시
              확인하고 저장 뒤 결과를 읽어 볼게요.
            </p>
          )}
          {!locked && (
            <label className="tk-permit">
              <input
                type="checkbox"
                checked={approved}
                disabled={busy}
                onChange={(e) => approve(e.target.checked)}
              />
              보낼 프로젝트와 내용을 확인했어요.
            </label>
          )}
        </>
      ) : (
        <div className="fields">
          {!item && local.length > 0 && (
            <div className="full">
              <label>
                로컬 할 일에서 가져오기 · 선택 사항
                <select
                  aria-label="로컬 할 일에서 가져오기"
                  value=""
                  onChange={(e) => {
                    const task = local.find((t) => t.id === e.target.value)
                    if (task) change({ title: task.title, due: task.due, priority: task.priority })
                  }}
                >
                  <option value="">현재 프로젝트의 제목 · 마감일 · 우선순위 복사</option>
                  {local.map((t) => (
                    <option value={t.id} key={t.id}>
                      {t.title}
                      {t.due ? ' · ' + t.due : ''}
                    </option>
                  ))}
                </select>
              </label>
              <p className="hint">
                메모와 체크리스트, 담당 캐릭터는 보내지 않아요. 원본은 이 기기에 그대로 남습니다.
              </p>
            </div>
          )}
          <label className="full">
            제목
            <input
              data-focus
              maxLength={255}
              value={values.title}
              onChange={(e) => change({ title: e.target.value })}
            />
          </label>
          <label>
            상태
            <select
              aria-label="상태"
              value={values.state}
              onChange={(e) => change({ state: e.target.value })}
            >
              {v.states.map((s) => (
                <option value={s.id} key={s.id}>
                  {nameOf(v, s.id)}
                </option>
              ))}
            </select>
          </label>
          <label>
            우선순위
            <select
              aria-label="우선순위"
              value={values.priority}
              onChange={(e) => change({ priority: e.target.value as PlaneValues['priority'] })}
            >
              {taskPriorities.map((p) => (
                <option key={p} value={p}>
                  {priorityLabels[p]}
                </option>
              ))}
            </select>
          </label>
          <label className="full">
            마감일
            <input
              type="date"
              value={values.due ?? ''}
              onChange={(e) => change({ due: e.target.value || undefined })}
            />
          </label>
        </div>
      )}
      {error && (
        <div role="alert" className="error-note">
          {error}
        </div>
      )}
    </Modal>
  )
}

type Copy = (item: PlaneItem, project: PlaneProject, done: boolean) => void

export function PlaneView({ copy, space }: { copy: Copy; space: TaskWorkspace }) {
  const { go, notify, state, now } = useDesk()
  const { act, busy } = useAction()
  const [info, settings] = useState<PlaneInfo>()
  const [error, fail] = useState('')
  const [catalog, fill] = useState<PlaneCatalog>()
  const [project, choose] = useState('')
  const [view, show] = useState<Source>()
  const [editor, edit] = useState<PlaneItem | 'new'>()
  const [query, search] = useState('')
  const [status, filter] = useState('')
  const [stale, invalidate] = useState(false)
  const alive = useRef(false)
  const token = useRef('')
  const c = info?.config
  const zone = state.settings.timezone
  const day = dayOf(now, zone)
  const release = () => {
    if (token.current) void ipc('tasks:planeRelease', { token: token.current }).catch(() => {})
  }
  useEffect(() => {
    alive.current = true
    void ipc<PlaneInfo>('tasks:planeInfo').then(
      (result) => {
        if (alive.current) settings(result)
      },
      (e) => {
        if (alive.current) fail(errorText(e))
      }
    )
    return () => {
      alive.current = false
      release()
    }
  }, [])
  const loadProjects = (more = false) =>
    act(async () => {
      try {
        fail('')
        const next = await ipc<PlaneCatalog>('tasks:planeProjects', {
          config: c?.id,
          more: more ? catalog?.token : undefined
        })
        token.current = next.token
        if (!alive.current) {
          release()
          return
        }
        fill(next)
        show(undefined)
        invalidate(false)
        search('')
        filter('')
        choose(next.projects.find((p) => p.id === project)?.id ?? next.projects[0]?.id ?? '')
      } catch (e) {
        fail(errorText(e))
        invalidate(true)
      }
    })
  const read = (more = false) =>
    act(async () => {
      try {
        fail('')
        const next = await ipc<Source>('tasks:planeRead', {
          catalog: catalog?.token,
          project,
          more: more ? view?.token : undefined
        })
        if (!alive.current) return
        show(next)
        invalidate(false)
        if (!more) {
          search('')
          filter('')
        }
      } catch (e) {
        fail(errorText(e))
        invalidate(true)
      } finally {
        if (!alive.current) release()
      }
    })
  const rows =
    view?.items.filter(
      (item) =>
        (!status || status === item.state) &&
        normalizeTask(item.title + ' ' + item.code).includes(normalizeTask(query))
    ) ?? []
  return (
    <div className="tk-plane">
      <div className="tk-connection">
        <div className="grow">
          <strong>
            <Cloud size={17} /> {c ? c.workspace : 'Plane 프로젝트'}
          </strong>
          <p className="hint" dir="auto">
            {c
              ? c.origin + ' · ' + c.api + (info.ready ? '' : ' · 키 필요')
              : '연결할 서버와 워크스페이스를 설정하세요.'}
          </p>
        </div>
        <span className="tk-rights">
          <LockKeyhole size={13} />
          {c?.allowCreate || c?.allowEdit
            ? ['조회', c.allowCreate && '생성', c.allowEdit && '편집'].filter(Boolean).join(' · ')
            : '읽기 전용'}
        </span>
        <button className="subtle" disabled={busy} onClick={() => go('settings', { tab: 'tasks' })}>
          <Settings2 size={14} />
          연결 설정
        </button>
      </div>
      {error && (
        <p role="alert" className="error-note">
          {error}
        </p>
      )}
      {info && (!c || !info.ready) ? (
        <div className="empty">
          <Cloud size={36} />
          <h3>{c ? 'API 키를 입력해 주세요.' : 'Plane과 함께 작업하기'}</h3>
          <p>
            프로젝트를 불러오고, 필요한 항목을 이 기기에 복사할 수 있어요.
            <br />
            변경은 직접 검토한 뒤 승인한 범위에서만 반영해요.
          </p>
          <button className="primary" onClick={() => go('settings', { tab: 'tasks' })}>
            Plane 설정 열기
          </button>
        </div>
      ) : (
        c &&
        info?.ready && (
          <>
            {!catalog ? (
              <div className="empty">
                <Cloud size={34} />
                <h3>조회할 프로젝트를 골라 보세요.</h3>
                <p>
                  버튼을 누르면 위 주소로 API 키와 워크스페이스 이름을 보내 프로젝트 목록을 읽어요.
                </p>
                <button className="primary" disabled={busy} onClick={() => loadProjects()}>
                  {busy ? '불러오는 중' : '프로젝트 목록 불러오기'}
                </button>
              </div>
            ) : (
              <>
                <div className="tk-source">
                  {!!catalog.projects.length && (
                    <>
                      <select
                        value={project}
                        aria-label="Plane 프로젝트"
                        disabled={busy}
                        onChange={(e) => {
                          choose(e.target.value)
                          show(undefined)
                          fail('')
                        }}
                      >
                        {catalog.projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                            {p.code && ' · ' + p.code}
                          </option>
                        ))}
                      </select>
                      <button className="primary" disabled={busy} onClick={() => read()}>
                        <RefreshCw size={14} />
                        {view ? '항목 새로고침' : '선택한 프로젝트 읽기'}
                      </button>
                    </>
                  )}
                  {catalog.more && (
                    <button className="subtle" disabled={busy} onClick={() => loadProjects(true)}>
                      프로젝트 더 보기
                    </button>
                  )}
                  <button
                    className="icon-button"
                    aria-label="프로젝트 목록 새로고침"
                    title="프로젝트 목록 새로고침"
                    disabled={busy}
                    onClick={() => loadProjects()}
                  >
                    <RefreshCw size={16} />
                  </button>
                </div>
                {!catalog.projects.length && (
                  <p className="empty">읽을 수 있는 프로젝트가 없어요.</p>
                )}
                {busy && (
                  <p role="status" className="hint">
                    Plane에서 읽는 중이에요.
                  </p>
                )}
                {view && (
                  <>
                    {stale && (
                      <p className="error-note">
                        마지막으로 읽은 내용입니다. 변경하기 전에 새로고침해 주세요.
                      </p>
                    )}
                    <div className="tk-source">
                      <label className="tk-query">
                        <Search size={15} />
                        <input
                          type="search"
                          aria-label="읽은 항목 검색"
                          value={query}
                          maxLength={200}
                          onChange={(e) => search(e.target.value)}
                          placeholder="읽은 항목 검색"
                        />
                      </label>
                      <select
                        aria-label="Plane 상태 필터"
                        value={status}
                        onChange={(e) => filter(e.target.value)}
                      >
                        <option value="">모든 상태</option>
                        {view.states.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                      {c.allowCreate && (
                        <button
                          className="subtle"
                          disabled={busy || stale || !view.states.length}
                          onClick={() => edit('new')}
                        >
                          <Plus size={14} />
                          Plane에 추가
                        </button>
                      )}
                    </div>
                    <p className="hint">
                      {clock(view.readAt, zone)}에 조회 · {view.items.length}개 중 {rows.length}개
                      표시{view.more ? ' · 다음 페이지 있음' : ''}
                    </p>
                    <div className="tk-remote-list">
                      {rows.map((t) => {
                        const s = view.states.find((s) => s.id === t.state)
                        const done = s?.group === 'completed' || s?.group === 'cancelled'
                        return (
                          <article key={t.id}>
                            <div className="grow">
                              <div className="tk-info">
                                <small>{t.code || t.id}</small>
                                <span className={done ? 'tk-resolved' : ''}>
                                  {nameOf(view, t.state)}
                                </span>
                                {t.priority !== 'none' && (
                                  <span className={'tk-priority ' + t.priority}>
                                    {priorityLabels[t.priority]}
                                  </span>
                                )}
                                {t.due && (
                                  <span
                                    className={!done && t.due < day ? 'tk-late' : ''}
                                    title={t.due}
                                  >
                                    {relativeDue(t.due, day)}
                                  </span>
                                )}
                              </div>
                              <b>{t.title}</b>
                            </div>
                            <div className="row wrap">
                              <button
                                className="light"
                                disabled={busy || stale}
                                onClick={() => copy(t, view.project, done)}
                              >
                                <Copy size={14} />이 기기에 복사
                              </button>
                              {c.allowEdit && (
                                <button
                                  className="subtle"
                                  disabled={
                                    busy || stale || !s || !t.updated || t.title.length > 255
                                  }
                                  onClick={() => edit(t)}
                                >
                                  <PenLine size={14} />
                                  편집
                                </button>
                              )}
                            </div>
                          </article>
                        )
                      })}
                      {!rows.length && (
                        <p className="empty">
                          {view.items.length
                            ? '조건에 맞는 항목이 없어요.'
                            : '프로젝트에 표시할 항목이 없어요.'}
                        </p>
                      )}
                      {view.more && (
                        <button
                          className="tk-new"
                          disabled={busy || stale}
                          onClick={() => read(true)}
                        >
                          <ChevronDown size={15} />
                          다음 페이지 읽기
                        </button>
                      )}
                    </div>
                    {editor && (
                      <PlaneEditor
                        view={view}
                        space={space}
                        item={editor === 'new' ? undefined : editor}
                        close={() => edit(undefined)}
                        blocked={() => invalidate(true)}
                        done={({ view }) => {
                          show(view)
                          edit(undefined)
                          search('')
                          filter('')
                          notify('Plane에 저장된 내용을 다시 읽어 확인했어요.')
                        }}
                      />
                    )}
                  </>
                )}
              </>
            )}
          </>
        )
      )}
    </div>
  )
}
