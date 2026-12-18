import { useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  CalendarDays,
  Check,
  Circle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleX,
  Copy,
  Ellipsis,
  ExternalLink,
  Link2,
  Minus,
  Pencil,
  SignalHigh,
  SignalLow,
  SignalMedium,
  TriangleAlert,
  Trash2,
  UserRound,
  Tags
} from 'lucide-react'
import { StateGroup } from '@aibo/protocol'
import { person, stamp, Overlay, type Person } from '../shared.tsx'
import { Alert, Pop, usePlane } from './context.tsx'
import {
  day,
  priorities,
  priorityOptions,
  propNames,
  toggle,
  type Row,
  type Prop,
  type Patch
} from './model.ts'
export const symbols = {
  backlog: CircleDashed,
  unstarted: Circle,
  started: CircleDot,
  completed: CircleCheck,
  cancelled: CircleX
}
export const priorityIcons = {
  urgent: TriangleAlert,
  high: SignalHigh,
  medium: SignalMedium,
  low: SignalLow,
  none: Minus
}
export function Options({ items }: { items: Person[] }) {
  return (
    <>
      {items.map((i) => (
        <option key={i.id} value={i.id}>
          {i.name}
        </option>
      ))}
    </>
  )
}
export function Multi({
  items,
  values,
  onChange
}: {
  items: Person[]
  values: string[]
  onChange: (ids: string[]) => void
}) {
  const [filter, set] = useState('')
  const filtered = items.filter((v) => v.name.toLowerCase().includes(filter.toLowerCase()))
  return (
    <div className="pl-multi">
      {items.length > 6 && (
        <input
          type="search"
          placeholder="검색"
          aria-label="항목 검색"
          value={filter}
          onChange={(e) => set(e.target.value)}
        />
      )}
      {filtered.map((x) => (
        <button
          type="button"
          key={x.id}
          aria-pressed={values.includes(x.id)}
          onClick={() => onChange(toggle(values, x.id))}
        >
          {x.name}
          {values.includes(x.id) && <Check />}
        </button>
      ))}
      {!filtered.length && <small>선택할 항목이 없습니다.</small>}
    </div>
  )
}
export function Property({ row: r, name, detail = false }: { row: Row; name: Prop; detail?: boolean }) {
  const { catalog, library, patch, canWrite, index, open } = usePlane()
  const lib = library(r.projectId)
  const title = r.issueKey + ' ' + propNames[name],
    disabled = !canWrite || !!r.archivedAt
  const states = lib.states,
    state = states.find((s) => s.id === r.stateId)
  const group = state?.stateGroup ?? 'backlog'
  if (name === 'key') return <small>{r.issueKey}</small>
  if (name === 'state') {
    const Icon = symbols[group],
      pos = StateGroup.options.indexOf(group)
    const next = states.find((s) => s.stateGroup === StateGroup.options[pos >= 3 ? 0 : pos + 1])
    return (
      <div className="aw-status">
        {next && !disabled ? (
          <button
            type="button"
            title={next.name + ' 상태로 전환'}
            aria-label={r.issueKey + ' ' + next.name + ' 상태로 전환'}
            onClick={() => void patch(r, { stateId: next.id })}
          >
            <Icon style={{ color: state?.color }} />
          </button>
        ) : (
          <Icon style={{ color: state?.color }} />
        )}
        <select
          aria-label={title}
          value={r.stateId}
          disabled={disabled}
          onChange={(e) => void patch(r, { stateId: e.target.value })}
        >
          <Options items={states} />
        </select>
      </div>
    )
  }
  if (name === 'priority') {
    const Icon = priorityIcons[r.priority]
    return (
      <label className="pl-priority" data-priority={r.priority} title={priorities[r.priority]}>
        <Icon />
        <select
          disabled={disabled}
          aria-label={title}
          value={r.priority}
          onChange={(e) => void patch(r, { priority: e.target.value as Row['priority'] })}
        >
          <Options items={priorityOptions} />
        </select>
      </label>
    )
  }
  if (name === 'createdAt' || name === 'updatedAt') return <small title={title}>{stamp(r[name])}</small>
  if (name === 'reporter') return <small title={title}>{person(catalog.people, r.reporterId)}</small>
  if (name === 'parent') {
    const parent = r.parentId ? index.get(r.parentId) : null
    return parent ? <button onClick={() => open(parent.id)}>{parent.issueKey}</button> : <small>—</small>
  }
  if (name === 'startDate' || name === 'dueDate') {
    const value = r[name]
    const late =
      name === 'dueDate' && value && value < day() && !['completed', 'cancelled'].includes(group)
    return (
      <label className="pl-date" title={title + ' ' + (value ?? '없음')} data-late={!!late}>
        <CalendarDays />
        {value ? (
          <span>{detail ? value : value.slice(5).replace('-', '/')}</span>
        ) : (
          detail && <span>미지정</span>
        )}
        <input
          type="date"
          value={value ?? ''}
          aria-label={title}
          disabled={disabled}
          min={name === 'dueDate' ? (r.startDate ?? undefined) : undefined}
          max={name === 'startDate' ? (r.dueDate ?? undefined) : undefined}
          onChange={(e) => {
            if (e.target.validity.valid) void patch(r, { [name]: e.target.value || null })
          }}
        />
      </label>
    )
  }
  if (name === 'module' || name === 'cycle') {
    if (name === 'module' ? !lib.settings.modules : !lib.settings.cycles) return null
    const field = name === 'module' ? 'moduleId' : 'cycleId'
    return (
      <select
        className="pl-collection"
        title={title}
        disabled={disabled}
        value={r[field] ?? ''}
        aria-label={title}
        onChange={(e) => void patch(r, { [field]: e.target.value || null })}
      >
        <option value="">{propNames[name]} 없음</option>
        <Options items={name === 'module' ? lib.modules : lib.cycles} />
      </select>
    )
  }
  const isLabel = name === 'label',
    items = isLabel ? lib.labels : catalog.people,
    field = isLabel ? 'labelIds' : 'assigneeIds'
  const values = r[field]
  const content = values.length ? (
    <>
      {values.slice(0, detail ? values.length : 2).map((id) => {
        const name = person(items, id)
        return isLabel ? (
          <span key={id} className="pl-tag" title={name}>
            <i style={{ background: lib.labels.find((l) => l.id === id)?.color }} />
            {name}
          </span>
        ) : (
          <span key={id} className={detail ? 'pl-tag' : 'pl-avatar'} title={name}>
            {detail ? name : name.slice(0, 1)}
          </span>
        )
      })}
      {!detail && values.length > 2 && <small>+{values.length - 2}</small>}
    </>
  ) : detail ? (
    <span>{isLabel ? '없음' : '미지정'}</span>
  ) : isLabel ? (
    <Tags />
  ) : (
    <UserRound />
  )
  return disabled || !items.length ? (
    <span className="pl-static">{content}</span>
  ) : (
    <Pop label={title} className="pl-values" trigger={content}>
      {() => <Multi items={items} values={values} onChange={(ids) => void patch(r, { [field]: ids })} />}
    </Pop>
  )
}
export function seed(row: Row): Patch {
  const {
    title,
    descriptionMd,
    priority,
    stateId,
    assigneeIds,
    labelIds,
    startDate,
    dueDate,
    cycleId,
    moduleId,
    parentId,
    relatedIds,
    links
  } = row
  return {
    title,
    descriptionMd,
    priority,
    stateId,
    assigneeIds,
    labelIds,
    startDate,
    dueDate,
    cycleId,
    moduleId,
    parentId,
    relatedIds,
    links
  }
}
export function Actions({ row: r }: { row: Row }) {
  const { edit, open, canWrite, copy, link, patch, setDeleting } = usePlane()
  return (
    <Pop label={r.issueKey + ' 더 보기'} trigger={<Ellipsis />} className="pl-actions">
      {(close) => (
        <>
          <button
            onClick={() => {
              close()
              open(r.id, true)
            }}
          >
            <ExternalLink />
            상세 페이지 열기
          </button>
          <button
            onClick={() => {
              close()
              copy(link(r))
            }}
          >
            <Link2 />
            링크 복사
          </button>
          <button
            onClick={() => {
              close()
              copy(r.issueKey)
            }}
          >
            <Copy />
            식별번호 복사
          </button>
          {canWrite && (
            <>
              {!r.archivedAt && (
                <button
                  onClick={() => {
                    close()
                    edit({ project: r.projectId, seed: seed(r), editId: r.id })
                  }}
                >
                  <Pencil />
                  이슈 수정
                </button>
              )}
              <button
                onClick={() => {
                  close()
                  edit({
                    project: r.projectId,
                    seed: { ...seed(r), title: '사본 · ' + r.title.slice(0, 250) }
                  })
                }}
              >
                <Copy />
                사본 만들기
              </button>
              <button
                onClick={() => {
                  close()
                  void patch(r, { archived: !r.archivedAt })
                }}
              >
                {r.archivedAt ? (
                  <>
                    <ArchiveRestore />
                    복원
                  </>
                ) : (
                  <>
                    <Archive />
                    보관
                  </>
                )}
              </button>
              <button
                className="pl-danger"
                onClick={() => {
                  close()
                  setDeleting(r)
                }}
              >
                <Trash2 />
                삭제 요청
              </button>
            </>
          )}
        </>
      )}
    </Pop>
  )
}
export function DeleteDialog() {
  const { deleting, setDeleting, run, client, path, reload, close, selected, storage } = usePlane()
  const approvalKey = 'aibo.issue.approval.' + storage + deleting?.id
  const [approval, setApproval] = useState(() => sessionStorage.getItem(approvalKey) ?? '')
  if (!deleting) return null
  const dismiss = () => setDeleting(undefined)
  return (
    <Overlay title="이슈 삭제 확인" close={dismiss}>
      <Alert />
      <div className="aw-pad">
        <p>
          {deleting.issueKey} · {deleting.title}
        </p>
        <p>이 이슈와 댓글을 영구 삭제하려면 받은 편지함의 승인이 필요합니다.</p>
        <div className="aw-actions">
          <button onClick={dismiss}>취소</button>
          <button
            className="pl-danger"
            onClick={() =>
              void run(async () => {
                try {
                  await client.request(
                    path + '/issues/' + deleting.id + (approval ? '?approvalId=' + approval : ''),
                    { method: 'DELETE' }
                  )
                  if (selected === deleting.id) close()
                  sessionStorage.removeItem(approvalKey)
                  reload()
                  dismiss()
                } catch (e) {
                  const id = (e as { details?: { approvalId?: string } }).details?.approvalId
                  if (id) sessionStorage.setItem(approvalKey, id)
                  else sessionStorage.removeItem(approvalKey)
                  setApproval(id ?? '')
                  throw e
                }
              })
            }
          >
            {approval ? '승인 후 삭제' : '삭제 요청'}
          </button>
        </div>
      </div>
    </Overlay>
  )
}
