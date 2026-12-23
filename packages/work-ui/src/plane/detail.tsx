/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 * Adapted by Aibo contributors on 2026-12-18. Scoped peek modes, Core autosave and subscription, merged activity and comment history.
 * 2026-12-20 Aibo contributors: share pending edits and recover failed comments and file links. Track the open issue’s project for the assistant.
 * 2026-12-21 Aibo contributors: preserve keyboard focus while recovering a failed deletion.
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
  created: '이슈 생성',
  title: '제목',
  descriptionMd: '설명',
  assigneeIds: '담당자',
  stateId: '상태',
  priority: '우선순위',
  dueDate: '마감일',
  startDate: '시작일',
  moduleId: '모듈',
  cycleId: '사이클',
  labelIds: '라벨',
  parentId: '상위 이슈',
  archivedAt: '보관',
  links: '링크',
  attachments: '첨부 파일',
  relatedIds: '관련 이슈',
  sortOrder: '순서'
}
function Change({ item, row }: { item: Activity; row: Row }) {
  const { library, catalog, index } = usePlane()
  const lib = library(row.projectId)
  function describe(v: unknown): string {
    if (Array.isArray(v)) return v.map(describe).join(', ') || '없음'
    if (typeof v === 'number') return String(v)
    if (!v || typeof v !== 'string') return '없음'
    return (
      [...catalog.people, ...lib.states, ...lib.cycles, ...lib.modules, ...lib.labels].find(
        (e) => e.id === v
      )?.name ??
      index.get(v)?.issueKey ??
      priorities[v as keyof typeof priorities] ??
      (v.length > 25 ? '삭제된 항목' : v)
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
              : ' 변경'
            : k === 'archivedAt'
              ? pair[1]
                ? '함으로 이동'
                : ' 해제'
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
  const activityTabs = { all: '전체', activity: '변경 기록', comment: '댓글' }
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
            댓글 등록
          </button>
        </div>
      </BodyInput>
      {volatile && <small role="alert">댓글을 이 창에서만 보존해요.</small>}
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
          {sortOrder === 'asc' ? '오래된 순' : '최신순'}
        </button>
      </div>
      {showCommentBox && sortOrder === 'desc' && renderCommentCreationBox}
      {(activity.error || comments.error) && <button onClick={reload}>이력 다시 불러오기</button>}
      {events.map((item) =>
        'changes' in item ? (
          <Change key={item.id} row={row} item={item} />
        ) : (
          <article key={item.id}>
            <strong>
              {item.authorType === 'aibo' ? '아이보' : person(catalog.people, item.authorId)}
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
    'aria-label': title ? '이슈 제목' : '이슈 설명',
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
      value={row.descriptionMd || '설명 없음'}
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
          title={title ? '제목 편집' : '설명 편집'}
        >
          {content}
        </div>
      )}
      {saving && <small>저장 중…</small>}
      {volatile && <small role="alert">이 창에서만 입력을 보존해요. 저장 결과를 확인하세요.</small>}
      {draft && (failed || (!editing && error)) && (
        <div className="pl-recover" role="alert">
          <strong>
            {conflict ? '다른 변경이 먼저 저장됐어요.' : error || '저장되지 않은 입력이 있어요.'}
          </strong>
          {!editing && (
            <>
              <p>{value}</p>
              <button onClick={begin}>계속 편집</button>
            </>
          )}
          {editing && <p>저장된 값 · {row[field]}</p>}
          {!error && (
            <button
              onClick={() => {
                setInput(undefined)
                writer.retry(row[field])
              }}
            >
              {conflict ? '내 변경 적용' : '다시 저장'}
            </button>
          )}
          <button
            onClick={() => {
              writer.discard()
              setInput(undefined)
              notify('입력한 변경을 취소했어요.', () => writer.restore(draft))
            }}
          >
            내 변경 취소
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
          <small>상위</small>
          {jump(parent)}
        </div>
      )}
      <div className="pl-line">
        <strong>하위 이슈 {sub.length}</strong>
        {!disabled && (
          <button
            aria-label="하위 이슈 추가"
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
        <strong>연결 {related.length + row.links.length + row.attachments.length}</strong>
        {!disabled && (
          <Pop label="연결 추가" trigger={<Plus />}>
            {(close) => (
              <>
                {!!candidates.length && (
                  <select
                    aria-label="관련 이슈"
                    value=""
                    onChange={(e) => {
                      void patch(row, { relatedIds: [...row.relatedIds, e.target.value] })
                      close()
                    }}
                  >
                    <option value="" disabled>
                      관련 이슈 선택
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
                    aria-label="외부 링크"
                    placeholder="https://"
                    maxLength={2048}
                    value={url}
                    onChange={(e) => set(e.target.value)}
                  />
                  <button>추가</button>
                </form>
              </>
            )}
          </Pop>
        )}
        {!disabled && (
          <label className="pl-upload">
            <Paperclip />
            {transfer && !transfer.failed ? '첨부 중…' : '파일 첨부'}
            <input
              type="file"
              disabled={!!transfer}
              aria-label="파일 첨부"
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
              ? '프로젝트에 업로드했지만 이슈에 연결하지 못했어요.'
              : '파일을 업로드하지 못했어요.'}
          </p>
          <button onClick={() => void attach(transfer)}>첨부 다시 시도</button>
          <button onClick={() => setTransfer(row.id)}>첨부 취소</button>
        </div>
      )}
      {row.attachments.map((file) => (
        <div key={file.id} className="pl-line">
          <Paperclip />
          <a href={fileRoot + '/' + file.id} download={file.filename}>
            {file.filename}
          </a>
          {!disabled && (
            <button aria-label="첨부 연결 해제" onClick={() => void run(() => link(file.id, 'remove'))}>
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
              aria-label="관련 이슈 해제"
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
              aria-label="링크 제거"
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
      {card ? '보드에서 열기' : '보드에 참조 추가'}
    </button>
  )
}

const peekOptions = {
  'side-peek': { icon: PanelRight, label: '측면' },
  modal: { icon: Square, label: '중앙 창' },
  'full-screen': { icon: Maximize2, label: '전체 화면' }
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
        연결된 대화를 확인하지 못했어요.
        <button onClick={() => refresh((n) => n + 1)}>다시 시도</button>
      </div>
    )
  if (!source) return null
  const label = source.kind === 'dm' ? '다이렉트 메시지' : '#' + source.name
  return (
    <button type="button" className="pl-origin" onClick={() => p.onOpen?.('thread', source.messageId)}>
      <MessagesSquare aria-hidden />
      <span>{label}</span> 원문 보기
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
  const owner = row?.id === id ? row.projectId : undefined
  const { onSubjectProjectChange } = p
  useLayoutEffect(() => {
    onSubjectProjectChange?.(owner)
    return () => onSubjectProjectChange?.(undefined)
  }, [owner, onSubjectProjectChange])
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
        c.notify(r.subscribed ? '구독을 해제했어요.' : '이슈를 구독해요.')
        c.reload()
      })
      .finally(() => setLoading(false))
  }
  const properties: Prop[] = [
    'state',
    'priority',
    'assignee',
    'label',
    'startDate',
    'dueDate',
    ...(lib?.settings.cycles ? ['cycle' as const] : []),
    ...(lib?.settings.modules ? ['module' as const] : [])
  ]
  return (
    <>
      <div className="pl-dim" data-mode={full ? 'page' : mode} onClick={close} />
      <aside
        tabIndex={-1}
        ref={ref}
        className="aw-detail pl-detail"
        data-aibo-issue={row?.id === id ? id : undefined}
        aria-label="이슈 상세"
        data-mode={full ? 'page' : mode}
      >
        <header className="pl-line">
          <button aria-label="상세 닫기" onClick={close}>
            <X />
          </button>
          {row && <strong>{row.issueKey}</strong>}
          <div className="pl-spacer" />
          {position > 0 && (
            <button aria-label="이전 이슈" onClick={() => open(rows[position - 1].id, full)}>
              <ChevronLeft />
            </button>
          )}
          {position >= 0 && position < rows.length - 1 && (
            <button aria-label="다음 이슈" onClick={() => open(rows[position + 1].id, full)}>
              <ChevronRight />
            </button>
          )}
          {!full && (
            <Pop label="미리보기 방식" trigger={<Icon />}>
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
            aria-label={full ? '미리보기로 돌아가기' : '상세 페이지 열기'}
            title={full ? '미리보기로 돌아가기' : '상세 페이지 열기'}
            onClick={() => open(id, !full)}
          >
            {full ? <PanelRight /> : <ExternalLink />}
          </button>
          {row && (
            <>
              {!disabled && (
                <button
                  disabled={loading}
                  aria-label={row.subscribed ? '구독 해제' : '구독'}
                  title={row.subscribed ? '구독 해제' : '구독'}
                  onClick={() => handleSubscription(row)}
                >
                  {row.subscribed ? <BellRing /> : <Bell />}
                </button>
              )}
              <button aria-label="이슈 링크 복사" onClick={() => c.copy(c.link(row))}>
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
                  보관된 이슈
                  {canWrite && (
                    <button onClick={() => void c.patch(row, { archived: false })}>복원</button>
                  )}
                </div>
              )}
              <InlineText row={row} field="title" disabled={disabled} />
              <small>
                {person(c.catalog.people, row.reporterId)} 작성 · {stamp(row.createdAt)}
                {!canWrite && ' · 읽기 전용'}
              </small>
              {p.onOpen && <Origin url={url} />}
              {data.error ? (
                <div role="alert">
                  본문을 불러오지 못했어요. <button onClick={() => again(retry + 1)}>다시 시도</button>
                </div>
              ) : !data.data ? (
                <small>본문 불러오는 중…</small>
              ) : (
                <InlineText row={row} field="descriptionMd" disabled={disabled} />
              )}
              <div className="aw-actions">
                {canWrite && (p.onReview || p.onDelegate) && (
                  <button
                    onClick={() =>
                      p.onReview
                        ? p.onReview({ kind: 'issue', id: row.id }, row.projectId, row.issueKey)
                        : p.onDelegate?.(row.issueKey + ' 이슈를 맡아 줘', row.projectId)
                    }
                  >
                    <Sparkles />
                    아이보에게 위임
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
              <button onClick={() => again(retry + 1)}>이슈 불러오기 실패 · 다시 시도</button>
            ) : (
              '불러오는 중…'
            )}
          </div>
        )}
        {feedback}
      </aside>
    </>
  )
}
