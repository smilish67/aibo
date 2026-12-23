/*
 * Buzz App, Block, Inc. and Buzz contributors. Apache-2.0.
 * Changed for Aibo on 2026-12-18. Adapted composition, shortcut order, send guards, conflict controls and explicit invitations to an Aibo textarea and a single assistant.
 * 2026-12-20: Allow choosing channel sharing before typing a direct reply.
 * 2026-12-20: Show the active companion alongside the existing mention and Solo controls.
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/MessageComposer.tsx
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/useOutsideMentions.tsx
 * See docs/ux/buzz-implementation.md for scope and NOTICE.
 */
import { useSuggestionBounds } from './surface.ts'
import { flushSync } from 'react-dom'
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import {
  AtSign,
  Bold,
  Code,
  CodeXml,
  Eye,
  Italic,
  List,
  ListOrdered,
  MessageSquareQuote,
  Paperclip,
  SendHorizontal,
  Slash,
  Smile,
  Sparkles,
  Strikethrough,
  X,
  Type
} from 'lucide-react'
import { mentionsName } from '../feed.ts'
import type { Chat, useFeed, Row } from '../feed.ts'
import { useData } from '../shared.tsx'
import { draftKey, useDraft } from './preferences.ts'
import { useBuzz } from './context.ts'
import { Markdown } from './markdown.tsx'
import { useUploads } from './attachments.tsx'

