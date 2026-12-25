import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ChevronDown, Pencil, Plus, Search } from 'lucide-react'
import { Along, post, projectPath, type ShellProps } from '@aibo/client'
import type { Issue as IssueData } from '@aibo/protocol'
import { levels, stepOf, useReportMarkdown, type Step } from '@aibo/work-ui'
import { tr } from '@aibo/words'
import { due, Quiet, since, updated, useHost, useRead } from './host'
import { AtWork } from './work'

type State = { id: string; projectId: string; name: string; stateGroup: Group; color: string }
type Group = 'backlog' | 'unstarted' | 'started' | 'completed' | 'cancelled'
type Catalog = {
  projects: { id: string; name: string; keyPrefix: string }[]
  libraries: { id: string; states: State[] }[]
  people: { id: string; name: string }[]
}
const priorities = {
  urgent: tr('Urgent'),
  high: tr('High'),
  medium: tr('Medium'),
  low: tr('Low'),
  none: tr('No priority')
} as const
const rank = Object.keys(priorities)
const groups: [Step, string][] = [
  ['check', tr('Please check')],
  ['started', tr('In progress')],
  ['unstarted', tr('To do')],
  ['backlog', tr('Backlog')],
  ['completed', tr('Done')],
  ['cancelled', tr('Cancel')]
]

export function useIssueData(client: ShellProps['client'], root: string) {
  const list = useRead<IssueData[]>(client, root + '/issues', ['issue:changed'])
  const catalog = useRead<Catalog>(client, root + '/issue-catalog', ['project:changed'])
  const states = new Map(catalog.data?.libraries.flatMap((l) => l.states.map((s) => [s.id, s])))
  return {
    list: list.data,
    catalog: catalog.data,
    states,
    error: list.error ?? catalog.error,
    reload() {
      list.reload()
      catalog.reload()
    }
  }
}
type Data = ReturnType<typeof useIssueData>
const over = (group?: Group) => group === 'completed' || group === 'cancelled'
/** Due by tomorrow, or overdue, and not somebody else's. */
export function dueNow(issue: IssueData, { states }: Pick<Data, 'states'>, me: string) {
  if (!issue.dueDate || over(states.get(issue.stateId)?.stateGroup)) return false
  if (issue.assigneeId && issue.assigneeId !== me) return false
  return due(issue.dueDate).days <= 1
}

/** How far a piece of work is, as a ring that fills. */
function Ring({ state }: { state?: State }) {
  const part = { backlog: 0, unstarted: 0, started: 0.5, completed: 1, cancelled: 1 }[
    state?.stateGroup ?? 'backlog'
  ]
  return (
    <svg className="ring" viewBox="0 0 20 20" aria-hidden="true" style={{ color: state?.color }}>
      <circle cx="10" cy="10" r="8" data-dashed={state?.stateGroup === 'backlog' || undefined} />
      {part === 1 ? (
        <>
          <circle className="full" cx="10" cy="10" r="8" />
          <path
            className="tick"
            d={
              state!.stateGroup === 'completed'
                ? 'm6.500 10.200 2.400 2.400 4.600-5'
                : 'm7.200 7.200 5.600 5.600m0-5.600-5.600 5.600'
            }
          />
        </>
      ) : (
        part > 0 && <circle className="part" cx="10" cy="10" r="4" />
      )}
    </svg>
  )
}

// What is changed here counts at once, and until the PC's own list has caught up with it.
type Ahead = { change: Partial<IssueData>; sent: Promise<IssueData>; known?: string }
const ahead = new Map<string, Ahead>()
const watching = new Set<() => void>()
let turn = 0
const tell = () => {
  turn++
  for (const look of watching) look()
}
const watch = (look: () => void) => {
  watching.add(look)
  return () => void watching.delete(look)
}
function newer(issue: IssueData) {
  const own = ahead.get(issue.id)
  return own && !(own.known && issue.updatedAt >= own.known) ? own : undefined
}
function useCurrent<T extends IssueData | undefined>(issue: T): T {
  useSyncExternalStore(watch, () => turn)
  return issue && { ...issue, ...newer(issue)?.change }
}

