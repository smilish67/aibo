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
  Eye,
  Link2,
  Pencil,
  Trash2,
  UserRound,
  Tags
} from 'lucide-react'
import { StateGroup } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { levels } from './level.tsx'
import { person, stamp, type Person } from '../shared.tsx'
import { Pop, usePlane } from './context.tsx'
import {
  day,
  priorities,
  priorityOptions,
  propNames,
  toggle,
  type Row,
  type Prop,
  type Patch,
  stepOf
} from './model.ts'
export const symbols = {
  backlog: CircleDashed,
  unstarted: Circle,
  started: CircleDot,
  check: Eye,
  completed: CircleCheck,
  cancelled: CircleX
}
export const priorityIcons = levels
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
          placeholder={tr('Search')}
          aria-label={tr('Search items')}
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
      {!filtered.length && <small>{tr('Nothing to choose from.')}</small>}
    </div>
  )
}
export function Property({ row: r, name, detail = false }: { row: Row; name: Prop; detail?: boolean }) {
  const { catalog, library, patch, canWrite, index, open, used } = usePlane()
  const lib = library(r.projectId)
  const title = r.issueKey + ' ' + propNames[name],
    disabled = !canWrite || !!r.archivedAt
  const states = lib.states,
    state = states.find((s) => s.id === r.stateId)
  const group = state?.stateGroup ?? 'backlog'
  if (name === 'key') return <small>{r.issueKey}</small>
  if (name === 'state') {
    const Icon = symbols[state ? stepOf(state) : group],
      pos = StateGroup.options.indexOf(group)
    const next = states.find((s) => s.stateGroup === StateGroup.options[pos >= 3 ? 0 : pos + 1])
    return (
      <div className="aw-status">
        {next && !disabled ? (
          <button
            type="button"
            title={tr('Change to {name}', { name: next.name })}
            aria-label={tr('Change {issueKey} to {name}', { issueKey: r.issueKey, name: next.name })}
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
      <label className="pl-date" title={title + ' ' + (value ?? tr('None'))} data-late={!!late}>
        <CalendarDays />
        {value ? (
          <span>{detail ? value : value.slice(5).replace('-', '/')}</span>
        ) : (
          detail && <span>{tr('Not set')}</span>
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
    if (!used(name, [lib])) return null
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
        <option value="">{tr('No {propNames}', { propNames: propNames[name] })}</option>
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
    <span>{isLabel ? tr('None') : tr('Not set')}</span>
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
  const { edit, open, canWrite, copy, link, patch, removeIssue, moving } = usePlane()
  return (
    <Pop
      label={tr('More for {issueKey}', { issueKey: r.issueKey })}
      trigger={<Ellipsis />}
      className="pl-actions"
    >
      {(close) => (
        <>
          <button
            onClick={() => {
              close()
              open(r.id, true)
            }}
          >
            <ExternalLink />
            {tr('Open as a page')}
          </button>
          <button
            onClick={() => {
              close()
              copy(link(r))
            }}
          >
            <Link2 />
            {tr('Copy link')}
          </button>
          <button
            onClick={() => {
              close()
              copy(r.issueKey)
            }}
          >
            <Copy />
            {tr('Copy number')}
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
                  {tr('Edit issue')}
                </button>
              )}
              <button
                onClick={() => {
                  close()
                  edit({
                    project: r.projectId,
                    seed: { ...seed(r), title: tr('Copy · {title}', { title: r.title.slice(0, 250) }) }
                  })
                }}
              >
                <Copy />
                {tr('Make a copy')}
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
                    {tr('Restore')}
                  </>
                ) : (
                  <>
                    <Archive />
                    {tr('Archive')}
                  </>
                )}
              </button>
              <button
                className="pl-danger"
                disabled={moving.has(r.id)}
                onClick={() => {
                  close()
                  void removeIssue(r)
                }}
              >
                <Trash2 />
                {tr('Delete')}
              </button>
            </>
          )}
        </>
      )}
    </Pop>
  )
}
