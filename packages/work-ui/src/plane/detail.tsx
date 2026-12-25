/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 * Adapted by Aibo contributors on 2026-12-18. Scoped peek modes, Core autosave and subscription, merged activity and comment history.
 * 2026-12-20 Aibo contributors: share pending edits and recover failed comments and file links. Track the open issue’s project for the assistant.
 * 2026-12-21 Aibo contributors: preserve keyboard focus while recovering a failed deletion.
 * 2026-12-24 Aibo contributors: a place below the title for who is at the issue.
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/peek-overview/view.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/peek-overview/header.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/title-input.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-detail/main-content.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-detail/subscription.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-detail/issue-activity/root.tsx
 */
import { useState, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import {
  Bell,
  BellRing,
  ArrowDownUp,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Link2,
  Maximize2,
  MessagesSquare,
  Paperclip,
  PanelRight,
  Plus,
  Sparkles,
  Square,
  X
} from 'lucide-react'
import type { AiboClient } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { rich } from '@aibo/words/react'
import { person, stamp, useData, write } from '../shared.tsx'
import { WebLink } from '../web-link.tsx'
import { Pop, usePlane, type Transfer } from './context.tsx'
import { checkpoint, recover } from './recovery.ts'
import { useTextSave } from './text-save.ts'
import { BodyInput, Markdown } from './markdown.tsx'
import { Actions, Property, Options } from './properties.tsx'
import {
  keys,
  priorities,
  propNames,
  useStored,
  read,
  persist,
  validTitle,
  type Row,
  type Prop
} from './model.ts'

type Comment = { id: string; createdAt: string; authorId: string; authorType: string; bodyMd: string }
type Activity = {
  id: string
  createdAt: string
  actorId: string
  changes: Record<string, true | [unknown, unknown]>
}
const changes: Record<string, string> = {
  created: tr('Create issue§form'),
  title: tr('Title'),
  descriptionMd: tr('Description'),
  assigneeIds: tr('Assignees'),
  stateId: tr('Status'),
  priority: tr('Priority'),
  dueDate: tr('Due date'),
  startDate: tr('Start date'),
  moduleId: tr('Module'),
  cycleId: tr('Cycle'),
  labelIds: tr('Labels'),
  parentId: tr('Parent issue'),
  archivedAt: tr('Archive'),
  links: tr('Links'),
  attachments: tr('Attachments'),
  relatedIds: tr('Related issues'),
  sortOrder: tr('Order')
}
function Change({ item, row }: { item: Activity; row: Row }) {
  const { library, catalog, index } = usePlane()
  const lib = library(row.projectId)
  function describe(v: unknown): string {
    if (Array.isArray(v)) return v.map(describe).join(', ') || tr('None')
    if (typeof v === 'number') return String(v)
    if (!v || typeof v !== 'string') return tr('None')
    return (
      [...catalog.people, ...lib.states, ...lib.cycles, ...lib.modules, ...lib.labels].find(
        (e) => e.id === v
      )?.name ??
      index.get(v)?.issueKey ??
      priorities[v as keyof typeof priorities] ??
      (v.length > 25 ? tr('Deleted item') : v)
    )
  }
  return (
    <article className="pl-change">
      <small>
        {person(catalog.people, item.actorId)} · {stamp(item.createdAt)}
      </small>
      {Object.entries(item.changes).map(([k, pair]) => (
        <p key={k}>
          {changes[k]}
          {pair === true
            ? k === 'created'
              ? ''
              : tr(' changed')
            : k === 'archivedAt'
              ? pair[1]
                ? tr(' moved to the archive')
                : tr(' removed')
              : ' · ' + describe(pair[0]) + ' → ' + describe(pair[1])}
        </p>
      ))}
    </article>
  )
}
type CommentDraft = { text: string; revision: string }
const sending = new Map<string, { revision: string; done: Promise<boolean> }>()
function IssueActivity({ row, disabled }: { row: Row; disabled: boolean }) {
  const { storage, version, client, path, run, catalog, reload, p } = usePlane()
  const [activeTabKey, setActiveTabKey] = useStored<keyof typeof activityTabs>(
    storage + 'issue_activity_active_tab',
    'all'
  )
  const [sortOrder, setSortOrder] = useStored(storage + 'activity_sort_order', 'asc')
  const activityTabs = { all: tr('All'), activity: tr('Changes'), comment: tr('Comments') }
  const scope = JSON.stringify([p.userId, p.workspaceId, row.projectId, row.id])
  const key = 'aibo.plane.comment.' + scope
  const fallback = key + '.' + catalog.deviceId
  const legacy = storage + 'comment.' + row.projectId + '.' + row.id
  function latest(): CommentDraft {
    const saved = recover<unknown>(fallback, read(key, read(legacy, '')))
    if (
      saved &&
      typeof saved === 'object' &&
      'text' in saved &&
      typeof saved.text === 'string' &&
      'revision' in saved &&
      typeof saved.revision === 'string'
    )
      return { text: saved.text, revision: saved.revision }
    return { text: typeof saved === 'string' ? saved : '', revision: 'legacy' }
  }
  const [draft, setDraft] = useState(latest)
  const { text } = draft
  const [volatile, setVolatile] = useState(false)
  function store(next: CommentDraft) {
    if (persist(key, next)) {
      checkpoint(fallback, null)
      return true
    }
    return checkpoint(fallback, next)
  }
  function set(text: string) {
    const next = { text, revision: crypto.randomUUID() }
    setDraft(next)
    setVolatile(!store(next))
  }
  const [pending, wait] = useState(() => sending.get(fallback))
  // A response can arrive after the user reopened this issue and started
  // a new draft, even a second comment with the same words.
  useEffect(() => {
    if (!pending) return
    let live = true
    void pending.done.then((ok) => {
      if (!live) return
      if (ok)
        setDraft((current) =>
          current.revision === pending.revision ? { text: '', revision: 'empty' } : current
        )
      wait(undefined)
    })
    return () => {
      live = false
    }
  }, [pending])
  const saving = !!pending
  const url = path + '/issues/' + row.id
  const comments = useData<Comment[]>(client, url + '/comments', version)
  const activity = useData<Activity[]>(client, url + '/activity', version)
  const events = [
    ...(activeTabKey === 'activity' ? [] : (comments.data ?? [])),
    ...(activeTabKey === 'comment' ? [] : (activity.data ?? []))
  ]
  events.sort((a, b) => (sortOrder === 'asc' ? 1 : -1) * a.createdAt.localeCompare(b.createdAt))
  const showCommentBox = !disabled && activeTabKey !== 'activity'
  const renderCommentCreationBox = (
    <form
      className="pl-comment-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (saving || sending.has(fallback) || !text.trim()) return
        const done = run(async () => {
          await write(client, url + '/comments', {
            bodyMd: text,
            clientCommentId: draft.revision === 'legacy' ? undefined : draft.revision
          })
          const saved = latest()
          if (saved.revision === draft.revision && saved.text === text)
            store({ text: '', revision: 'empty' })
          reload()
        }).finally(() => sending.delete(fallback))
        const request = { revision: draft.revision, done }
        sending.set(fallback, request)
        wait(request)
      }}
    >
      <BodyInput
        comment
        value={text}
        change={set}
        keyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault()
            e.currentTarget.form?.requestSubmit()
          }
        }}
      >
        <div className="pl-comment">
          <button className="aw-primary" disabled={saving || !text.trim()}>
            {tr('Comment')}
          </button>
        </div>
      </BodyInput>
      {volatile && <small role="alert">{tr('Your comment is only kept in this window.')}</small>}
    </form>
  )
  return (
    <section className="pl-history">
      <div className="pl-line">
        {keys(activityTabs).map((tab) => (
          <button key={tab} aria-pressed={activeTabKey === tab} onClick={() => setActiveTabKey(tab)}>
            {activityTabs[tab]}
          </button>
        ))}
        <div className="pl-spacer" />
        <button onClick={() => setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc')}>
          <ArrowDownUp />
          {sortOrder === 'asc' ? tr('Oldest first') : tr('Newest')}
        </button>
      </div>
      {showCommentBox && sortOrder === 'desc' && renderCommentCreationBox}
      {(activity.error || comments.error) && (
        <button onClick={reload}>{tr('Load the history again')}</button>
      )}
      {events.map((item) =>
        'changes' in item ? (
          <Change key={item.id} row={row} item={item} />
        ) : (
          <article key={item.id}>
            <strong>
              {item.authorType === 'aibo' ? tr('Aibo') : person(catalog.people, item.authorId)}
            </strong>{' '}
            <small>{stamp(item.createdAt)}</small>
            <Markdown value={item.bodyMd} />
          </article>
        )
      )}
      {showCommentBox && sortOrder === 'asc' && renderCommentCreationBox}
    </section>
  )
}
function InlineText({
  row,
  field,
  disabled
}: {
  row: Row
  field: 'title' | 'descriptionMd'
  disabled: boolean
}) {
  const { p, notify } = usePlane()
  const title = field === 'title'
  const [input, setInput] = useState<string>()
  const trigger = useRef<HTMLDivElement>(null)
  const editing = input !== undefined
  const {
    writer,
    edit: draft,
    busy: saving,
    error: failed,
    volatile
  } = useTextSave(row, field, disabled)
  const value = input ?? draft?.value ?? row[field]
  const conflict = draft && !!failed && draft.base !== row[field]
  const error = title ? validTitle(value) : ''
  const compose = writer.compose
  const onChange = (text: string) => {
    setInput(text)
    writer.change(text)
  }
  const begin = () => {
    writer.begin(row[field])
    setInput(value)
  }
  const finish = () => {
    writer.compose(false)
    void writer.flush()
    setInput(undefined)
  }
  const props = {
    'aria-label': title ? tr('Issue title') : tr('Issue description'),
    autoFocus: true,
    value,
    onCompositionStart: () => compose(true),
    onCompositionEnd: () => compose(false),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(e.target.value),

    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.nativeEvent.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        finish()
        requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
      }
      if (e.key === 'Enter' && (title || e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        ;(e.target as HTMLElement).blur()
      }
    }
  }
  const content: ReactNode = title ? (
    <h3 className={p.focusId === row.id ? 'aw-focus' : ''}>{row.title}</h3>
  ) : (
    <Markdown
      value={row.descriptionMd || tr('No description')}
      taskPending={!disabled && saving}
      changeTask={
        disabled || draft || saving
          ? undefined
          : (next) => {
              writer.begin(row.descriptionMd)
              writer.change(next)
              void writer.flush()
            }
      }
    />
  )
  return (
    <div
      className="pl-inline"
      onBlur={(e) => {
        if (editing && !e.currentTarget.contains(e.relatedTarget)) finish()
      }}
    >
      {editing && !disabled ? (
        <>
          {title ? (
            <input {...props} className="pl-title" />
          ) : (
            <BodyInput
              autoFocus
              value={value}
              change={onChange}
              composing={compose}
              keyDown={props.onKeyDown}
            />
          )}
          {title && <small>{value.length} / 255</small>}
          {error && <small role="alert">{error}</small>}
        </>
      ) : disabled ? (
        content
      ) : (
        <div
          ref={trigger}
          tabIndex={0}
          onClick={(e) => {
            if ((e.target as Element).closest('a, input')) return
            const selection = window.getSelection()
            if (!selection?.isCollapsed && selection?.containsNode(e.currentTarget, true)) return
            begin()
          }}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget || e.nativeEvent.isComposing) return
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              begin()
            }
          }}
          title={title ? tr('Edit title') : tr('Edit description')}
        >
          {content}
        </div>
      )}
      {saving && <small>{tr('Saving…')}</small>}
      {volatile && (
        <small role="alert">
          {tr('What you typed is only kept in this window. Check whether it was saved.')}
        </small>
      )}
      {draft && (failed || (!editing && error)) && (
        <div className="pl-recover" role="alert">
          <strong>
            {conflict
              ? tr('Another change was saved first.')
              : error || tr("Something you typed isn't saved.")}
          </strong>
          {!editing && (
            <>
              <p>{value}</p>
              <button onClick={begin}>{tr('Keep editing')}</button>
            </>
          )}
          {editing && <p>{tr('Saved: {row}', { row: row[field] })}</p>}
          {!error && (
            <button
              onClick={() => {
                setInput(undefined)
                writer.retry(row[field])
              }}
            >
              {conflict ? tr('Use mine') : tr('Save again')}
            </button>
          )}
          <button
            onClick={() => {
              writer.discard()
              setInput(undefined)
              notify(tr('Discarded your change.'), () => writer.restore(draft))
            }}
          >
            {tr('Discard mine')}
          </button>
        </div>
      )}
    </div>
  )
}
function Connections({ row, disabled }: { row: Row; disabled: boolean }) {
  const {
    all,
    edit,
    index,
    children,
    patch,
    open,
    client,
    path,
    run,
    reload,
    catalog,
    failure,
    transfers,
    setTransfer
  } = usePlane()
  const transfer = transfers.get(row.id)
  const fileRoot = path + '/projects/' + row.projectId + '/files'
  async function link(id: string, action: 'add' | 'remove') {
    await write(
      client,
      path + '/issues/' + row.id,
      {
        attachmentChange: { id, action },
        expected: { deviceId: catalog.deviceId }
      },
      'PATCH'
    )
    reload()
  }
  async function attach({ file, id }: Transfer) {
    setTransfer(row.id, { file, id })
    try {
      if (!id) {
        const body = new FormData()
        body.append('file', file)
        const uploaded = await client.request<{ id: string }>(fileRoot, { method: 'POST', body })
        id = uploaded.id
      }
      await link(id, 'add')
      setTransfer(row.id)
    } catch (e) {
      const status = (e as { status?: number }).status
      if (status === 401 || status === 403 || status === 404) failure(e)
      setTransfer(row.id, { file, id, failed: true })
    }
  }
  const [url, set] = useState('')
  const parent = row.parentId ? index.get(row.parentId) : null
  const related = all.filter((x) => row.relatedIds.includes(x.id) || x.relatedIds.includes(row.id))
  const candidates = all
    .filter(
      (x) => x.id !== row.id && x.projectId === row.projectId && !x.archivedAt && !related.includes(x)
    )
    .map((x) => ({ id: x.id, name: x.issueKey + ' ' + x.title }))
  const sub = children.get(row.id) ?? []
  const jump = (r: Row) => (
    <button className="pl-jump" title={r.title} onClick={() => open(r.id)}>
      <small>{r.issueKey}</small>
      <span>{r.title}</span>
    </button>
  )
  return (
    <div className="pl-links">
      {parent && (
        <div className="pl-line">
          <small>{tr('Parent')}</small>
          {jump(parent)}
        </div>
      )}
      <div className="pl-line">
        <strong>{tr('Sub-issues {count}', { count: sub.length })}</strong>
        {!disabled && (
          <button
            aria-label={tr('Add sub-issue')}
            onClick={() => edit({ project: row.projectId, seed: { parentId: row.id } })}
          >
            <Plus />
          </button>
        )}
      </div>
      {sub.map((x) => (
        <div key={x.id} className="pl-line">
          {jump(x)}
          <Property row={x} name="state" />
        </div>
      ))}
      <div className="pl-line">
        <strong>
          {tr('Links {count}', {
            count: related.length + row.links.length + row.attachments.length
          })}
        </strong>
        {!disabled && (
          <Pop label={tr('Add link')} trigger={<Plus />}>
            {(close) => (
              <>
                {!!candidates.length && (
                  <select
                    aria-label={tr('Related issues')}
                    value=""
                    onChange={(e) => {
                      void patch(row, { relatedIds: [...row.relatedIds, e.target.value] })
                      close()
                    }}
                  >
                    <option value="" disabled>
                      {tr('Choose a related issue')}
                    </option>
                    <Options items={candidates} />
                  </select>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void patch(row, { links: [...new Set([...row.links, url])] })
                    set('')
                    close()
                  }}
                  className="pl-line"
                >
                  <input
                    type="url"
                    required
                    aria-label={tr('External link')}
                    placeholder="https://"
                    maxLength={2048}
                    value={url}
                    onChange={(e) => set(e.target.value)}
                  />
                  <button>{tr('Add')}</button>
                </form>
              </>
            )}
          </Pop>
        )}
        {!disabled && (
          <label className="pl-upload">
            <Paperclip />
            {transfer && !transfer.failed ? tr('Attaching…') : tr('Attach file')}
            <input
              type="file"
              disabled={!!transfer}
              aria-label={tr('Attach file')}
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (!file) return
                e.target.value = ''
                void attach({ file })
              }}
            />
          </label>
        )}
      </div>
      {!disabled && transfer?.failed && (
        <div className="pl-recover" role="alert">
          <p>
            {transfer.file.name} ·{' '}
            {transfer.id
              ? tr("It was uploaded to the project, but couldn't be linked to the issue.")
              : tr("Couldn't upload the file.")}
          </p>
          <button onClick={() => void attach(transfer)}>{tr('Attach again')}</button>
          <button onClick={() => setTransfer(row.id)}>{tr('Cancel attachment')}</button>
        </div>
      )}
      {row.attachments.map((file) => (
        <div key={file.id} className="pl-line">
          <Paperclip />
          <a href={fileRoot + '/' + file.id} download={file.filename}>
            {file.filename}
          </a>
          {!disabled && (
            <button
              aria-label={tr('Unlink attachment')}
              onClick={() => void run(() => link(file.id, 'remove'))}
            >
              <X />
            </button>
          )}
        </div>
      ))}
      {related.map((x) => (
        <div key={x.id} className="pl-line">
          {jump(x)}
          {!disabled && row.relatedIds.includes(x.id) && (
            <button
              aria-label={tr('Unlink issue')}
              onClick={() => void patch(row, { relatedIds: row.relatedIds.filter((id) => id !== x.id) })}
            >
              <X />
            </button>
          )}
        </div>
      ))}
      {row.links.map((href) => (
        <div key={href} className="pl-line">
          <WebLink href={href}>{href}</WebLink>
          {!disabled && (
            <button
              aria-label={tr('Remove link')}
              onClick={() => void patch(row, { links: row.links.filter((x) => x !== href) })}
            >
              <X />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
// onBoard is a fire-and-forget callback. Use the same Core write with
// onOpen so the button follows completion, including a failed request.
const pins = new WeakMap<AiboClient, Map<string, Promise<{ id: string }>>>()
function BoardReference({ row }: { row: Row }) {
  const c = usePlane()
  const key = c.path + '/projects/' + row.projectId + '/board'
  const target = key + '/' + row.id
  const active = useRef(false)
  const open = useRef(c.p.onOpen)
  open.current = c.p.onOpen
  const [busy, setBusy] = useState(() => !!pins.get(c.client)?.has(target))
  const [card, setCard] = useState('')
  useEffect(() => {
    active.current = true
    const current = pins.get(c.client)?.get(target)
    if (current)
      void current.then(
        (value) => {
          if (active.current) {
            setCard(value.id)
            setBusy(false)
          }
        },
        () => {
          if (active.current) setBusy(false)
        }
      )
    else setBusy(false)
    return () => {
      active.current = false
    }
  }, [c.client, target])
  function insert() {
    if (card) return c.p.onOpen?.('board', card, row.projectId)
    const pending = pins.get(c.client) ?? new Map<string, Promise<{ id: string }>>()
    if (busy || pending.has(target)) return
    const payload = {
      refType: 'issue',
      refId: row.id,
      title: row.issueKey + ' ' + row.title,
      status: c.opt.states.get(row.stateId)?.name
    }
    if (!c.p.onOpen) return c.p.onBoard?.(row.projectId, payload)
    setBusy(true)
    const promise = write<{ id: string }>(c.client, key, { cardType: 'live_ref', payload })
    pins.set(c.client, pending)
    pending.set(target, promise)
    void promise
      .then(
        (value) => {
          if (!active.current) return
          setCard(value.id)
          c.setError('')
          open.current?.('board', value.id, row.projectId)
        },
        (e) => {
          if (active.current) c.failure(e)
        }
      )
      .finally(() => {
        pending.delete(target)
        if (active.current) setBusy(false)
      })
  }
  return (
    <button className="aw-board" aria-busy={busy} disabled={busy} onClick={insert}>
      {card ? tr('Open on the board') : tr('Add to the board')}
    </button>
  )
}

const peekOptions = {
  'side-peek': { icon: PanelRight, label: tr('At the side') },
  modal: { icon: Square, label: tr('In the middle') },
  'full-screen': { icon: Maximize2, label: tr('Full screen') }
}
function Origin({ url }: { url: string }) {
  const { p, client, version } = usePlane()
  const [change, refresh] = useState(0)
  const { data, error } = useData<{
    source: { messageId: string; channelId: string; name: string; kind: string } | null
  }>(client, url + '/source', version + change)
  const source = data?.source
  useEffect(
    () =>
      client.subscribe((event) => {
        if (
          event.type === 'channel:changed' &&
          (!event.messageId ||
            (source?.channelId === event.channelId && source.messageId === event.messageId))
        ) {
          refresh((n) => n + 1)
        }
      }),
    [client, source?.channelId, source?.messageId]
  )
  if (error)
    return (
      <div role="alert" className="pl-line">
        {tr("Couldn't check the linked conversations.")}
        <button onClick={() => refresh((n) => n + 1)}>{tr('Try again')}</button>
      </div>
    )
  if (!source) return null
  const label = source.kind === 'dm' ? tr('Direct message') : '#' + source.name
  return (
    <button type="button" className="pl-origin" onClick={() => p.onOpen?.('thread', source.messageId)}>
      <MessagesSquare aria-hidden />
      {rich('See the original in {label}', { label: <span>{label}</span> })}
    </button>
  )
}
export function Detail({ id, feedback }: { id: string; feedback?: ReactNode }) {
  const c = usePlane()
  const { p, client, path, canWrite, full, mode, setMode, version, rows, open, close, library } = c
  const [retry, again] = useState(0)
  const [loading, setLoading] = useState(false)
  const url = path + '/issues/' + id
  const data = useData<Row>(client, url, version + retry)
  const row = c.row ?? data.data
  const known = row?.id === id || !!data.error
  const owner = row?.id === id ? row.projectId : undefined
  const { onSubjectProjectChange } = p
  useLayoutEffect(() => {
    if (known) onSubjectProjectChange?.(owner)
  }, [known, owner, onSubjectProjectChange])
  useLayoutEffect(() => () => onSubjectProjectChange?.(undefined), [onSubjectProjectChange])
  const disabled = !canWrite || !!row?.archivedAt
  const position = rows.findIndex((x) => x.id === id)
  const lib = row && library(row.projectId)
  const Icon = peekOptions[mode].icon
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    c.focusDetail(id, ref.current)
  }, [id])
  function handleSubscription(r: Row) {
    setLoading(true)
    void c
      .run(async () => {
        await write(client, url + '/subscription', { subscribed: !r.subscribed }, 'PUT')
        c.notify(r.subscribed ? tr('You no longer follow this issue.') : tr('You follow this issue.'))
        c.reload()
      })
      .finally(() => setLoading(false))
  }
  const properties: Prop[] = [
    'state',
    'priority',
    ...(c.enabled('assignee') ? ['assignee' as const] : []),
    'label',
    'startDate',
    'dueDate',
    ...(lib && c.used('cycle', [lib]) ? ['cycle' as const] : []),
    ...(lib && c.used('module', [lib]) ? ['module' as const] : [])
  ]
  return (
    <>
      <div className="pl-dim" data-mode={full ? 'page' : mode} onClick={close} />
      <aside
        tabIndex={-1}
        ref={ref}
        className="aw-detail pl-detail"
        data-aibo-issue={row?.id === id ? id : undefined}
        aria-label={tr('Issue details')}
        data-mode={full ? 'page' : mode}
      >
        <header className="pl-line">
          <button aria-label={tr('Close issue')} onClick={close}>
            <X />
          </button>
          {row && <strong>{row.issueKey}</strong>}
          <div className="pl-spacer" />
          {position > 0 && (
            <button aria-label={tr('Previous issue')} onClick={() => open(rows[position - 1].id, full)}>
              <ChevronLeft />
            </button>
          )}
          {position >= 0 && position < rows.length - 1 && (
            <button aria-label={tr('Next issue')} onClick={() => open(rows[position + 1].id, full)}>
              <ChevronRight />
            </button>
          )}
          {!full && (
            <Pop label={tr('How to preview')} trigger={<Icon />}>
              {(dismiss) => (
                <>
                  {keys(peekOptions).map((k) => {
                    const { icon: Mode, label } = peekOptions[k]
                    return (
                      <button
                        key={k}
                        aria-pressed={mode === k}
                        onClick={() => {
                          setMode(k)
                          dismiss()
                        }}
                      >
                        <Mode />
                        {label}
                      </button>
                    )
                  })}
                </>
              )}
            </Pop>
          )}
          <button
            aria-label={full ? tr('Back to the preview') : tr('Open as a page')}
            title={full ? tr('Back to the preview') : tr('Open as a page')}
            onClick={() => open(id, !full)}
          >
            {full ? <PanelRight /> : <ExternalLink />}
          </button>
          {row && (
            <>
              {!disabled && (
                <button
                  disabled={loading}
                  aria-label={row.subscribed ? tr('Stop following') : tr('Follow')}
                  title={row.subscribed ? tr('Stop following') : tr('Follow')}
                  onClick={() => handleSubscription(row)}
                >
                  {row.subscribed ? <BellRing /> : <Bell />}
                </button>
              )}
              <button aria-label={tr('Copy link to the issue')} onClick={() => c.copy(c.link(row))}>
                <Link2 />
              </button>
              <Actions row={row} />
            </>
          )}
        </header>
        {row && lib ? (
          <div className="aw-scroll pl-detail-grid">
            <div className="pl-main">
              {row.archivedAt && (
                <div className="pl-line">
                  {rich('Archived issue{note}', {
                    note: canWrite && (
                      <button onClick={() => void c.patch(row, { archived: false })}>
                        {tr('Restore')}
                      </button>
                    )
                  })}
                </div>
              )}
              <div className="pl-titleline" data-beside={p.beside ? true : undefined}>
                <InlineText row={row} field="title" disabled={disabled} />
                {p.beside?.(row.id, row.projectId)}
              </div>
              {p.atWork?.(row.id)}
              <small>
                {tr('Written by {person} · {stamp}{note}', {
                  person: person(c.catalog.people, row.reporterId),
                  stamp: stamp(row.createdAt),
                  note: !canWrite && ' ' + tr('· read only')
                })}
              </small>
              {p.onOpen && <Origin url={url} />}
              {data.error ? (
                <div role="alert">
                  {tr("Couldn't load the text.")}{' '}
                  <button onClick={() => again(retry + 1)}>{tr('Try again')}</button>
                </div>
              ) : !data.data ? (
                <small>{tr('Loading the text…')}</small>
              ) : (
                <InlineText row={row} field="descriptionMd" disabled={disabled} />
              )}
              <div className="aw-actions">
                {canWrite && (p.onReview || p.onDelegate) && (
                  <button
                    onClick={() =>
                      p.onReview
                        ? p.onReview({ kind: 'issue', id: row.id }, row.projectId, row.issueKey)
                        : p.onDelegate?.(
                            tr('Please take on issue {issueKey}', { issueKey: row.issueKey }),
                            row.projectId
                          )
                    }
                  >
                    <Sparkles />
                    {tr('Hand over to Aibo')}
                  </button>
                )}
                {canWrite && !p.compact && p.onBoard && <BoardReference row={row} />}
              </div>
              <Connections row={row} disabled={disabled} />
            </div>
            <div className="pl-metadata">
              {properties.map((k) => (
                <div key={k}>
                  <small>{propNames[k]}</small>
                  <Property row={row} name={k} detail />
                </div>
              ))}
            </div>
            <IssueActivity row={row} disabled={disabled} />
          </div>
        ) : (
          <div className="aw-pad">
            {data.error ? (
              <button onClick={() => again(retry + 1)}>
                {tr("Couldn't load the issue · try again")}
              </button>
            ) : (
              tr('Loading…')
            )}
          </div>
        )}
        {feedback}
      </aside>
    </>
  )
}