/** Changes an issue at once, with a way back. */
function useChange() {
  const { client, root, notify, run } = useHost()
  return (issue: IssueData, change: Partial<IssueData>, done?: string) => {
    const path = root + '/issues/' + encodeURIComponent(issue.id)
    const before = Object.fromEntries(
      Object.keys(change).map((key) => [key, issue[key as keyof IssueData] ?? null])
    )
    async function put(change: Partial<IssueData>) {
      const last = newer(issue)
      // One after the other, or an older change could arrive last.
      const sent = Promise.resolve(last?.sent.catch(() => {})).then(() =>
        client.request<IssueData>(path, updated('PATCH', change))
      )
      const own: Ahead = { change: { ...last?.change, ...change }, sent }
      ahead.set(issue.id, own)
      tell()
      try {
        own.known = (await sent).updatedAt
      } catch (error) {
        if (ahead.get(issue.id) === own) ahead.delete(issue.id)
        tell()
        throw error
      }
    }
    return run(async () => {
      await put(change)
      if (done) notify(done, () => void run(() => put(before)))
    })
  }
}

export function IssueRow({ issue: listed, data }: { issue: IssueData; data: Data }) {
  const { go, workspace } = useHost()
  const issue = useCurrent(listed)
  const change = useChange()
  const state = data.states.get(issue.stateId)
  const done = over(state?.stateGroup)
  const states = [...data.states.values()].filter((s) => s.projectId === issue.projectId)
  const target = states.find((s) => s.stateGroup === (done ? 'unstarted' : 'completed'))
  const date = issue.dueDate && !done ? due(issue.dueDate) : undefined
  const writable = workspace.role !== 'guest'
  const Level = levels[issue.priority]
  return (
    <div className="item" data-done={done || undefined}>
      <button
        className="check"
        aria-label={issue.title + (done ? ' ' + tr('Reopen') : ' ' + tr('Done'))}
        disabled={!target || !writable}
        onClick={() =>
          target &&
          void change(issue, { stateId: target.id }, done ? tr('Reopened.') : tr('Marked as done.'))
        }
      >
        <Ring state={state} />
      </button>
      <button className="item-main" onClick={() => go('issues', { at: 'issue', id: issue.id })}>
        <span>{issue.title}</span>
        <small>
          {issue.issueKey}
          {date && <em data-late={date.days < 0 || undefined}>{date.text}</em>}
          {(issue.priority === 'urgent' || issue.priority === 'high') && (
            <em data-priority={issue.priority}>
              <Level />
              {priorities[issue.priority]}
            </em>
          )}
        </small>
      </button>
    </div>
  )
}

