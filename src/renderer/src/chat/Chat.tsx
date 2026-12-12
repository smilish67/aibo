import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent
} from 'react'
import {
  ArrowDown,
  ArrowUp,
  AtSign,
  AudioLines,
  BookOpen,
  CalendarDays,
  ChevronDown,
  CircleHelp,
  Cloud,
  Clock3,
  Folder,
  FolderOpen,
  Globe2,
  HardDrive,
  Heart,
  Paperclip,
  Plus,
  Settings2,
  Square,
  Timer,
  UsersRound,
  WandSparkles
} from 'lucide-react'
import { useDesk, ipc, useOutside, Loading, errorText, useEvents } from '../app'
import { Badge } from '../character/Character'
import { MicButton } from '../hearing/Hearing'
import { Attachments, ChatMessage } from './Message'
import { dayOf, prettyDay } from '../../../shared/schedule'
import type { FileRef, Message, Chat as Thread } from '../../../shared/domain'
import {
  commandConflict,
  combineDraft,
  acceptsFiles,
  isDeskCommand
} from '../../../shared/commands'
import './chat.css'

function Welcome() {
  const { who, state, now } = useDesk()
  const day = dayOf(now, state.settings.timezone)
  return (
    <div className="greeting">
      <svg width="90" height="55" viewBox="0 0 98 62" fill="none" aria-hidden>
        <path
          d="M3 48C30 72 53 33 36 32C17 31 36 65 69 31"
          stroke="var(--accent)"
          strokeDasharray="3 5"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path
          d="M39 20L91 7L65 42L60 28Z"
          fill="var(--accent-soft)"
          stroke="var(--accent)"
          strokeLinejoin="round"
          strokeWidth="2.3"
        />
        <path
          d="M91 7L61 28L66 42L73 32L87 39Z"
          fill="var(--red)"
          stroke="var(--accent)"
          strokeLinejoin="round"
          strokeWidth="2"
        />
        <path d="M25 6Q26 14 32 15Q26 16 25 23Q23 16 17 15Q24 14 25 6Z" fill="#e3a43e" />
        <circle cx="8" cy="30" r="2.2" fill="#ed9465" />
      </svg>
      <div className="greeting-date">{prettyDay(day, true)}</div>
      <h1>
        {state.settings.nickname && (
          <>
            {state.settings.nickname}님,
            <br />
          </>
        )}
        {who.greeting || '오늘은 무엇을 도와드릴까요?'}
      </h1>
    </div>
  )
}
function QuickStarts() {
  const { who, open, insert, run, chooser } = useDesk()
  return (
    <div className="quick-starts">
      {who.tools.includes('schedule') && (
        <button onClick={() => insert({ text: '오늘 일정 보여 줘', send: true })}>
          <CalendarDays size={16} />
          오늘 일정
        </button>
      )}
      {who.tools.includes('files') && (
        <button onClick={() => run(chooser)}>
          <FolderOpen size={16} />
          파일 건네기
        </button>
      )}
      {who.tools.includes('team') && (
        <button onClick={() => open({ type: 'job' })}>
          <UsersRound size={16} />일 맡기기
        </button>
      )}
      {who.tools.includes('focus') && (
        <button onClick={() => open({ type: 'focus' })}>
          <Timer size={16} />
          집중하기
        </button>
      )}
      <button onClick={() => insert({ text: '/도움', send: true })}>
        <CircleHelp size={16} />
        무엇을 할 수 있어요?
      </button>
    </div>
  )
}
function Composer({
  thread,
  first,
  submitted
}: {
  thread: Thread
  first: boolean
  submitted: () => void
}) {
  const {
    panel,
    composerVersion,
    who,
    state,
    route,
    notify,
    open,
    go,
    run,
    chooser,
    insert,
    insertion,
    speaking,
    stop,
    listening,
    listen,
    call,
    refresh,
    activeSheet
  } = useDesk()
  const [body, setBody] = useState(thread.draft)
  const [files, setFiles] = useState<FileRef[]>(thread.files)
  const [menu, setMenu] = useState<'add' | 'model' | 'people' | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const current = useRef({ body, files })
  const hold = useRef(false),
    composing = useRef(false)
  const [sending, setSending] = useState(false)
  const provider = state.providers.find((p) => p.id === thread.providerId)
  const basic = thread.providerId === 'local'
  const remote = !basic && provider?.kind !== 'ollama' && String(provider?.kind) !== 'ondevice'
  const locked = sending || thread.running
  useOutside(root, () => setMenu(null), !!menu)
  function update(text: string, items = files, persist = true) {
    const value = text.slice(0, 32000)
    if (value.length < text.length) notify('한 번에 32,000자까지 입력할 수 있어요.')
    setBody(value)
    setFiles(items)
    current.current = { body: value, files: items }
    if (persist)
      void ipc('chat:draft', { id: thread.id, body: value, files: items, defer: true }).catch((e) =>
        notify(errorText(e))
      )
  }
  useLayoutEffect(() => {
    if (!field.current) return
    field.current.style.height = 'auto'
    field.current.style.height = Math.min(218, field.current.scrollHeight) + 'px'
  }, [body, first])
  const focus = () => requestAnimationFrame(() => field.current?.focus())
  useEvents((e) => {
    if (e.kind === 'focus-composer') focus()
  })
  const send = (text = body, items = files, approved = false, voiceCall = false) => {
    if (hold.current || thread.running || (!text.trim() && !items.length)) return
    const conflict = commandConflict(text, items.length > 0)
    if (conflict) {
      notify(conflict)
      return
    }
    if (!basic && !provider) {
      notify('기존 연결이 사라졌어요. 캐릭터의 모델을 다시 지정해 주세요.', {
        label: '제작소',
        do: () => go('studio', { tab: 'profile' })
      })
      return
    }
    if (!basic && items.length && !approved && !acceptsFiles(text)) {
      open({
        type: 'confirm',
        title: '모델에 첨부 내용을 보낼까요?',
        accept: '확인 후 전송',
        body:
          provider!.name +
          '에서 파일 이름과 읽을 수 있는 본문을 사용해요. 파일마다 앞에서부터 최대 ' +
          Math.floor(24000 / items.length).toLocaleString('ko-KR') +
          '자까지 전달돼요.\n\n' +
          items.map((f) => '· ' + f.name + ' · v' + f.revision).join('\n') +
          '\n\n이미지는 파일 이름만 전달돼요.',
        onConfirm: () => send(text, items, true)
      })
      return
    }
    stop()
    hold.current = true
    setSending(true)
    setMenu(null)
    const params = {
      chatId: thread.id,
      requestId: crypto.randomUUID(),
      body: text,
      files: items,
      providerId: thread.providerId,
      approved,
      ...(voiceCall && { voiceCall: true })
    }
    const nextDraft = body !== text && !!body.trim() && current.current.body !== text
    const before = current.current
    void ipc('chat:send', params)
      .then(async () => {
        if (current.current === before) {
          if (nextDraft) update(before.body, before.files)
          else update('', [], false)
        }
        submitted()
        await refresh()
        focus()
      })
      .catch((e) => notify(errorText(e)))
      .finally(() => {
        hold.current = false
        setSending(false)
      })
  }
  useEffect(() => {
    const add = insertion.current
    insertion.current = null
    if (!add) {
      if (route.seq === 0 || panel) focus()
      return
    }
    if (add.chatId !== thread.id) {
      notify('대화가 바뀌어 입력창에 넣지 않았어요.')
      return
    }
    const existing = current.current
    const combined = Array.from(
      new Map([...existing.files, ...(add.files ?? [])].map((f) => [f.id, f])).values()
    )
    if (combined.length > 12)
      notify('한 메시지에는 12개까지 첨부할 수 있어요. 다른 자료는 보관함에 남아요.')
    const list = combined.slice(0, 12)
    if (add.send && !thread.running && !existing.body.trim() && !existing.files.length)
      send(add.text ?? '', list)
    else {
      const combined = combineDraft(existing.body, add.text ?? '', list.length > 0)
      if (combined.error) notify(combined.error)
      else if (combined.value !== undefined) update(combined.value, list)
    }
    focus()
  }, [route.seq, composerVersion])
  const pick = (name: string) => {
    update(
      body.replace(/@[^@\s]*$/, '') +
        (body.endsWith(' ') || body.endsWith('@') || !body ? '' : ' ') +
        '@' +
        name +
        ' '
    )
    setMenu(null)
    focus()
  }
  const mention = body.match(/(?:^|\s)@([^@\s]*)$/)?.[1]
  const candidates = state.profiles.filter(
    (p) => !p.archived && p.name.toLowerCase().includes((mention ?? '').toLowerCase())
  )
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || composing.current || e.keyCode === 229) return
    if (e.key === 'Escape') {
      setMenu(null)
      return
    }
    if (menu === 'people' && e.key === 'Tab' && candidates[0]) {
      e.preventDefault()
      pick(candidates[0].name)
      return
    }
    if (
      e.key === 'Enter' &&
      !e.shiftKey &&
      (state.settings.sendOnEnter || e.ctrlKey || e.metaKey)
    ) {
      e.preventDefault()
      send()
    }
  }
  const transcript = (input: string) => {
    const draft = current.current
    if (
      state.settings.voiceAutoSend &&
      !draft.body.trim() &&
      !draft.files.length &&
      !composing.current
    )
      send(input, [], false, true)
    else {
      update([draft.body.trimEnd(), input].filter(Boolean).join(' '), draft.files)
      focus()
    }
  }
  const initListening = (yes: boolean) => {
    listen(yes)
    if (yes && state.settings.voiceAutoSend) call(true)
  }
  const endListening = () => {
    listen(false)
    call(false)
  }
  const addText = (value: string) => {
    if (value === '@') update(body + (body && !/\s$/.test(body) ? ' ' : '') + '@')
    else {
      const combined = combineDraft(body, value, files.length > 0)
      if (combined.error) notify(combined.error)
      else if (combined.value !== undefined) update(combined.value)
    }
    setMenu(null)
    focus()
  }
  return (
    <div className="composer-frame" ref={root}>
      {menu === 'people' && (
        <div className="menu mention-menu">
          <span className="fine">함께 일할 캐릭터</span>
          {candidates.map((p) => (
            <button key={p.id} onClick={() => pick(p.name)}>
              <Badge who={p} size={27} />
              {p.name}
              <span className="fine">{p.role}</span>
            </button>
          ))}
          <button onClick={() => pick('everyone')}>
            <UsersRound size={17} />
            @everyone · 모두 초대
          </button>
        </div>
      )}
      <div className={'composer ' + (first ? 'initial' : '')}>
        {!!files.length && (
          <Attachments
            files={files}
            remove={(f) =>
              update(
                body,
                files.filter((x) => x.id !== f.id)
              )
            }
          />
        )}
        {files.some((f) => f.kind === 'image') && (
          <span className="fine chip-note">
            이미지는 이름만 전달해요. Windows에서 사진을 눌러 글자를 읽을 수 있어요.
          </span>
        )}
        <textarea
          rows={1}
          ref={field}
          aria-label="메시지"
          maxLength={32000}
          value={body}
          onChange={(e) => {
            const v = e.target.value
            update(v)
            setMenu(/(?:^|\s)@[^@\s]*$/.test(v) && who.tools.includes('team') ? 'people' : null)
          }}
          onKeyDown={key}
          onCompositionStart={() => {
            composing.current = true
          }}
          onCompositionEnd={() => {
            composing.current = false
          }}
          placeholder={listening ? '듣고 있어요…' : who.name + '에게 메시지 보내기'}
        />
        <div className="composer-tools">
          <div className="composer-pop">
            <button
              className="icon-button add-item"
              title="도구와 첨부"
              aria-label="도구와 첨부"
              onClick={() => setMenu(menu === 'add' ? null : 'add')}
            >
              <Plus size={20} />
            </button>
            {menu === 'add' && (
              <div className="menu tool-menu" onClick={() => setMenu(null)}>
                {who.tools.includes('files') && (
                  <>
                    <button onClick={() => run(chooser)}>
                      <Paperclip size={17} />
                      컴퓨터에서 가져오기
                    </button>
                    <button onClick={() => open({ type: 'pick' })}>
                      <Folder size={17} />
                      보관함에서 첨부
                    </button>
                  </>
                )}
                {who.tools.includes('team') && (
                  <button onClick={() => addText('@')}>
                    <AtSign size={17} />
                    캐릭터 초대
                  </button>
                )}
                {who.tools.includes('schedule') && (
                  <button onClick={() => open({ type: 'event' })}>
                    <CalendarDays size={17} />
                    일정 추가
                  </button>
                )}
                {who.tools.includes('browser') && (
                  <button onClick={() => go('browser')}>
                    <Globe2 size={17} />
                    브라우저와 PC
                  </button>
                )}
                {who.tools.includes('tasks') && (
                  <button onClick={() => addText('/할일 ')}>
                    <Clock3 size={17} />할 일 적기
                  </button>
                )}
                {who.tools.includes('knowledge') && (
                  <button onClick={() => addText('/서재 ')}>
                    <BookOpen size={17} />
                    서재에 쓰기
                  </button>
                )}
                {who.tools.includes('memory') && (
                  <button onClick={() => addText('/기억 ')}>
                    <Heart size={17} />
                    기억하기
                  </button>
                )}
                <button onClick={() => insert({ text: '/도움', send: true })}>
                  <CircleHelp size={17} />
                  도움말
                </button>
              </div>
            )}
          </div>
          <div className="composer-pop">
            <button
              className="model-button"
              title="대화 모델"
              aria-label="대화 모델"
              onClick={() => setMenu(menu === 'model' ? null : 'model')}
            >
              {remote ? <Cloud size={15} /> : <HardDrive size={15} />}
              <span className="clip">
                {isDeskCommand(body)
                  ? '작업실 명령'
                  : basic
                    ? '기본 도우미'
                    : (provider?.name ?? '연결 확인')}
              </span>
              <ChevronDown size={13} />
            </button>
            {menu === 'model' && (
              <div className="menu model-menu">
                <p className="fine">
                  {basic
                    ? '기기의 일정·파일·메모 기능을 사용해요. 자유 대화에는 생성형 모델을 연결해 주세요.'
                    : '이 대화의 모델은 ' +
                      (provider?.name ?? '연결 끊김') +
                      '입니다. 캐릭터의 모델을 바꾸면 새 대화가 열려요.'}
                </p>
                <button onClick={() => go('settings', { tab: 'providers' })}>
                  <Settings2 size={16} />
                  모델 연결
                </button>
                <button onClick={() => go('studio', { studioId: who.id, tab: 'profile' })}>
                  <WandSparkles size={16} />
                  캐릭터 모델 선택
                </button>
              </div>
            )}
          </div>
          {body.length > 30000 && <span className="fine">{body.length} / 32,000</span>}
          <div className="grow" />
          {speaking && !locked && (
            <button className="icon-button speech-stop" title="읽기 중단" onClick={stop}>
              <AudioLines size={19} />
            </button>
          )}
          {!panel && (
            <MicButton
              onText={transcript}
              onEnd={endListening}
              onListening={initListening}
              notify={notify}
              continuous={state.settings.voiceAutoSend}
              busy={locked || speaking}
              disabled={state.companion || !!activeSheet}
              deviceId={state.settings.microphone}
            />
          )}
          {locked ? (
            <button
              className="send-button"
              aria-label="답변 중단"
              title="답변 중단"
              onClick={() => run(() => ipc('chat:stop', { id: thread.id }))}
            >
              <Square size={14} fill="currentColor" />
            </button>
          ) : (
            <button
              className="send-button"
              aria-label="보내기"
              title="보내기"
              disabled={!body.trim() && !files.length}
              onClick={() => send()}
            >
              <ArrowUp size={20} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export function Chat() {
  const { state, route, notify, run, insert } = useDesk()
  const chat = state.chats.find((c) => c.id === state.activeChat)!
  const [messages, set] = useState<Message[] | null>(null)
  const [around, context] = useState<Message[]>([])
  const located = useRef(-1)
  const initial = useRef<Pick<Thread, 'draft' | 'files'> | null>(null)
  const [more, setMore] = useState(false),
    [down, setDown] = useState(false)
  const scroll = useRef<HTMLDivElement>(null),
    follow = useRef(true),
    pages = useRef(0),
    pending = useRef(0)
  const [issue, setIssue] = useState('')
  const jump = () => {
    if (scroll.current) {
      scroll.current.scrollTop = scroll.current.scrollHeight
      setDown(false)
      follow.current = true
    }
  }
  const load = useCallback(async () => {
    const seq = ++pending.current
    try {
      const {
        messages: data,
        draft,
        files
      } = await ipc<{ messages: Message[]; draft: string; files: FileRef[] }>('chat:read', {
        id: chat.id
      })
      if (seq !== pending.current) return
      initial.current ??= { draft, files }
      set((old) => {
        if (!old?.length) return data
        const prev = old.findIndex((m) => m.id === data[0]?.id)
        const rows = data.map((m) =>
          m.state === 'stream' && m.body === '' ? old.find((o) => o.id === m.id && o.body) || m : m
        )
        return [...(prev >= 0 ? old.slice(0, prev) : []), ...rows]
      })
      if (!pages.current) setMore(data.length === 120)
    } catch (e) {
      setIssue(errorText(e))
    }
  }, [chat.id])
  useEffect(() => {
    void load()
  }, [load, chat.updated, chat.running])
  useEvents((event) => {
    if (event.kind === 'chunk' && event.message.chatId === chat.id) {
      set(
        (current) =>
          current?.map((m) =>
            m.id === event.message.id && m.state === 'stream' ? event.message : m
          ) ?? null
      )
    }
    if (event.kind === 'refresh') void load()
  })
  const target = route.message
  const inHistory = !!target && !!messages?.some((m) => m.id === target)
  const ready = !!messages
  useEffect(() => {
    let live = true
    if (ready && target && !inHistory) {
      void ipc<Message[]>('chat:around', { id: chat.id, message: target })
        .then((rows) => {
          if (live) context(rows)
        })
        .catch((e) => {
          if (live) notify(errorText(e))
        })
    } else context([])
    return () => {
      live = false
    }
  }, [target, chat.id, ready, inHistory, notify, route.seq, chat.updated])
  useLayoutEffect(() => {
    if (follow.current) jump()
    if (route.message && messages && located.current !== route.seq) {
      const item = document.getElementById('msg-' + route.message)
      if (item) {
        located.current = route.seq
        item.scrollIntoView({ block: 'center' })
        follow.current = false
        item.classList.add('searched')
      }
    }
  }, [messages, around, route.message, route.seq])
  const older = async () => {
    if (!messages?.length || !more) return
    const before = messages[0].id,
      el = scroll.current
    const rows = await ipc<Message[]>('chat:messages', { id: chat.id, before })
    if (!el) return
    const oldHeight = el.scrollHeight
    setMore(rows.length === 120)
    pages.current++
    set((old) => (old?.[0]?.id === before ? [...rows, ...old] : old))
    requestAnimationFrame(() => {
      el.scrollTop += el.scrollHeight - oldHeight
    })
  }
  if (issue) return <div className="empty">{issue}</div>
  if (!messages) return <Loading />
  const byUser = new Map(
    messages.filter((m) => m.role === 'user' && m.chatId === chat.id).map((m) => [m.id, m])
  )
  const first = !messages.length
  return (
    <div className={'chat-view ' + (first ? 'fresh' : '')}>
      {!first && (
        <div
          ref={scroll}
          className="scroll-log"
          role="log"
          aria-label={chat.title}
          onScroll={(e) => {
            const v = e.currentTarget
            follow.current = v.scrollHeight - v.scrollTop - v.clientHeight < 100
            setDown(!follow.current)
          }}
        >
          <div className="chat-column history">
            {!inHistory && target && around.some((m) => m.id === target) && (
              <div className="search-context">
                <span className="fine">검색한 메시지 앞뒤의 대화</span>
                {around
                  .filter((m) => !messages.some((row) => m.id === row.id))
                  .map((m) => (
                    <ChatMessage key={m.id} m={m} />
                  ))}
                <button className="subtle" onClick={jump}>
                  최근 대화로 <ArrowDown size={14} />
                </button>
              </div>
            )}
            {more && (
              <button className="subtle more-history" onClick={() => run(older)}>
                이전 대화 보기
              </button>
            )}
            {messages.map((m, i) => {
              const zone = state.settings.timezone,
                d = dayOf(m.created, zone)
              const original = m.parent && !chat.running ? byUser.get(m.parent) : undefined
              const marker = !i || d !== dayOf(messages[i - 1].created, zone)
              return (
                <div key={m.id}>
                  {marker && <div className="day-marker">{prettyDay(d, true)}</div>}
                  <ChatMessage
                    m={m}
                    retry={
                      original
                        ? () => insert({ text: original.body, files: original.files, send: true })
                        : undefined
                    }
                  />
                </div>
              )
            })}
          </div>
        </div>
      )}
      <div className="chat-column composer-zone">
        {first && <Welcome />}
        {!first && down && (
          <button className="latest" title="가장 아래로" onClick={jump}>
            <ArrowDown size={16} />
          </button>
        )}
        <Composer first={first} thread={{ ...chat, ...initial.current }} submitted={jump} />
        {first && <QuickStarts />}
        {!first && (
          <p className="footnote">
            {chat.providerId === 'local'
              ? '기본 도우미 · /도움으로 명령을 볼 수 있어요.'
              : '연결한 모델에 대화와 승인한 기억이 전달돼요.'}
          </p>
        )}
      </div>
    </div>
  )
}
