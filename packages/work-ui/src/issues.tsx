import { useEffect, useState, useRef, type FormEvent } from 'react'
import { type Issue, type IssueState, StateGroup, Priority } from '@aibo/protocol'
import {
  CircleDashed,
  Circle,
  CircleDot,
  CircleCheck,
  CircleX,
  Plus,
  Columns3,
  List,
  SlidersHorizontal,
  Sparkles,
  X,
  Pencil,
  Trash2
} from 'lucide-react'
import {
  type Props,
  type Work,
  person,
  root,
  stamp,
  useData,
  useWork,
  write,
  Empty,
  Overlay
} from './shared.tsx'

const groups = ['백로그', '예정', '진행 중', '완료', '취소']
const symbols = [CircleDashed, Circle, CircleDot, CircleCheck, CircleX]
const priority = { urgent: '긴급', high: '높음', medium: '보통', low: '낮음', none: '우선순위 없음' }
const kinds = { cycles: '사이클', modules: '모듈', labels: '라벨' }
type Kind = keyof typeof kinds
const names = Object.keys(kinds) as Kind[]
type Item = {
  id: string
  name: string
  color?: string
  startDate?: string
  endDate?: string
  status?: string
  leadId?: string
  description?: string
}
type Library = Record<Kind, Item[]>
type Comment = { id: string; authorId: string; authorType: string; bodyMd: string; createdAt: string }
type Context = { p: Props; w: Work; states: IssueState[] }
function useLibrary({ p, w }: Context, project?: string) {
  const path = project ? w.path + '/projects/' + project + '/' : undefined
  const cycles = useData<Item[]>(p.client, path && path + 'cycles', w.version)
  const modules = useData<Item[]>(p.client, path && path + 'modules', w.version)
  const labels = useData<Item[]>(p.client, path && path + 'labels', w.version)
  return {
    cycles: cycles.data ?? [],
    modules: modules.data ?? [],
    labels: labels.data ?? [],
    loading: !cycles.data || !modules.data || !labels.data,
    error: cycles.error || modules.error || labels.error
  }
}
function options(items: Item[]) {
  return items.map((i) => (
    <option key={i.id} value={i.id}>
      {i.name}
    </option>
  ))
}
function nullable(data: FormData, key: string) {
  return data.get(key) || null
}
function Catalog({ ctx, project, library }: { ctx: Context; project: string; library: Library }) {
  const { p, w } = ctx
  const [kind, setKind] = useState<Kind>('cycles')
  const [id, select] = useState('')
  const item = library[kind].find((i) => i.id === id)
  const path = w.path + '/projects/' + project + '/' + kind
  const [approval, setApproval] = useState('')
  useEffect(() => setApproval(''), [kind, id, project])
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const patch = {
      ...Object.fromEntries(data),
      ...(kind === 'cycles'
        ? { startDate: nullable(data, 'startDate'), endDate: nullable(data, 'endDate') }
        : kind === 'modules'
          ? { leadId: nullable(data, 'leadId') }
          : {})
    }
    void w.run(async () => {
      const saved = await write<Item>(
        p.client,
        path + (item ? '/' + id : ''),
        patch,
        item ? 'PATCH' : 'POST'
      )
      select(saved.id)
      w.reload()
    })
  }
  return (
    <div className="aw-pad">
      <div className="aw-actions">
        {names.map((n) => (
          <button
            key={n}
            aria-pressed={kind === n}
            onClick={() => {
              setKind(n)
              select('')
            }}
          >
            {kinds[n]}
          </button>
        ))}
      </div>
      <select aria-label="관리 항목" value={id} onChange={(e) => select(e.target.value)}>
        <option value="">새 {kinds[kind]}</option>
        {options(library[kind])}
      </select>
      <form key={kind + item?.id} className="aw-form" onSubmit={save}>
        <label>
          이름
          <input name="name" required maxLength={200} defaultValue={item?.name} />
        </label>
        {kind === 'cycles' ? (
          <>
            <label>
              시작일
              <input type="date" name="startDate" defaultValue={item?.startDate ?? ''} />
            </label>
            <label>
              종료일
              <input type="date" name="endDate" defaultValue={item?.endDate ?? ''} />
            </label>
            <label>
              상태
              <input required name="status" defaultValue={item?.status ?? '예정'} />
            </label>
          </>
        ) : kind === 'labels' ? (
          <label>
            색상
            <input type="color" name="color" defaultValue={item?.color ?? '#6f91dc'} />
          </label>
        ) : (
          <>
            <label>
              설명
              <input name="description" defaultValue={item?.description} />
            </label>
            <label>
              리드
              <select name="leadId" defaultValue={item?.leadId ?? ''}>
                <option value="">없음</option>
                {options(w.people)}
              </select>
            </label>
          </>
        )}
        <div className="aw-actions">
          <button className="aw-primary">저장</button>
          {item && (
            <button
              type="button"
              onClick={() =>
                void w.run(async () => {
                  try {
                    await p.client.request(
                      path + '/' + id + (approval ? '?approvalId=' + approval : ''),
                      { method: 'DELETE' }
                    )
                    select('')
                    w.reload()
                  } catch (error) {
                    setApproval((error as { approvalId?: string }).approvalId ?? '')
                    throw error
                  }
                })
              }
            >
              <Trash2 />
              {approval ? '승인 후 삭제' : '삭제 요청'}
            </button>
          )}
        </div>
      </form>
    </div>
  )
}
function Editor({
  ctx,
  row,
  close,
  open
}: {
  ctx: Context
  row?: Issue
  close: () => void
  open: (id: string) => void
}) {
  const { w, p, states } = ctx
  const [project, setProject] = useState(row?.projectId ?? w.scope ?? w.current ?? w.projects[0]?.id)
  const lib = useLibrary(ctx, project)
  const [busy, setBusy] = useState(false)
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const payload = {
      title: data.get('title'),
      descriptionMd: data.get('descriptionMd'),
      priority: data.get('priority'),
      stateId: data.get('stateId') || undefined,
      assigneeId: nullable(data, 'assigneeId'),
      dueDate: nullable(data, 'dueDate'),
      cycleId: nullable(data, 'cycleId'),
      moduleId: nullable(data, 'moduleId'),
      labelIds: data.getAll('labelIds')
    }
    setBusy(true)
    void w
      .run(async () => {
        const saved = await write<Issue>(
          p.client,
          row ? w.path + '/issues/' + row.id : w.path + '/projects/' + project + '/issues',
          payload,
          row ? 'PATCH' : 'POST'
        )
        close()
        open(saved.id)
        w.reload()
      })
      .finally(() => setBusy(false))
  }
  return (
    <Overlay title={row ? row.issueKey + ' 수정' : '새 이슈'} close={close}>
      {w.notice}
      <form className="aw-pad aw-form" onSubmit={submit}>
        {!row && (
          <label>
            프로젝트
            <select required value={project ?? ''} onChange={(e) => setProject(e.target.value)}>
              {options(w.projects)}
            </select>
          </label>
        )}
        <label className="aw-wide">
          제목
          <input
            data-autofocus
            name="title"
            required
            maxLength={200}
            defaultValue={row?.title}
            placeholder="무엇을 해야 하나요?"
          />
        </label>
        <label className="aw-wide">
          설명
          <textarea rows={4} name="descriptionMd" defaultValue={row?.descriptionMd} />
        </label>
        <label>
          상태
          <select key={project + states.length} name="stateId" defaultValue={row?.stateId}>
            {options(states.filter((s) => s.projectId === project))}
          </select>
        </label>
        <label>
          우선순위
          <select name="priority" defaultValue={row?.priority ?? 'none'}>
            {Priority.options.map((k) => (
              <option key={k} value={k}>
                {priority[k]}
              </option>
            ))}
          </select>
        </label>
        <label>
          담당자
          <select key={w.people.length} name="assigneeId" defaultValue={row?.assigneeId ?? ''}>
            <option value="">미지정</option>
            {options(w.people)}
          </select>
        </label>
        <label>
          기한
          <input type="date" name="dueDate" defaultValue={row?.dueDate ?? ''} />
        </label>
        {names.map((k) => (
          <label key={k + project + lib[k].length}>
            {kinds[k]}
            <select
              multiple={k === 'labels'}
              name={k === 'labels' ? 'labelIds' : k === 'cycles' ? 'cycleId' : 'moduleId'}
              defaultValue={
                k === 'labels'
                  ? (row?.labelIds ?? [])
                  : ((k === 'cycles' ? row?.cycleId : row?.moduleId) ?? '')
              }
            >
              {k !== 'labels' && <option value="">없음</option>}
              {options(lib[k])}
            </select>
          </label>
        ))}
        {lib.error && <Empty error />}
        <button
          className="aw-primary aw-wide"
          disabled={
            busy ||
            !project ||
            lib.error ||
            lib.loading ||
            !w.people.length ||
            !states.some((s) => s.projectId === project)
          }
        >
          {row ? '변경사항 저장' : '이슈 생성'}
        </button>
      </form>
    </Overlay>
  )
}
function Status({ ctx, row }: { ctx: Context; row: Issue }) {
  const states = ctx.states.filter((s) => s.projectId === row.projectId)
  const state = states.find((s) => s.id === row.stateId)
  const Icon = symbols[StateGroup.options.indexOf(state?.stateGroup ?? 'backlog')]
  const position = StateGroup.options.indexOf(state?.stateGroup ?? 'backlog')
  const next = states.find((s) => s.stateGroup === StateGroup.options[position >= 3 ? 0 : position + 1])
  return (
    <div className="aw-status">
      <button
        type="button"
        disabled={!next}
        aria-label={row.issueKey + ' ' + next?.name + ' 상태로 전환'}
        title={next?.name + ' 상태로 전환'}
        onClick={() => next && move(ctx, row, next.id)}
      >
        <Icon style={{ color: state?.color }} />
      </button>
      <select
        aria-label={row.issueKey + ' 상태'}
        value={row.stateId}
        onChange={(e) => move(ctx, row, e.target.value)}
      >
        {options(states)}
      </select>
    </div>
  )
}
function move({ w, p }: Context, row: Issue, stateId: string) {
  if (!stateId || stateId === row.stateId) return
  void w.run(async () => {
    await write(p.client, w.path + '/issues/' + row.id, { stateId }, 'PATCH')
    w.reload()
  })
}
function Detail({
  ctx,
  id,
  close,
  edit
}: {
  ctx: Context
  id: string
  close: () => void
  edit: (row: Issue) => void
}) {
  const { p, w } = ctx
  const path = w.path + '/issues/' + id
  const { data: row, error } = useData<Issue>(p.client, path, w.version)
  const lib = useLibrary(ctx, row?.projectId)
  const comments = useData<Comment[]>(p.client, path + '/comments', w.version)
  const [text, set] = useState('')
  const [saving, save] = useState(false)
  const [approval, setApproval] = useState('')
  return (
    <aside className="aw-detail" aria-label="이슈 상세">
      <header className="aw-bar">
        <strong>{row?.issueKey ?? '이슈 상세'}</strong>
        {row && (
          <>
            <Status ctx={ctx} row={row} />
            <button aria-label="이슈 수정" onClick={() => edit(row)}>
              <Pencil />
            </button>
          </>
        )}
        <button aria-label="상세 닫기" onClick={close}>
          <X />
        </button>
      </header>
      {!row ? (
        <Empty loading error={error} />
      ) : (
        <div className="aw-scroll aw-pad">
          <h3 className={p.focusId === id ? 'aw-focus' : ''}>{row.title}</h3>
          <div className="aw-tags">
            <span>{priority[row.priority]}</span>
            <span>{row.assigneeId ? person(w.people, row.assigneeId) : '미지정'}</span>
            {row.dueDate && <span>{row.dueDate}</span>}
            {[
              ...lib.cycles.filter((i) => i.id === row.cycleId),
              ...lib.modules.filter((i) => i.id === row.moduleId),
              ...lib.labels.filter((i) => row.labelIds?.includes(i.id))
            ].map((i) => (
              <span key={i.id} style={{ color: i.color }}>
                {i.name}
              </span>
            ))}
          </div>
          <p>{row.descriptionMd}</p>
          <small>
            {person(w.people, row.reporterId)} 작성 · {stamp(row.createdAt)}
          </small>
          <div className="aw-actions">
            {p.onDelegate && (
              <button onClick={() => p.onDelegate?.(row.issueKey + ' ' + row.title, row.projectId)}>
                <Sparkles />
                아이보에게 위임
              </button>
            )}
            {!p.compact && p.onBoard && (
              <button
                className="aw-board"
                onClick={() =>
                  p.onBoard?.(row.projectId, {
                    refType: 'issue',
                    refId: id,
                    title: row.issueKey + ' ' + row.title,
                    status: ctx.states.find((s) => s.id === row.stateId)?.name
                  })
                }
              >
                보드에 참조 추가
              </button>
            )}
            <button
              onClick={() =>
                void w.run(async () => {
                  try {
                    await p.client.request(path + (approval ? '?approvalId=' + approval : ''), {
                      method: 'DELETE'
                    })
                    close()
                    w.reload()
                  } catch (e) {
                    setApproval((e as { approvalId?: string }).approvalId ?? '')
                    throw e
                  }
                })
              }
            >
              <Trash2 />
              {approval ? '승인 후 삭제' : '삭제 요청'}
            </button>
          </div>
          <h4>댓글 {comments.data?.length}</h4>
          {comments.error && <Empty error />}
          {comments.data?.map((c) => (
            <article key={c.id}>
              <strong>{c.authorType === 'aibo' ? '아이보' : person(w.people, c.authorId)}</strong>{' '}
              <small>{stamp(c.createdAt)}</small>
              <p>{c.bodyMd}</p>
            </article>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              save(true)
              void w
                .run(async () => {
                  await write(p.client, path + '/comments', { bodyMd: text })
                  set('')
                  w.reload()
                })
                .finally(() => save(false))
            }}
          >
            <textarea
              aria-label="댓글"
              placeholder="댓글 작성"
              value={text}
              onChange={(e) => set(e.target.value)}
            />
            <button className="aw-primary" disabled={saving || !text.trim()}>
              댓글 등록
            </button>
          </form>
        </div>
      )}
    </aside>
  )
}
export function IssuesView(p: Props) {
  return <Issues key={p.workspaceId + p.userId} {...p} />
}
function Issues(p: Props) {
  const w = useWork(p)
  const [states, setStates] = useState<IssueState[]>([])
  const [catalogError, catalogFail] = useState(false)
  const [board, setBoard] = useState(false)
  const [open, select] = useState(p.focusId)
  const [editor, edit] = useState<Issue | 'new'>()
  const [manage, setManage] = useState(false)
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [cursor, point] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const projectIds = w.projects
    .filter((x) => !x.archivedAt)
    .map((x) => x.id)
    .join(',')
  useEffect(() => {
    if (!projectIds) return
    let active = true
    Promise.all(
      projectIds
        .split(',')
        .map((id) => p.client.request<IssueState[]>(w.path + '/projects/' + id + '/states'))
    ).then(
      (rows) => {
        if (active) {
          setStates(rows.flat())
          catalogFail(false)
        }
      },
      () => {
        if (active) catalogFail(true)
      }
    )
    return () => {
      active = false
    }
  }, [projectIds, p.client, w.path])
  useEffect(() => {
    select(p.focusId)
  }, [p.focusId])
  useEffect(
    () =>
      p.client.subscribe((e) => {
        if (e.type === 'issue:changed' || e.type === 'ws:ready') w.reload()
      }),
    [p.client, w.reload]
  )
  useEffect(() => {
    setFilters({})
    point(0)
  }, [w.scope])
  const ctx = { p, w, states }
  const project = w.scope ?? w.current ?? w.projects[0]?.id
  const lib = useLibrary(ctx, project)
  const query = new URLSearchParams({ ...filters, ...(w.scope ? { projectId: w.scope } : {}) })
  const { data, error } = useData<Issue[]>(p.client, w.path + '/issues?' + query, w.version)
  const rows = data ?? []
  function filter(key: string, label: string, entries: Item[]) {
    return (
      <select
        key={key}
        aria-label={label + ' 필터'}
        value={filters[key] ?? ''}
        onChange={(e) => {
          const f = { ...filters }
          if (e.target.value) f[key] = e.target.value
          else delete f[key]
          setFilters(f)
          point(0)
        }}
      >
        <option value="">{label} 전체</option>
        {options(entries)}
      </select>
    )
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        editor ||
        manage ||
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229 ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        !list.current?.parentElement?.getClientRects().length ||
        (e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable=true],dialog')
      )
        return
      if (e.key === 'Escape' && open) {
        e.preventDefault()
        e.stopPropagation()
        select(undefined)
      }
      if (e.key === 'c' && project) edit('new')
      if (e.key === 'v') setBoard((v) => !v)
      if (e.key === 'j' || e.key === 'k') {
        const next = Math.max(0, Math.min(rows.length - 1, cursor + (e.key === 'j' ? 1 : -1)))
        point(next)
        list.current.querySelectorAll<HTMLButtonElement>('.aw-open')[next]?.focus()
      }
      if (e.key === 'Enter' && rows[cursor] && !(e.target as HTMLElement)?.closest?.('button,a'))
        select(rows[cursor].id)
    }
    document.addEventListener('keydown', key, true)
    return () => document.removeEventListener('keydown', key, true)
  })
  function render(row: Issue) {
    return (
      <article
        key={row.id}
        className="aw-issue"
        data-selected={open === row.id}
        draggable
        onDragStart={(e) => e.dataTransfer.setData('text/plain', row.id)}
      >
        <Status ctx={ctx} row={row} />
        <button className="aw-open" onClick={() => select(row.id)}>
          <small>{row.issueKey}</small>
          <span>{row.title}</span>
        </button>
        <small data-priority={row.priority}>{priority[row.priority]}</small>
        {row.dueDate && <time>{row.dueDate}</time>}
        {row.assigneeId && (
          <span className="aw-avatar" title={person(w.people, row.assigneeId)}>
            {person(w.people, row.assigneeId)[0]}
          </span>
        )}
      </article>
    )
  }
  return (
    <section className={root(p)} aria-label="이슈">
      <header className="aw-bar">
        <strong>
          이슈 <small>{rows.length}</small>
        </strong>
        {w.toggle}
        <button
          title="보기 전환 (V)"
          aria-label={board ? '목록 보기' : '칸반 보기'}
          onClick={() => setBoard(!board)}
        >
          {board ? <List /> : <Columns3 />}
        </button>
        <button aria-label="사이클, 모듈, 라벨 관리" disabled={!project} onClick={() => setManage(true)}>
          <SlidersHorizontal />
        </button>
        <button
          className="aw-primary"
          title="새 이슈 (C)"
          disabled={!project}
          onClick={() => edit('new')}
        >
          <Plus />새 이슈
        </button>
      </header>
      {!editor && !manage && w.notice}
      <div className="aw-filters">
        {filter(
          'stateGroup',
          '상태',
          StateGroup.options.map((id, i) => ({ id, name: groups[i] }))
        )}
        {filter(
          'priority',
          '우선순위',
          Priority.options.map((id) => ({ id, name: priority[id] }))
        )}
        {filter('assigneeId', '담당자', w.people)}
        {names.map((n, i) => filter(['cycleId', 'moduleId', 'labelId'][i], kinds[n], lib[n]))}
        {!!Object.keys(filters).length && <button onClick={() => setFilters({})}>초기화</button>}
      </div>
      <div className="aw-body">
        <div className={'aw-scroll aw-list' + (board ? ' aw-kanban' : '')} ref={list}>
          {error || catalogError || !data ? (
            <Empty error={error || catalogError} loading />
          ) : board ? (
            StateGroup.options.map((group, i) => {
              const items = rows.filter((r) =>
                states.some((s) => s.id === r.stateId && s.stateGroup === group)
              )
              return (
                <section
                  key={group}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault()
                    const id = e.dataTransfer.getData('text/plain')
                    const row = rows.find((r) => r.id === id)
                    if (row)
                      move(
                        ctx,
                        row,
                        states.find((s) => s.projectId === row.projectId && s.stateGroup === group)
                          ?.id ?? ''
                      )
                  }}
                >
                  <h4>
                    {groups[i]} <small>{items.length}</small>
                  </h4>
                  {items.map(render)}
                </section>
              )
            })
          ) : rows.length ? (
            rows.map(render)
          ) : (
            <Empty>표시할 이슈가 없습니다.</Empty>
          )}
        </div>
        {open && <Detail key={open} ctx={ctx} id={open} close={() => select(undefined)} edit={edit} />}
      </div>
      {editor && (
        <Editor
          ctx={ctx}
          row={editor === 'new' ? undefined : editor}
          close={() => edit(undefined)}
          open={select}
        />
      )}
      {manage && project && (
        <Overlay
          title={w.projects.find((x) => x.id === project)?.name + ' · 항목 관리'}
          close={() => setManage(false)}
        >
          {w.notice}
          <Catalog ctx={ctx} project={project} library={lib} />
        </Overlay>
      )}
    </section>
  )
}