export function Issues() {
  const { client, root, projectId, projects, push } = useHost()
  const data = useIssueData(client, root)
  const [all, everywhere] = useState(false)
  const [query, search] = useState('')
  const many = projects.length > 1
  const mine = data.list?.filter((i) => (all && many) || i.projectId === projectId)
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const found = mine?.filter((i) =>
    words.every((w) => (i.issueKey + ' ' + i.title).toLowerCase().includes(w))
  )
  const read = { data: mine && data.catalog ? mine : undefined, error: data.error, reload: data.reload }
  return (
    <div className="page">
      {many && (
        <div className="pick" role="radiogroup" aria-label={tr('What to show')}>
          {[false, true].map((value) => (
            <button
              key={String(value)}
              role="radio"
              aria-checked={all === value}
              onClick={() => everywhere(value)}
            >
              {value ? tr('All projects') : projects.find((p) => p.id === projectId)?.name}
            </button>
          ))}
        </div>
      )}
      {(mine?.length ?? 0) > 9 && (
        <label className="find">
          <Search />
          <input
            type="search"
            enterKeyHint="search"
            aria-label={tr('Search issues')}
            placeholder={tr('Find')}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
      )}
      <Quiet read={read} empty={mine && !mine.length && tr('No issues yet')}>
        {groups.map(([group, name]) => {
          const rows = found
            ?.filter((i) => {
              const state = data.states.get(i.stateId)
              return state && stepOf(state) === group
            })
            .sort(
              (a, b) =>
                (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9') ||
                rank.indexOf(a.priority) - rank.indexOf(b.priority) ||
                b.updatedAt.localeCompare(a.updatedAt)
            )
          if (!rows?.length) return null
          return (
            <details
              key={group}
              className="group"
              open={(group !== 'completed' && group !== 'cancelled') || !!words.length}
            >
              <summary>
                <h2>{name}</h2>
                <small>{rows.length}</small>
                <ChevronDown />
              </summary>
              {rows.map((i) => (
                <IssueRow key={i.id} issue={i} data={data} />
              ))}
            </details>
          )
        })}
        {found && !found.length && !!mine?.length && (
          <div className="empty">{tr('No matching issues')}</div>
        )}
      </Quiet>
      {!!mine?.length && (
        <button className="more" onClick={() => push({ at: 'all-issues' })}>
          {tr('View as a board')}
        </button>
      )}
    </div>
  )
}

export function NewIssue() {
  const { client, workspace, projectId, run, go } = useHost()
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, set] = useState(false)
  if (workspace.role === 'guest' || !projectId) return null
  return (
    <>
      <button
        className="icon"
        aria-label={tr('Create issue')}
        onClick={() => {
          dialog.current?.showModal()
          dialog.current?.querySelector('textarea')?.focus()
        }}
      >
        <Plus />
      </button>
      <dialog
        ref={dialog}
        className="compose"
        aria-label={tr('Create issue')}
        data-own-touch=""
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const form = e.currentTarget
            const title = String(new FormData(form).get('title')).trim()
            if (!title || busy) return
            set(true)
            void run(async () => {
              const row = await client.request<IssueData>(
                projectPath(workspace.id, projectId) + '/issues',
                post({ title })
              )
              form.reset()
              dialog.current?.close()
              go('issues', { at: 'issue', id: row.id })
            }).finally(() => set(false))
          }}
        >
          <textarea
            name="title"
            rows={2}
            maxLength={255}
            aria-label={tr('Issue title')}
            placeholder={tr('What needs doing?')}
            enterKeyHint="done"
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
              e.preventDefault()
              e.currentTarget.form!.requestSubmit()
            }}
          />
          <button className="main" disabled={busy}>
            {tr('Create')}
          </button>
        </form>
      </dialog>
    </>
  )
}

type Comment = {
  id: string
  authorId: string
  authorType: 'user' | 'aibo'
  bodyMd: string
  createdAt: string
}
const Words = ({ source, tick }: { source: string; tick?: (next: string) => void }) => (
  <div className="md">{useReportMarkdown(source, undefined, tick).content}</div>
)

