import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Bookmark,
  CalendarDays,
  Check,
  Clipboard,
  File,
  FilePlus2,
  FolderDown,
  Forward,
  GitBranch,
  Globe2,
  Heart,
  NotebookPen,
  RotateCw,
  Square,
  Timer,
  UsersRound,
  Volume2,
  X
} from 'lucide-react'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import { speechLine, streamText } from '../../../shared/speech'
import { ipc, useDesk, useAction, labels } from '../app'
import { Links } from '../guide/Links'
import { toolNames } from '../../../shared/guide'
import { Badge } from '../character/Character'
import { clock, prettyDay } from '../../../shared/schedule'
import type { FileRef, Message, Proposal } from '../../../shared/domain'
import type { RoomPreview } from '../../../shared/workroom'
import {
  advanceNativeChatText,
  arriveNativeChatText,
  type NativeChatTextReveal
} from '../../../shared/native-chat/transcript/row-content/native-chat-text-reveal'

export function Formatted({ text }: { text: string }) {
  const { go } = useDesk()
  return (
    <div className="formatted">
      <Markdown
        remarkPlugins={[gfm]}
        skipHtml
        components={{
          a: ({ href, children }) =>
            href?.startsWith('https://') ? (
              <button
                className="inline-url"
                title={href}
                onClick={() => go('browser', { url: href })}
              >
                {children}
              </button>
            ) : (
              <span>{children}</span>
            ),
          img: ({ alt }) => <span className="fine">{alt ? '[' + alt + ']' : '[이미지]'}</span>,
          table: ({ children }) => (
            <div className="md-table">
              <table>{children}</table>
            </div>
          )
        }}
      >
        {text}
      </Markdown>
    </div>
  )
}
export function FileChip({ file, remove }: { file: FileRef; remove?: () => void }) {
  const { who, open } = useDesk()
  const [image, set] = useState<string>()
  useEffect(() => {
    let live = true
    set(undefined)
    if (file.kind === 'image')
      void ipc<RoomPreview>('files:preview', {
        characterId: who.id,
        id: file.id,
        revision: file.revision,
        thumbnail: true
      })
        .then((p) => {
          if (live) set(p.imageUrl)
        })
        .catch(() => {})
    return () => {
      live = false
    }
  }, [who.id, file.id, file.revision])
  return (
    <span className="attachment">
      <button onClick={() => open({ type: 'file', file })} title={file.name}>
        {image ? <img alt="" src={image} /> : <File size={15} />}
        <span className="clip">{file.name}</span>
        <small>v{file.revision}</small>
      </button>
      {remove && (
        <button className="chip-remove" aria-label={file.name + ' 첨부 취소'} onClick={remove}>
          <X size={13} />
        </button>
      )}
    </span>
  )
}
export function Attachments({
  files,
  remove
}: {
  files: FileRef[]
  remove?: (file: FileRef) => void
}) {
  return (
    <div className="attachments">
      {files.map((f) => (
        <FileChip
          key={f.id + '-' + f.revision}
          file={f}
          remove={remove ? () => remove(f) : undefined}
        />
      ))}
    </div>
  )
}
function useReveal(body: string, streaming: boolean) {
  const { motion } = useDesk()
  const snap = useRef<NativeChatTextReveal>({ source: '', shown: 0, arrivals: [] })
  const [rendered, set] = useState('')
  useEffect(() => {
    if (!streaming || !motion) return
    snap.current = arriveNativeChatText(snap.current, body, performance.now())
    let handle = 0
    const play = (ts: number) => {
      const step = (snap.current = advanceNativeChatText(snap.current, ts, 100))
      set(step.source.slice(0, step.shown))
      if (step.arrivals.length) handle = requestAnimationFrame(play)
    }
    handle = requestAnimationFrame(play)
    return () => cancelAnimationFrame(handle)
  }, [body, streaming, motion])
  return streaming && motion ? rendered : body
}
function ProposalCard({ message: m, proposal: p }: { message: Message; proposal: Proposal }) {
  const { open, go, notify } = useDesk()
  const { busy, act } = useAction()
  const decide = (accept: boolean) =>
    act(async () => {
      await ipc('chat:decide', { id: m.id, accept })
      if (accept)
        notify(
          p.action === 'task'
            ? p.finish
              ? '할 일을 마쳤어요.'
              : '할 일에 추가했어요.'
            : p.action === 'knowledge'
              ? '지식 서재에 저장했어요.'
              : p.action === 'lookup'
                ? '작업실에서 확인했어요.'
                : p.action === 'note'
                  ? '보관함에 저장했어요.'
                  : p.action === 'focus'
                    ? '집중 시간을 시작했어요.'
                    : '기억에 추가했어요.'
        )
    })
  if (p.action === 'navigate')
    return (
      <button
        className="subtle"
        onClick={() =>
          go(p.view, {
            day: p.day,
            task: p.task,
            toolName: p.toolName,
            tab: p.tab ?? (p.view === 'settings' ? 'providers' : undefined)
          })
        }
      >
        {p.view === 'files' && p.tab === 'organize'
          ? '정리 제안 보기'
          : p.view === 'settings' && !p.tab
            ? '모델 연결하기'
            : p.view === 'calendar'
              ? '달력 보기'
              : labels[p.view] + ' 열기'}
        <Forward size={15} />
      </button>
    )
  if (p.action === 'browser')
    return (
      <button className="subtle" onClick={() => go('browser', { url: p.url, task: p.task })}>
        <Globe2 size={16} />
        {p.window ? '지원 창 확인하기' : '주소 확인하기'}
      </button>
    )
  if (p.action === 'task' || p.action === 'knowledge' || p.action === 'lookup') {
    const title = p.action === 'lookup' ? toolNames[p.tool] : p.title
    const view = p.action === 'task' ? 'tasks' : 'knowledge'
    const detail =
      p.action === 'lookup'
        ? p.query
        : p.action === 'knowledge'
          ? p.body
          : (p.due ? '마감 ' + prettyDay(p.due, true) + ' · ' : '') +
            (p.finish ? '완료로 이동' : (p.expectedProject?.name ?? '내 할 일') + '에 추가')
    const label =
      p.action === 'lookup'
        ? '조회하기'
        : p.action === 'knowledge'
          ? '서재에 저장'
          : p.finish
            ? '완료로 이동'
            : '할 일 추가'
    return (
      <div className="proposal">
        <span className="proposal-icon">
          {p.action === 'task' ? <Check size={20} /> : <NotebookPen size={19} />}
        </span>
        <div className="grow">
          <b>{title}</b>
          {detail && detail !== title && <p className="review-note fine">{detail}</p>}
        </div>
        {m.decision ? (
          m.decision === 'accepted' && p.action !== 'lookup' ? (
            <button className="subtle" onClick={() => go(view, { tab: p.createdId })}>
              <Check size={14} />
              {labels[view]}에서 보기
            </button>
          ) : (
            <span className="fine">{m.decision === 'accepted' ? '확인함' : '건너뜀'}</span>
          )
        ) : (
          <div className="row">
            <button className="primary" disabled={busy} onClick={() => decide(true)}>
              {label}
            </button>
            <button
              className="icon-button"
              disabled={busy}
              aria-label="제안 건너뛰기"
              onClick={() => decide(false)}
            >
              <X size={16} />
            </button>
          </div>
        )}
      </div>
    )
  }
  const [Icon, title, label, submit] =
    p.action === 'event'
      ? ([
          CalendarDays,
          p.draft.title,
          '일정 검토',
          () => open({ type: 'event', draft: p.draft, proposal: m.id })
        ] as const)
      : p.action === 'team'
        ? ([
            UsersRound,
            p.brief || '함께 할 일',
            '참여자 선택',
            () =>
              act(async () => {
                let files = p.files
                if (!files && m.parent) {
                  const history = await ipc<Message[]>('chat:messages', {
                    id: m.chatId,
                    before: m.id
                  })
                  const original = history.find(
                    (row) => row.id === m.parent && row.role === 'user' && row.chatId === m.chatId
                  )
                  if (!original) {
                    notify('원래 요청을 확인할 수 없어요. 자료와 함께 다시 요청해 주세요.')
                    return
                  }
                  files = original.files
                }
                open({
                  type: 'job',
                  draft: {
                    owner: m.sender,
                    members: p.members,
                    brief: p.brief,
                    chatId: m.chatId,
                    files: files ?? []
                  },
                  proposal: m.id
                })
              })
          ] as const)
        : p.action === 'note'
          ? ([NotebookPen, p.name, '저장', () => decide(true)] as const)
          : p.action === 'focus'
            ? ([Timer, p.title + ' · ' + p.minutes + '분', '시작', () => decide(true)] as const)
            : ([Heart, p.text, '기억하기', () => decide(true)] as const)
  return (
    <div className="proposal">
      <span className="proposal-icon">
        <Icon size={19} />
      </span>
      <div className="grow">
        <b>{title}</b>
        {p.action === 'event' && (
          <p className="fine">
            {prettyDay(p.draft.day, true)} ·{' '}
            {p.draft.allDay ? '종일' : p.draft.time + ' · ' + p.draft.duration + '분'}
          </p>
        )}
      </div>
      {m.decision ? (
        <span className="fine">
          {m.decision === 'accepted' ? (
            <>
              <Check size={14} /> 확인함
            </>
          ) : (
            '건너뜀'
          )}
        </span>
      ) : (
        <div className="row">
          <button className="primary" disabled={busy} onClick={submit}>
            {label}
          </button>
          <button
            className="icon-button"
            onClick={() => decide(false)}
            disabled={busy}
            aria-label="제안 건너뛰기"
          >
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  )
}
function Action({
  title,
  children,
  onClick,
  active = false
}: {
  title: string
  children: ReactNode
  onClick: () => void
  active?: boolean
}) {
  return (
    <button
      className={'icon-button ' + (active ? 'marked' : '')}
      title={title}
      aria-label={title}
      onClick={onClick}
    >
      {children}
    </button>
  )
}
export const ChatMessage = memo(function ChatMessage({
  m,
  retry
}: {
  m: Message
  retry?: () => void
}) {
  const { state, who, speak, stop, speaking, run, notify, activate, go, open } = useDesk()
  const user = m.role === 'user'
  const streaming = m.state === 'stream'
  const text = useReveal(streaming ? streamText(m.body) : m.body, streaming)
  const person = state.profiles.find((c) => c.id === m.sender) ?? who
  const line = speechLine(m, person.voice)
  const at = clock(m.created, state.settings.timezone)
  const ready = m.state === 'ready'
  const copy = () =>
    run(async () => {
      await navigator.clipboard.writeText(m.body)
      notify('복사했어요.')
    })
  const branch = () =>
    run(async () => {
      const c = await ipc('chat:branch', { id: m.id })
      await activate(c.owner, c.id)
    })
  return (
    <article className={'turn ' + (user ? 'mine' : 'theirs') + ' ' + m.state} id={'msg-' + m.id}>
      {!user && <Badge who={person} size={35} />}
      <div className="turn-content">
        {!user && (
          <header>
            <b>{person.name}</b>
            <time>{at}</time>
            {streaming && <span>작성 중</span>}
          </header>
        )}
        {!!m.files?.length && <Attachments files={m.files} />}
        {streaming && !text ? (
          <div className="think-dots" aria-label="생각하는 중">
            <i />
            <i />
            <i />
          </div>
        ) : user ? (
          <div className="question">{text}</div>
        ) : m.state === 'error' ? (
          <p className="error-note">{text}</p>
        ) : (
          <Formatted text={text} />
        )}
        {!!m.references?.length && who.tools.includes('files') && (
          <details className="local-sources">
            <summary>첨부한 자료의 원본 보기</summary>
            <Links items={m.references} show={8} />
          </details>
        )}
        {!!m.hits?.length && <Links items={m.hits} preview />}
        {m.proposal && <ProposalCard message={m} proposal={m.proposal} />}
        {m.speech && (
          <details className="fine">
            <summary>{m.speechLanguage === 'ja' ? '일본어' : '영어'} 음성 문장</summary>
            {m.speech}
          </details>
        )}
        {m.jobId && (
          <button className="subtle turn-job" onClick={() => go('team', { jobId: m.jobId })}>
            <UsersRound size={15} />
            작업 과정 보기
          </button>
        )}
        {!streaming && (
          <div className="turn-tools">
            {user && <time>{at}</time>}
            {ready && (
              <>
                <Action title="복사" onClick={copy}>
                  <Clipboard size={15} />
                </Action>
                {!user && (
                  <Action
                    title={speaking ? '읽기 중단' : '소리 내어 읽기'}
                    onClick={() =>
                      speaking
                        ? stop()
                        : line
                          ? speak(line, person.voice)
                          : notify('이 답변에는 선택한 목소리의 언어로 된 문장이 없어요.')
                    }
                  >
                    {speaking ? <Square size={14} /> : <Volume2 size={16} />}
                  </Action>
                )}
                <Action
                  title={m.star ? '저장한 대화에서 빼기' : '대화에 표시해 두기'}
                  active={m.star}
                  onClick={() => run(() => ipc('chat:star', { id: m.id }))}
                >
                  <Bookmark size={15} fill={m.star ? 'currentColor' : 'none'} />
                </Action>
                {who.tools.includes('tasks') && (
                  <Action title="할 일 초안 만들기" onClick={() => go('tasks', { task: m.body })}>
                    <Check size={15} />
                  </Action>
                )}
                {who.tools.includes('knowledge') && (
                  <Action
                    title="서재 노트 초안 만들기"
                    onClick={() => go('knowledge', { task: m.body })}
                  >
                    <NotebookPen size={15} />
                  </Action>
                )}
                <Action title="여기서 새 대화" onClick={branch}>
                  <GitBranch size={15} />
                </Action>
                <Action
                  title="보관함에 메모 저장"
                  onClick={() =>
                    run(async () => {
                      await ipc('chat:save', { id: m.id })
                      notify('보관함에 대화 노트를 만들었어요.', {
                        label: '열기',
                        do: () => go('files')
                      })
                    })
                  }
                >
                  <FilePlus2 size={16} />
                </Action>
                {!user && (
                  <Action
                    title="문서로 내보내기"
                    onClick={() =>
                      open({ type: 'publish', source: 'message', id: m.id, markdown: m.body })
                    }
                  >
                    <FolderDown size={15} />
                  </Action>
                )}
              </>
            )}
            {retry && !user && !m.jobId && (
              <Action title="다시 요청" onClick={retry}>
                <RotateCw size={15} />
              </Action>
            )}
          </div>
        )}
      </div>
    </article>
  )
})