export const emoji = [
  ['👍', '좋아요 thumbsup'],
  ['❤️', '하트 heart'],
  ['🎉', '축하 tada'],
  ['👀', '확인 eyes'],
  ['✅', '완료 check'],
  ['🙏', '감사 pray'],
  ['🔥', '불 fire'],
  ['👏', '박수 clap'],
  ['😂', '웃음 joy'],
  ['😊', '미소 smile'],
  ['💡', '아이디어 bulb'],
  ['🚀', '로켓 rocket'],
  ['🤔', '생각 thinking'],
  ['🙌', '만세 raised'],
  ['💯', '백점 hundred'],
  ['⭐', '별 star'],
  ['😢', '눈물 cry'],
  ['👋', '인사 wave'],
  ['📝', '메모 memo'],
  ['☕', '커피 coffee'],
  ['🤝', '악수 shake'],
  ['💪', '힘 muscle'],
  ['🎯', '목표 target'],
  ['👌', '오케이 ok']
]
const commands = [
  ['search', '대화 검색'],
  ['pins', '고정 메시지'],
  ['members', '대화 정보'],
  ['attach', '파일 첨부'],
  ['agent', '아이보 멘션'],
  ['settings', '대화 환경설정']
]
const formats: [string, ReactNode, string, string, string?][] = [
  ['굵게', <Bold />, '**', '**', 'b'],
  ['기울임', <Italic />, '*', '*', 'i'],
  ['취소선', <Strikethrough />, '~~', '~~', 's'],
  ['인라인 코드', <Code />, '`', '`', 'e'],
  ['코드 블록', <CodeXml />, '```\n', '\n```'],
  ['인용', <MessageSquareQuote />, '> ', ''],
  ['글머리 목록', <List />, '- ', ''],
  ['번호 목록', <ListOrdered />, '1. ', '']
]
type Choice = { value: string; label: string; hint: string; companion?: string }
export function Composer({
  chat,
  feed,
  target,
  consume
}: {
  chat: Chat
  feed: ReturnType<typeof useFeed>
  target?: Row
  consume: () => void
}) {
  const { p, w, room, parent, members } = chat
  const { prefs, nameOf, companionName } = useBuzz()
  const companion = companionName === '아이보' ? undefined : companionName
  const editor = useDraft(draftKey(p, room, parent))
  const { draft, change, conflict } = editor
  const text = draft.text
  const uploads = useUploads(chat, editor)
  const input = useRef<HTMLTextAreaElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  const [active, index] = useState(0)
  const [caret, move] = useState(text.length)
  const [open, suggest] = useState(false)
  const [preview, showPreview] = useState(false)
  const [tools, showTools] = useState(true)
  const [selected, invite] = useState<string[]>([])
  const [includeAgent, allowAgent] = useState(false)
  const dm = room.kind.endsWith('dm')
  const hasAgent = /(?:^|\s)@(?:아이보|aibo|아마데우스|amadeus)(?=$|[\s,.!?，。])/iu.test(text)
  const outside = w.people.filter(
    (person) =>
      person.id !== p.userId &&
      !members.some((m) => m.userId === person.id) &&
      mentionsName(text, person.name)
  )
  const canInvite = !dm && !room.isSolo && p.userId === room.createdBy
  const targetData = useData<Row>(
    p.client,
    draft.target ? w.path + '/messages/' + draft.target : undefined,
    w.version
  )
  const replying =
    targetData.data?.channelId === room.id && targetData.data.parentMessageId === parent
      ? targetData.data
      : undefined
  const token = open ? text.slice(0, caret).match(/(?:^|\s)([@:/])([^\s@:/]*)$/) : null
  const trigger = token?.[1],
    query = token?.[2].toLowerCase() ?? ''
  const choices: Choice[] = []
  if (trigger === '@') {
    choices.push({
      value: '@아이보',
      label: '@아이보',
      companion,
      hint: room.projectId ? '스레드 정리와 이슈 조회' : '스레드 정리'
    })
    for (const person of w.people) {
      const joined = members.some((m) => m.userId === person.id)
      if (!joined && room.kind !== 'public' && !query) continue
      choices.push({
        value: '@' + person.name,
        label: '@' + person.name,
        hint: joined ? '참여자' : '미가입'
      })
    }
  } else if (trigger === ':') {
    for (const [value, hint] of emoji) choices.push({ value, label: value, hint })
  } else if (trigger === '/' && text.trimStart().startsWith('/')) {
    for (const [value, hint] of commands) {
      if (value === 'pins' && room.isSolo) continue
      choices.push({
        value,
        label: '/' + value,
        hint,
        companion: value === 'agent' ? companion : undefined
      })
    }
  }
  const matches = choices
    .filter((c) => (c.label + ' ' + c.hint).toLowerCase().includes(query))
    .slice(0, 24)
  useSuggestionBounds(input, !!matches.length)
  const picked = active < matches.length ? active : 0
  const blocked =
    (!!draft.target && !replying) ||
    conflict ||
    uploads.blocked ||
    (!text.trim() && !draft.files.length) ||
    (hasAgent && dm && !includeAgent)
  useEffect(() => {
    if (!target) return
    change({ target: target.id, share: false })
    input.current?.focus()
    consume()
  }, [target])
  useEffect(() => {
    if (!hasAgent) allowAgent(false)
  }, [hasAgent])
  useEffect(() => {
    if (selected.some((id) => !outside.some((x) => x.id === id)))
      invite(selected.filter((id) => outside.some((x) => x.id === id)))
  }, [text, members])
  useLayoutEffect(() => {
    const el = input.current!
    el.style.height = '0px'
    el.style.height = el.scrollHeight + 'px'
  }, [text])
  useEffect(() => {
    if (parent) input.current?.focus({ preventScroll: true })
  }, [parent])
  useEffect(() => {
    if (!matches.length) return
    input.current
      ?.closest('.aw-composer')
      ?.querySelector('[aria-selected=true]')
      ?.scrollIntoView({ block: 'nearest' })
  }, [picked, matches.length])
  function replace(
    start: number,
    end: number,
    value: string,
    selectStart = start + value.length,
    selectEnd = selectStart,
    offer = false
  ) {
    if (text.length + value.length - end + start > 32768) return
    flushSync(() => change({ text: text.slice(0, start) + value + text.slice(end) }))
    move(selectEnd)
    index(0)
    suggest(offer)
    input.current?.focus()
    input.current?.setSelectionRange(selectStart, selectEnd)
  }
  function insert(mark: string) {
    const el = input.current!
    const at = el.selectionStart
    replace(
      at,
      el.selectionEnd,
      (at && !/\s/.test(text[at - 1]) ? ' ' : '') + mark,
      undefined,
      undefined,
      true
    )
  }
  function complete(choice: Choice) {
    if (!token) return
    const start = caret - token[2].length - 1
    if (trigger === '/' && choice.value !== 'agent') {
      replace(start, caret, '')
      if (choice.value === 'attach') files.current?.click()
      else chat.onCommand(choice.value)
    } else replace(start, caret, choice.value === 'agent' ? '@아이보 ' : choice.value + ' ')
  }
  function format(before: string, after: string) {
    const el = input.current!
    let start = el.selectionStart
    const end = el.selectionEnd
    if (!after) start = text.lastIndexOf('\n', start - 1) + 1
    const value = text.slice(start, end)
    if (
      after &&
      text.slice(start - before.length, start) === before &&
      text.slice(end, end + after.length) === after
    ) {
      replace(
        start - before.length,
        end + after.length,
        value,
        start - before.length,
        end - before.length
      )
    } else if (!after) {
      const lines = value
        .split('\n')
        .map((line, i) => (before === '1. ' ? i + 1 + '. ' : before) + line)
        .join('\n')
      replace(start, end, lines)
    } else replace(start, end, before + value + after, start + before.length, end + before.length)
  }
  function submit() {
    if (blocked || composing.current || !editor.ready() || input.current?.closest('[inert]')) return
    const body = text.trim() || draft.files.map((f) => f.filename).join(', ')
    const content = room.isSolo && !hasAgent ? '@아이보 ' + body : body
    feed.send(
      content,
      draft.files,
      draft.target,
      draft.share,
      canInvite ? outside.filter((x) => selected.includes(x.id)).map((x) => x.id) : []
    )
    editor.clear()
    uploads.clear()
    invite([])
    allowAgent(false)
    suggest(false)
    showPreview(false)
    move(0)
    input.current?.focus()
  }
  function keys(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composing.current) return
    const mod = event.ctrlKey || event.metaKey
    if (event.key === 'Enter' && event.repeat) {
      event.preventDefault()
      return
    }
    if (matches.length && !mod && !event.shiftKey) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        suggest(false)
        return
      }
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault()
        index((picked + matches.length + (event.key === 'ArrowDown' ? 1 : -1)) % matches.length)
        return
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        complete(matches[picked])
        return
      }
    }
    if (
      event.key === 'ArrowUp' &&
      !mod &&
      !event.altKey &&
      !event.shiftKey &&
      !event.repeat &&
      !text &&
      !draft.files.length
    ) {
      const latest = Array.from(
        feed.list.current?.querySelectorAll<HTMLElement>('article[data-delivery=sent]') ?? []
      ).at(-1)
      if (latest) {
        event.preventDefault()
        latest.focus()
      }
      return
    }
    if (mod && prefs.format) {
      const matching = formats.find(
        (f) => f[4] === event.key.toLowerCase() && (f[4] !== 's' || event.shiftKey)
      )
      if (matching) {
        event.preventDefault()
        format(matching[2], matching[3])
        return
      }
    }
    if (event.key !== 'Enter' || event.shiftKey || event.altKey) return
    if (mod) {
      event.preventDefault()
      submit()
      return
    }
    const el = event.currentTarget
    const at = el.selectionStart
    const line = text.slice(0, at).split('\n').at(-1)!
    const list = line.match(/^(\s*)([-*]|(\d{1,6})\.) (.*)$/)
    if (list && prefs.format) {
      event.preventDefault()
      if (!list[4]) replace(at - line.length, at, '')
      else
        replace(
          at,
          el.selectionEnd,
          '\n' + list[1] + (list[3] ? Number(list[3]) + 1 + '.' : list[2]) + ' '
        )
      return
    }
    if (!prefs.modEnter) {
      event.preventDefault()
      submit()
    }
  }
  useEffect(() => {
    const area = input.current!.closest<HTMLElement>('.bz-pane')!
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files') && !area.closest('[inert]')) {
        e.preventDefault()
        uploads.drag(true)
      }
    }
    const leave = (e: DragEvent) => {
      if (!area.contains(e.relatedTarget as Node | null)) uploads.drag(false)
    }
    const drop = (e: DragEvent) => {
      uploads.drag(false)
      if (e.dataTransfer?.files.length && !area.closest('[inert]')) {
        e.preventDefault()
        uploads.add(e.dataTransfer.files)
      }
    }
    area.addEventListener('dragover', over)
    area.addEventListener('dragleave', leave)
    area.addEventListener('drop', drop)
    return () => {
      area.removeEventListener('dragover', over)
      area.removeEventListener('dragleave', leave)
      area.removeEventListener('drop', drop)
    }
  })
  return (
    <div
      className="aw-composer"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) suggest(false)
      }}
    >
      {uploads.dragging && (
        <div className="bz-drop">
          <Paperclip />
          여기에 놓아 첨부
        </div>
      )}
      {!!matches.length && (
        <div
          className="aw-suggest"
          role="listbox"
          aria-label={trigger === '@' ? '멘션 추천' : trigger === ':' ? '이모지' : '명령어'}
        >
          {matches.map((m, i) => (
            <button
              key={i}
              role="option"
              aria-label={m.label}
              aria-description={m.companion}
              aria-selected={i === picked}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => complete(m)}
            >
              {m.label}
              {m.companion && ' · ' + m.companion}
              <small>{m.hint}</small>
            </button>
          ))}
        </div>
      )}
      <div className="bz-tray">
        {conflict && (
          <div role="alert">
            다른 창에서 초안이 변경됐어요.<button onClick={editor.load}>저장본 불러오기</button>
            <button onClick={editor.keep}>내 초안 유지</button>
          </div>
        )}
        {editor.temporary && <small>이 초안은 현재 창에서만 유지돼요.</small>}
        {room.isSolo && (
          <small>
            <Sparkles /> 아이보에게 보내기{companion && ' · ' + companion}
          </small>
        )}
        {draft.target && (
          <div className="bz-context">
            <div>
              {replying ? (
                <>
                  {nameOf(replying.authorId)} 님에게 답글<p>{replying.contentMd}</p>
                </>
              ) : targetData.error ? (
                '답글 대상을 찾을 수 없어요.'
              ) : (
                '대상 확인 중…'
              )}
            </div>
            <button aria-label="답글 지정 취소" onClick={() => change({ target: undefined })}>
              <X />
            </button>
          </div>
        )}
        {outside.map((x) => (
          <div key={x.id}>
            <span>
              {x.name} 님은 미가입 상태라 알림을 받지 못해요.{' '}
              {canInvite && room.kind === 'private' && '초대하면 이전 기록도 공개돼요.'}
            </span>
            {canInvite && (
              <label>
                <input
                  type="checkbox"
                  checked={selected.includes(x.id)}
                  onChange={(e) =>
                    invite(e.target.checked ? [...selected, x.id] : selected.filter((id) => id !== x.id))
                  }
                />
                전송할 때 초대
              </label>
            )}
          </div>
        ))}
        {hasAgent && dm && (
          <label>
            <input
              type="checkbox"
              checked={includeAgent}
              onChange={(e) => allowAgent(e.target.checked)}
            />
            이 메시지를 아이보에게 보내고 대화에 답글 받기{companion && ' · ' + companion}
          </label>
        )}
        {uploads.tray}
        {preview && prefs.format && text && <Markdown text={text} />}
      </div>
      {tools && prefs.format && (
        <div className="bz-tools">
          {formats.map(([label, icon, before, after]) => (
            <button
              key={label}
              title={label}
              aria-label={label}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => format(before, after)}
            >
              {icon}
            </button>
          ))}
          <button
            title="서식 미리 보기"
            aria-label="서식 미리 보기"
            aria-pressed={preview}
            onClick={() => showPreview(!preview)}
          >
            <Eye />
          </button>
        </div>
      )}
      <textarea
        rows={1}
        ref={input}
        maxLength={room.isSolo ? 32760 : 32768}
        value={text}
        aria-label={parent ? '스레드 답장' : '메시지'}
        placeholder={
          parent
            ? '스레드에 답장'
            : room.isSolo
              ? companionName + '에게 요청하기'
              : (dm ? '' : '#') + room.name + '에 메시지 보내기'
        }
        onChange={(e) => {
          change({ text: e.target.value })
          move(e.target.selectionStart)
          index(0)
          suggest(!composing.current)
        }}
        onSelect={(e) => move(e.currentTarget.selectionStart)}
        onCompositionStart={() => {
          composing.current = true
          suggest(false)
        }}
        onCompositionEnd={(e) => {
          composing.current = false
          move(e.currentTarget.selectionStart)
          suggest(true)
        }}
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            e.preventDefault()
            uploads.add(e.clipboardData.files)
          }
        }}
        onKeyDown={keys}
      />
      <div className="bz-controls">
        <input
          type="file"
          multiple
          hidden
          ref={files}
          onChange={(e) => {
            if (e.target.files) uploads.add(e.target.files)
            e.target.value = ''
          }}
        />
        <button aria-label="파일 첨부" title="파일 첨부" onClick={() => files.current?.click()}>
          <Paperclip />
        </button>
        {prefs.format && (
          <button
            aria-label="서식 도구"
            title="서식 도구"
            aria-pressed={tools}
            onClick={() => showTools(!tools)}
          >
            <Type />
          </button>
        )}
        <button aria-label="이모지" title="이모지" onClick={() => insert(':')}>
          <Smile />
        </button>
        <button aria-label="멘션" title="멘션" onClick={() => insert('@')}>
          <AtSign />
        </button>
        <button
          aria-label="명령어"
          title="명령어"
          onClick={() => {
            if (text.trim()) replace(0, 0, '/ ', 1, 1, true)
            else insert('/')
          }}
        >
          <Slash />
        </button>
        <small>{prefs.modEnter ? '⌘/Ctrl + Enter로 전송' : 'Shift + Enter로 줄바꿈'}</small>
        <button
          className="aw-primary"
          disabled={blocked}
          aria-label={parent ? '답장 보내기' : '보내기'}
          onClick={submit}
        >
          <SendHorizontal />
        </button>
      </div>
      {parent && !draft.target && !dm && !room.isSolo && (
        <label className="bz-share">
          <input
            type="checkbox"
            checked={!!draft.share}
            onChange={(e) => change({ share: e.target.checked })}
          />
          채널에도 보내기
        </label>
      )}
    </div>
  )
}