export function Issue({ id }: { id: string }) {
  const { client, root, about, say, go, run, user, character, workspace } = useHost()
  const path = root + '/issues/' + encodeURIComponent(id)
  const issue = useRead<IssueData>(client, path, ['issue:changed'])
  const comments = useRead<Comment[]>(client, path + '/comments', ['issue:changed'])
  const catalog = useRead<Catalog>(client, root + '/issue-catalog')
  const change = useChange()
  const [writing, write] = useState(false)
  const [remarking, remark] = useState(false)
  const i = useCurrent(issue.data)
  const key = i?.issueKey
  useEffect(() => {
    if (!key) return
    about({ label: key, subject: { kind: 'issue', id } })
    return () => about(undefined)
  }, [about, id, key])
  if (!i) return <Quiet read={issue} />
  const states = catalog.data?.libraries.find((l) => l.id === i.projectId)?.states ?? []
  const state = states.find((s) => s.id === i.stateId)
  const date = i.dueDate ? due(i.dueDate) : undefined
  const writable = workspace.role !== 'guest'
  const Level = levels[i.priority]
  const name = character?.manifest.displayName ?? tr('Aibo')
  const people = new Map(catalog.data?.people.map((p) => [p.id, p.name]))
  const save = (patch: Partial<IssueData>) => void change(i, patch).then(issue.reload)
  return (
    <article className="page issue">
      <small className="key">{key}</small>
      <div className="titled">
        <textarea
          key={i.title}
          className="title"
          aria-label={tr('Issue title')}
          defaultValue={i.title}
          rows={1}
          maxLength={255}
          readOnly={!writable}
          enterKeyHint="done"
          ref={(el) => {
            if (!el) return
            el.style.height = 'auto'
            el.style.height = el.scrollHeight + 'px'
          }}
          onInput={(e) => {
            e.currentTarget.style.height = 'auto'
            e.currentTarget.style.height = e.currentTarget.scrollHeight + 'px'
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
            e.preventDefault()
            e.currentTarget.blur()
          }}
          onBlur={(e) => {
            const title = e.target.value.replace(/\s+/gu, ' ').trim()
            if (!title) e.target.value = i.title
            else if (title !== i.title) save({ title })
          }}
        />
        <Along id={id} project={i.projectId} />
      </div>
      <div className="facts">
        <label>
          <Ring state={state} />
          <span>{state?.name ?? tr('Status')}</span>
          <select
            aria-label={tr('Status')}
            value={i.stateId}
            disabled={!writable}
            onChange={(e) => save({ stateId: e.target.value })}
          >
            {states.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <Level data-priority={i.priority} />
          <span>{i.priority === 'none' ? tr('Priority') : priorities[i.priority]}</span>
          <select
            aria-label={tr('Priority')}
            value={i.priority}
            disabled={!writable}
            onChange={(e) => save({ priority: e.target.value as IssueData['priority'] })}
          >
            {rank.map((p) => (
              <option key={p} value={p}>
                {priorities[p as keyof typeof priorities]}
              </option>
            ))}
          </select>
        </label>
        <label data-late={(date && date.days < 0 && !over(state?.stateGroup)) || undefined}>
          <span>{date ? date.until : tr('Due date')}</span>
          <input
            type="date"
            aria-label={tr('Due date')}
            value={i.dueDate ?? ''}
            disabled={!writable}
            onChange={(e) => save({ dueDate: e.target.value || null })}
          />
        </label>
      </div>
      <AtWork issue={id} />
      {writable && !over(state?.stateGroup) && (
        <button
          className="main hers"
          onClick={() => {
            say(tr('Take this issue and get it done'), { label: key!, subject: { kind: 'issue', id } })
            go('aibo')
          }}
        >
          {tr('Give it to {name}', { name })}
        </button>
      )}
      {writing ? (
        <form
          className="note"
          onSubmit={(e) => {
            e.preventDefault()
            const descriptionMd = String(new FormData(e.currentTarget).get('text'))
            write(false)
            if (descriptionMd !== i.descriptionMd) save({ descriptionMd })
          }}
        >
          <textarea
            name="text"
            aria-label={tr('Description')}
            rows={8}
            autoFocus
            defaultValue={i.descriptionMd}
          />
          <div>
            <button type="button" className="soft" onClick={() => write(false)}>
              {tr('Cancel')}
            </button>
            <button className="main">{tr('Save')}</button>
          </div>
        </form>
      ) : i.descriptionMd ? (
        <section className="told">
          <Words
            source={i.descriptionMd}
            tick={writable ? (descriptionMd) => save({ descriptionMd }) : undefined}
          />
          {writable && (
            <button className="soft" onClick={() => write(true)}>
              <Pencil /> {tr('Edit the description')}
            </button>
          )}
        </section>
      ) : (
        writable && (
          <button className="blank" onClick={() => write(true)}>
            {tr('Write a description')}
          </button>
        )
      )}
      <section className="remarks">
        {!!comments.data?.length && <h2>{tr('Comments')}</h2>}
        {comments.data?.map((c) => (
          <div key={c.id} data-aibo={c.authorType === 'aibo' || undefined}>
            <small>
              <b>{c.authorType === 'aibo' ? name : (people.get(c.authorId) ?? user.name)}</b>{' '}
              {since(c.createdAt)}
            </small>
            <Words source={c.bodyMd} />
          </div>
        ))}
        {writable &&
          (remarking ? (
            <form
              className="note"
              onSubmit={(e) => {
                e.preventDefault()
                const bodyMd = String(new FormData(e.currentTarget).get('text')).trim()
                if (!bodyMd) return remark(false)
                void run(async () => {
                  await client.request(
                    path + '/comments',
                    post({ bodyMd, clientCommentId: crypto.randomUUID() })
                  )
                  remark(false)
                  comments.reload()
                })
              }}
            >
              <textarea name="text" aria-label={tr('Comments')} rows={3} autoFocus />
              <div>
                <button type="button" className="soft" onClick={() => remark(false)}>
                  {tr('Cancel')}
                </button>
                <button className="main">{tr('Post')}</button>
              </div>
            </form>
          ) : (
            <button className="blank" onClick={() => remark(true)}>
              {tr('Write a comment')}
            </button>
          ))}
      </section>
    </article>
  )
}
