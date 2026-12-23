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
import { tr } from '@aibo/words'
import { mentionsName } from '../feed.ts'
import type { Chat, useFeed, Row } from '../feed.ts'
import { useData } from '../shared.tsx'
import { draftKey, useDraft } from './preferences.ts'
import { useBuzz } from './context.ts'
import { Markdown } from './markdown.tsx'
import { useUploads } from './attachments.tsx'

export const emoji = [
  ['👍', tr('like thumbsup')],
  ['❤️', tr('heart love')],
  ['🎉', tr('celebrate tada')],
  ['👀', tr('look eyes')],
  ['✅', tr('done check')],
  ['🙏', tr('thanks pray')],
  ['🔥', tr('fire')],
  ['👏', tr('clap')],
  ['😂', tr('laugh joy')],
  ['😊', tr('smile')],
  ['💡', tr('idea bulb')],
  ['🚀', tr('rocket')],
  ['🤔', tr('think thinking')],
  ['🙌', tr('hooray raised')],
  ['💯', tr('hundred')],
  ['⭐', tr('star')],
  ['😢', tr('cry tears')],
  ['👋', tr('hello wave')],
  ['📝', tr('note memo')],
  ['☕', tr('coffee')],
  ['🤝', tr('handshake shake')],
  ['💪', tr('strong muscle')],
  ['🎯', tr('goal target')],
  ['👌', tr('okay ok')]
]
const commands = [
  ['search', tr('Search this conversation')],
  ['pins', tr('Pinned messages')],
  ['members', tr('About this conversation')],
  ['attach', tr('Attach file')],
  ['agent', tr('Mention Aibo')],
  ['settings', tr('Conversation preferences')]
]
const formats: [string, ReactNode, string, string, string?][] = [
  [tr('Bold'), <Bold />, '**', '**', 'b'],
  [tr('Italic'), <Italic />, '*', '*', 'i'],
  [tr('Strikethrough'), <Strikethrough />, '~~', '~~', 's'],
  [tr('Inline code'), <Code />, '`', '`', 'e'],
  [tr('Code block'), <CodeXml />, '```\n', '\n```'],
  [tr('Quote'), <MessageSquareQuote />, '> ', ''],
  [tr('Bulleted list§message'), <List />, '- ', ''],
  [tr('Numbered list'), <ListOrdered />, '1. ', '']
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
  const companion = companionName === tr('Aibo') ? undefined : companionName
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
      value: tr('@Aibo'),
      label: tr('@Aibo'),
      companion,
      hint: room.projectId ? tr('Sum up threads, look up issues') : tr('Sum up threads')
    })
    for (const person of w.people) {
      const joined = members.some((m) => m.userId === person.id)
      if (!joined && room.kind !== 'public' && !query) continue
      choices.push({
        value: '@' + person.name,
        label: '@' + person.name,
        hint: joined ? tr('In this conversation') : tr('Not a member')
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
    } else replace(start, caret, choice.value === 'agent' ? tr('@Aibo ') : choice.value + ' ')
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
    const content = room.isSolo && !hasAgent ? tr('@Aibo {body}', { body }) : body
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
          {tr('Drop here to attach')}
        </div>
      )}
      {!!matches.length && (
        <div
          className="aw-suggest"
          role="listbox"
          aria-label={
            trigger === '@' ? tr('Suggested mentions') : trigger === ':' ? tr('Emoji') : tr('Commands')
          }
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
            {tr('The draft changed in another window.')}
            <button onClick={editor.load}>{tr('Load the saved one')}</button>
            <button onClick={editor.keep}>{tr('Keep my draft')}</button>
          </div>
        )}
        {editor.temporary && <small>{tr('This draft is only kept in this window.')}</small>}
        {room.isSolo && (
          <small>
            <Sparkles /> {tr('Send to Aibo{note}', { note: companion && ' · ' + companion })}
          </small>
        )}
        {draft.target && (
          <div className="bz-context">
            <div>
              {replying ? (
                <>
                  {tr('Reply to {nameOf}', { nameOf: nameOf(replying.authorId) })}
                  <p>{replying.contentMd}</p>
                </>
              ) : targetData.error ? (
                tr("Can't find what you are replying to.")
              ) : (
                tr('Checking who you reply to…')
              )}
            </div>
            <button
              aria-label={tr("Don't reply to a message")}
              onClick={() => change({ target: undefined })}
            >
              <X />
            </button>
          </div>
        )}
        {outside.map((x) => (
          <div key={x.id}>
            <span>
              {tr("{name} isn't in this conversation and won't be told. {note}", {
                name: x.name,
                note:
                  canInvite &&
                  room.kind === 'private' &&
                  tr('Inviting them also shows them what was written before.')
              })}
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
                {tr('Invite when I send')}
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
            {tr('Send this message to Aibo and get a reply in the conversation{note}', {
              note: companion && ' · ' + companion
            })}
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
            title={tr('Preview formatting')}
            aria-label={tr('Preview formatting')}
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
        aria-label={parent ? tr('Reply in thread') : tr('Message')}
        placeholder={
          parent
            ? tr('Reply in this thread')
            : room.isSolo
              ? tr('Ask {companionName}', { companionName })
              : tr('Message {note}{name}', { note: dm ? '' : '#', name: room.name })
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
        <button
          aria-label={tr('Attach file')}
          title={tr('Attach file')}
          onClick={() => files.current?.click()}
        >
          <Paperclip />
        </button>
        {prefs.format && (
          <button
            aria-label={tr('Formatting')}
            title={tr('Formatting')}
            aria-pressed={tools}
            onClick={() => showTools(!tools)}
          >
            <Type />
          </button>
        )}
        <button aria-label={tr('Emoji')} title={tr('Emoji')} onClick={() => insert(':')}>
          <Smile />
        </button>
        <button aria-label={tr('Mentions')} title={tr('Mentions')} onClick={() => insert('@')}>
          <AtSign />
        </button>
        <button
          aria-label={tr('Commands')}
          title={tr('Commands')}
          onClick={() => {
            if (text.trim()) replace(0, 0, '/ ', 1, 1, true)
            else insert('/')
          }}
        >
          <Slash />
        </button>
        <small>
          {prefs.modEnter ? tr('⌘/Ctrl + Enter to send') : tr('Shift + Enter for a new line')}
        </small>
        <button
          className="aw-primary"
          disabled={blocked}
          aria-label={parent ? tr('Send reply') : tr('Send')}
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
          {tr('Also send to the channel')}
        </label>
      )}
    </div>
  )
}
