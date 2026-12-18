import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  AtSign,
  Hash,
  Lock,
  MessageSquare,
  MessagesSquare,
  MoreHorizontal,
  Paperclip,
  Pin,
  Plus,
  Send,
  Sparkles,
  X,
  CircleDot,
  FileText
} from 'lucide-react'
import type { Issue } from '@aibo/protocol'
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
import { useFeed, identity, type Row, type FileInfo, type Room, type Mode, type Chat } from './feed.ts'

const icons = { public: Hash, private: Lock, dm: MessageSquare, group_dm: MessagesSquare }
function CreateRoom({
  p,
  w,
  close,
  choose
}: {
  p: Props
  w: Work
  close: () => void
  choose: (id: string) => void
}) {
  const [kind, setKind] = useState('public')
  const [busy, setBusy] = useState(false)
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const memberIds = data.getAll('members')
    const projectId = String(data.get('projectId') || '') || null
    const payload = { name: data.get('name'), topic: data.get('topic'), kind, projectId, memberIds }
    setBusy(true)
    void w
      .run(async () => {
        const c = await write<Room>(p.client, w.path + '/channels', payload)
        if (w.scope && w.scope !== projectId) w.setScope(undefined)
        choose(c.id)
        w.reload()
        close()
      })
      .finally(() => setBusy(false))
  }
  return (
    <Overlay title="새 대화" close={close}>
      {w.notice}
      <form className="aw-pad aw-form" onSubmit={submit}>
        <label>
          유형
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="public">공개 채널</option>
            <option value="private">비공개 채널</option>
            <option value="dm">다이렉트 메시지</option>
            <option value="group_dm">그룹 대화</option>
          </select>
        </label>
        <label>
          프로젝트
          <select name="projectId" defaultValue={w.scope ?? w.current ?? ''}>
            <option value="">워크스페이스 공용</option>
            {w.projects.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </label>
        <label className="aw-wide">
          대화 이름
          <input required name="name" maxLength={200} />
        </label>
        <label className="aw-wide">
          주제
          <input name="topic" maxLength={1000} />
        </label>
        <fieldset className="aw-wide">
          <legend>
            {kind === 'dm' ? '대화 상대' : kind === 'group_dm' ? '참여자 2명 이상' : '참여자'}
          </legend>
          {w.people
            .filter((i) => i.id !== p.userId)
            .map((i) => (
              <label className="aw-member" key={i.id}>
                <input
                  type={kind === 'dm' ? 'radio' : 'checkbox'}
                  name="members"
                  required={kind === 'dm'}
                  value={i.id}
                />
                {i.name}
              </label>
            ))}
        </fieldset>
        <button className="aw-primary aw-wide" disabled={busy}>
          대화 만들기
        </button>
      </form>
    </Overlay>
  )
}
function Composer({
  chat,
  send
}: {
  chat: Chat
  send: (content: string, attachments: FileInfo[]) => void
}) {
  const { p, w, path, room, parent, project } = chat
  const [text, set] = useState('')
  const [file, attach] = useState<FileInfo>()
  const [uploading, upload] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const chooser = useRef<HTMLInputElement>(null)
  const [active, index] = useState(0)
  const [suggest, show] = useState(false)
  const token = text.match(/(?:^|\s)@([^\s@]*)$/)?.[1]
  const members = useData<{ name: string }[]>(
    p.client,
    room.kind !== 'public' && suggest && token !== undefined ? path + '/members' : undefined,
    w.version
  )
  const participants = room.kind === 'public' ? w.people : (members.data ?? [])
  const names = (project ? ['아마데우스'] : []).concat(participants.map((i) => i.name))
  const matches =
    suggest && token !== undefined
      ? names
          .filter((name) => name.toLocaleLowerCase().startsWith(token.toLocaleLowerCase()))
          .slice(0, 6)
      : []
  function complete(name: string) {
    set(text.slice(0, text.lastIndexOf('@')) + '@' + name + ' ')
    index(0)
    show(false)
    input.current?.focus()
  }
  function submit() {
    if (uploading || (!text.trim() && !file)) return
    send(text.trim() || file!.filename, file ? [file] : [])
    set('')
    attach(undefined)
    show(false)
  }
  return (
    <div className="aw-composer">
      {matches.length > 0 && (
        <div className="aw-suggest" role="listbox" aria-label="멘션 추천">
          {matches.map((name, i) => (
            <button role="option" aria-selected={active === i} key={i} onClick={() => complete(name)}>
              @{name}
            </button>
          ))}
        </div>
      )}
      {file && (
        <button onClick={() => attach(undefined)}>
          {file.filename}
          <X />
        </button>
      )}
      {uploading && <small role="status">파일 업로드 중…</small>}
      <textarea
        aria-label={parent ? '스레드 답장' : '메시지'}
        placeholder={parent ? '답장 작성' : room.name + '에 메시지 보내기'}
        ref={input}
        rows={2}
        maxLength={32768}
        value={text}
        onChange={(e) => {
          set(e.target.value)
          show(true)
          index(0)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (matches.length) {
            if (e.key === 'Escape') {
              show(false)
              e.stopPropagation()
              return
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              index((active + matches.length + (e.key === 'ArrowDown' ? 1 : -1)) % matches.length)
              return
            }
            if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
              e.preventDefault()
              complete(matches[active] ?? matches[0])
              return
            }
          }
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            submit()
          }
        }}
      />
      <div className="aw-actions">
        <input
          type="file"
          hidden
          ref={chooser}
          onChange={(e) => {
            const selected = e.target.files?.[0]
            e.target.value = ''
            if (!selected) return
            const data = new FormData()
            data.append('file', selected)
            upload(true)
            void w
              .run(async () =>
                attach(
                  await p.client.request<FileInfo>(path + '/attachments', { method: 'POST', body: data })
                )
              )
              .finally(() => upload(false))
          }}
        />
        <button
          aria-label="파일 첨부"
          disabled={uploading || !!file}
          onClick={() => chooser.current?.click()}
        >
          <Paperclip />
        </button>
        <button
          aria-label="멘션"
          onClick={() => {
            set(text + (text && !/\s$/.test(text) ? ' @' : '@'))
            show(true)
            index(0)
            input.current?.focus()
          }}
        >
          <AtSign />
        </button>
        <button
          className="aw-primary"
          aria-label={parent ? '답장 보내기' : '보내기'}
          disabled={uploading || (!file && !text.trim())}
          onClick={submit}
        >
          <Send />
        </button>
      </div>
    </div>
  )
}
function MessageItem({ chat, m, feed }: { chat: Chat; m: Row; feed: ReturnType<typeof useFeed> }) {
  const { p, w, room, thread, parent, path, project } = chat
  const [menu, show] = useState(false)
  const [editing, edit] = useState(false)
  const [linked, setLinked] = useState<Issue>()
  const url = path + '/messages/' + m.id
  const author = m.authorType === 'aibo' ? '아이보' : person(w.people, m.authorId)
  const reactions = new Map<string, string[]>()
  for (const r of m.reactions ?? [])
    reactions.set(r.emoji, [...(reactions.get(r.emoji) ?? []), r.userId])
  function action(fn: () => Promise<void>) {
    show(false)
    void w.run(fn)
  }
  function react(emoji: string) {
    action(async () => feed.upsert(await write<Row>(p.client, url + '/reactions', { emoji })))
  }
  function promote() {
    action(async () => {
      const issue = await write<Issue>(p.client, url + '/promote', { projectId: project })
      setLinked(issue)
      feed.upsert({ ...m, linkedIssueId: issue.id })
      p.onOpen?.('issue', issue.id, issue.projectId)
    })
  }
  const safeTitle = room.kind === 'public' ? m.contentMd.slice(0, 120) : '비공개 대화'
  return (
    <article
      className={'aw-message' + (m.id === p.focusId ? ' aw-focus' : '')}
      data-delivery={m.pending ?? 'sent'}
      onContextMenu={(e) => {
        if (!m.pending) {
          e.preventDefault()
          show(true)
        }
      }}
    >
      <span className="aw-avatar" aria-hidden>
        {author[0]}
      </span>
      <div className="aw-content">
        <div className="aw-meta">
          <strong>{author}</strong>
          <small>
            {stamp(m.createdAt)}
            {m.editedAt ? ' · 수정됨' : ''}
          </small>
          {m.isPinned && <Pin aria-label="고정됨" />}
        </div>
        <p>{m.contentMd}</p>
        {m.pending ? (
          <small role="status">
            {m.pending === 'sending' ? (
              '전송 중…'
            ) : (
              <>
                전송 실패 <button onClick={() => void feed.retry(m)}>다시 보내기</button>
                <button onClick={() => feed.remove(m.id)}>취소</button>
              </>
            )}
          </small>
        ) : (
          <>
            {m.attachments?.map((f) => (
              <a
                className="aw-file"
                key={f.id}
                href={path + '/attachments/' + f.id}
                download={f.filename}
              >
                {f.mimeType.startsWith('image/') ? (
                  <img src={path + '/attachments/' + f.id} alt={f.filename} loading="lazy" />
                ) : (
                  <FileText />
                )}
                {f.filename} · {Math.ceil(f.sizeBytes / 1024)} KB
              </a>
            ))}
            <div className="aw-actions">
              {[...reactions].map(([emoji, users]) => (
                <button key={emoji} aria-pressed={users.includes(p.userId)} onClick={() => react(emoji)}>
                  {emoji} {users.length}
                </button>
              ))}
              {!parent && (
                <button className="aw-reply" onClick={() => thread?.(m.parentMessageId ?? m.id)}>
                  <MessageSquare />
                  {m.replyCount ? '답글 ' + m.replyCount : '답글'}
                </button>
              )}
              {m.linkedIssueId && (
                <button
                  onClick={() => p.onOpen?.('issue', m.linkedIssueId!, linked?.projectId ?? project)}
                >
                  <CircleDot />
                  {linked?.issueKey ?? '연결된 이슈'}
                </button>
              )}
            </div>
          </>
        )}
      </div>
      {!m.pending && (
        <button
          className="aw-menu"
          aria-label="메시지 작업"
          aria-haspopup="dialog"
          onClick={() => show(true)}
        >
          <MoreHorizontal />
        </button>
      )}
      {menu && (
        <Overlay title="메시지 작업" close={() => show(false)}>
          <div className="aw-menuitems aw-pad">
            <div className="aw-actions">
              {['👍', '❤️', '🎉', '👀', '✅'].map((emoji) => (
                <button key={emoji} onClick={() => react(emoji)}>
                  {emoji}
                </button>
              ))}
            </div>
            <button
              onClick={() =>
                action(async () =>
                  feed.upsert(await write<Row>(p.client, url, { isPinned: !m.isPinned }, 'PATCH'))
                )
              }
            >
              <Pin />
              {m.isPinned ? '고정 해제' : '메시지 고정'}
            </button>
            {!m.linkedIssueId && (
              <button disabled={!project} onClick={promote}>
                <CircleDot />
                이슈로 만들기
              </button>
            )}
            {!p.compact && project && p.onBoard && (
              <button
                className="aw-board"
                onClick={() => {
                  show(false)
                  p.onBoard?.(project, { refType: 'thread', refId: m.id, title: safeTitle })
                }}
              >
                보드에 참조 추가
              </button>
            )}
            {p.onDelegate && (
              <button
                onClick={() => {
                  show(false)
                  p.onDelegate?.('스레드 위임: ' + m.id, project)
                }}
              >
                <Sparkles />
                아이보에게 위임
              </button>
            )}
            {m.authorId === p.userId && (
              <>
                <button
                  onClick={() => {
                    show(false)
                    edit(true)
                  }}
                >
                  메시지 수정
                </button>
                {!m.replyCount && (
                  <button
                    onClick={() =>
                      action(async () => {
                        await p.client.request(url, { method: 'DELETE' })
                        feed.remove(m.id)
                      })
                    }
                  >
                    메시지 삭제
                  </button>
                )}
              </>
            )}
          </div>
        </Overlay>
      )}
      {editing && (
        <Overlay title="메시지 수정" close={() => edit(false)}>
          <form
            className="aw-pad"
            onSubmit={(e) => {
              e.preventDefault()
              const contentMd = new FormData(e.currentTarget).get('contentMd')
              action(async () => {
                feed.upsert(await write<Row>(p.client, url, { contentMd }, 'PATCH'))
                edit(false)
              })
            }}
          >
            <textarea name="contentMd" defaultValue={m.contentMd} required />
            <button>저장</button>
          </form>
        </Overlay>
      )}
    </article>
  )
}
function Feed({ chat }: { chat: Chat }) {
  const feed = useFeed(chat)
  return (
    <>
      <div
        className="aw-scroll aw-feed"
        ref={feed.list}
        onScroll={feed.scroll}
        role="log"
        aria-label={chat.parent ? '답글 목록' : '메시지 목록'}
      >
        {feed.more && (
          <button onClick={() => void feed.older()}>
            {feed.pageError ? '다시 시도' : '이전 메시지'}
          </button>
        )}
        {feed.error ? (
          <Empty error />
        ) : feed.rows.length === 0 ? (
          <Empty loading={feed.loading}>
            {chat.parent ? '첫 답글을 남겨 보세요.' : '표시할 메시지가 없습니다.'}
          </Empty>
        ) : (
          feed.rows.map((m) => <MessageItem key={identity(m)} chat={chat} m={m} feed={feed} />)
        )}
      </div>
      {chat.mode === 'main' && <Composer chat={chat} send={feed.send} />}
    </>
  )
}
function Conversation({ p, w, room, focus }: { p: Props; w: Work; room: Room; focus?: Row }) {
  const [mode, setMode] = useState<Mode>('main')
  const [parent, thread] = useState<string>()
  const path = w.path + '/channels/' + room.id
  const [target, setTarget] = useState<string>()
  const project =
    room.projectId ?? target ?? w.current ?? (w.projects.length === 1 ? w.projects[0].id : undefined)
  const chat = { p, w, room, path, project, mode, thread }
  useEffect(() => {
    if (focus) {
      thread(focus.parentMessageId ?? focus.id)
      setMode('main')
    }
  }, [focus?.id])
  const source = useData<Row>(p.client, parent ? w.path + '/messages/' + parent : undefined, w.version)
  const Icon = icons[room.kind]
  return (
    <div
      className="aw-body"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && parent) {
          e.stopPropagation()
          thread(undefined)
        }
      }}
    >
      <section className="aw-conversation">
        <header className="aw-bar">
          <Icon />
          <strong>{room.name}</strong>
          {!room.projectId && (
            <label className="aw-target">
              <select
                aria-label="이슈와 위임 대상 프로젝트"
                value={project ?? ''}
                onChange={(e) => setTarget(e.target.value)}
              >
                <option disabled value="">
                  대상 프로젝트
                </option>
                {w.projects.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            aria-label="고정 메시지"
            aria-pressed={mode === 'pinned'}
            onClick={() => setMode(mode === 'pinned' ? 'main' : 'pinned')}
          >
            <Pin />
          </button>
          <button
            aria-label="내 멘션"
            aria-pressed={mode === 'mentions'}
            onClick={() => setMode(mode === 'mentions' ? 'main' : 'mentions')}
          >
            <AtSign />
          </button>
        </header>
        {room.topic && <small className="aw-topic">{room.topic}</small>}
        <Feed key={mode} chat={chat} />
      </section>
      {parent && (
        <aside className="aw-detail aw-thread" aria-label="스레드">
          <header className="aw-bar">
            <strong>스레드</strong>
            <button aria-label="스레드 닫기" onClick={() => thread(undefined)}>
              <X />
            </button>
          </header>
          {source.data ? (
            <p className={p.focusId === parent ? 'aw-topic aw-focus' : 'aw-topic'}>
              {source.data.contentMd}
            </p>
          ) : (
            <Empty loading error={source.error} />
          )}
          <Feed key={parent} chat={{ ...chat, parent, mode: 'main', focus }} />
        </aside>
      )}
    </div>
  )
}
export function ChannelsView(p: Props) {
  return <Channels key={p.workspaceId + p.userId} {...p} />
}
function Channels(p: Props) {
  const w = useWork(p)
  const [create, show] = useState(false)
  const [id, choose] = useState<string>()
  const focused = useData<Row>(p.client, p.focusId ? w.path + '/messages/' + p.focusId : undefined)
  useEffect(() => {
    if (focused.data) {
      w.setScope(undefined)
      choose(focused.data.channelId)
    }
  }, [focused.data])
  useEffect(
    () =>
      p.client.subscribe((e) => {
        if (['channel:message', 'channel:changed', 'auth:notice', 'ws:ready'].includes(e.type))
          w.reload()
      }),
    [p.client, w.reload]
  )
  const { data, error } = useData<Room[]>(
    p.client,
    w.path + '/channels' + (w.scope ? '?projectId=' + w.scope : ''),
    w.version
  )
  // Resolve deep links before mounting a feed. Mounting the first room while
  // the lookup is pending would advance an unrelated read cursor.
  const resolving = !!p.focusId && !focused.data && !focused.error
  const selected = id ?? focused.data?.channelId
  const room = resolving ? undefined : (data?.find((r) => r.id === selected) ?? data?.[0])
  useEffect(() => {
    // Remember the fallback too. A later invitation must not take the user
    // away from their current conversation or mark the new room as read.
    if (data && !resolving)
      choose((current) => (data.some((r) => r.id === current) ? current : data[0]?.id))
  }, [data, resolving])
  return (
    <section className={root(p)} aria-label="채널">
      <header className="aw-bar">
        <strong>채널</strong>
        {w.toggle}
        <button onClick={() => show(true)}>
          <Plus />새 대화
        </button>
      </header>
      {!create && w.notice}
      {focused.error && <Empty error />}
      <div className="aw-body aw-rooms">
        <nav aria-label="대화 목록">
          {data?.map((r) => {
            const Icon = icons[r.kind]
            return (
              <button key={r.id} aria-pressed={r.id === room?.id} onClick={() => choose(r.id)}>
                <Icon />
                <span>{r.name}</span>
                {!!r.unreadCount && <b>{r.unreadCount}</b>}
              </button>
            )
          })}
        </nav>
        {room ? (
          <Conversation
            key={room.id}
            p={p}
            w={w}
            room={room}
            focus={focused.data?.channelId === room.id ? focused.data : undefined}
          />
        ) : (
          <Empty loading={!data || resolving} error={error}>
            새 대화를 만들어 시작하세요.
          </Empty>
        )}
      </div>
      {create && <CreateRoom p={p} w={w} close={() => show(false)} choose={choose} />}
    </section>
  )
}
