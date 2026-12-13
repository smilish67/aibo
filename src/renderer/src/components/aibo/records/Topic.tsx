import { ChannelAssignment } from '../sessions/ChannelAssignment'
import { TeamAssignment } from '../sessions/TeamAssignment'
import { useState } from 'react'
import { BookOpen, ListChecks, MessageSquare, Paperclip, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Attachment, FileChoice, stamp } from './controls'
import { channelOrigin } from '../sessions/delegation'
import { channelSource } from './citation'
import {
  newMessage,
  newTicket,
  sourceDraft,
  type Channel,
  type FileRef,
  type Message,
  type RecordsViewProps,
  type Thread
} from './model'
import { useTranslate } from '@/i18n/use-translate'

export function MessageComposer({
  view,
  channel,
  onSend,
  reply = false
}: {
  view: RecordsViewProps
  channel: Channel
  onSend: (m: Message) => void
  reply?: boolean
}) {
  const t = useTranslate()
  const [input, setInput] = useState('')
  const [attachment, attach] = useState<FileRef>()
  const clean = input.trim() || (attachment ? '파일 첨부' : '')
  const missing = attachment && !view.files.some((item) => item.id === attachment.id)
  const label = `#${channel.title}${reply ? '에 답글' : '에 새 글'}`
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (!clean || missing) {
          return
        }
        const file = attachment
          ? { id: attachment.id, title: attachment.title, areaId: view.areaId }
          : undefined
        onSend(newMessage(clean, file))
        setInput('')
        attach(undefined)
      }}
    >
      <Textarea
        rows={2}
        value={input}
        aria-label={label}
        placeholder={label}
        onChange={(e) => setInput(e.target.value)}
      />
      {attachment && (
        <p className="text-xs text-muted-foreground">
          {missing
            ? t('aibo.cant_link_this_file_a1a8ee', 'Can’t link this file.')
            : t(
                'aibo.will_show_the_file_name_ceaa1b',
                '#{{value0}} will show the file name and link for “{{value1}}”.',
                { value0: channel.title, value1: attachment.title }
              )}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <FileChoice value={attachment} files={view.files} onChange={attach} />
        {!reply && !attachment && clean.startsWith('@') && view.assignment && (
          <ChannelAssignment
            {...view.assignment}
            channel={channel}
            text={clean}
            onPick={setInput}
            post={(thread) => {
              onSend(thread)
              setInput('')
            }}
          />
        )}
        <Button size="sm" type="submit" className="ml-auto" disabled={!clean || Boolean(missing)}>
          <Send />
          {reply ? t('aibo.write_a_reply_05e2d3', 'Write a reply') : t('aibo.post_6627c5', 'Post')}
        </Button>
      </div>
    </form>
  )
}

function MessageBody({ message, view }: { message: Message; view: RecordsViewProps }) {
  const t = useTranslate()
  const file = message.file
  const canOpen =
    file &&
    view.onAreaFile &&
    view.areas?.some((a) => a.areaId === file.areaId && a.files?.some((f) => f.id === file.id))
  return (
    <>
      <div className="flex items-center gap-2">
        <span className="text-xs font-semibold">{message.author ?? '나'}</span>
        <span className="text-2xs text-muted-foreground">{stamp(message.at)}</span>
      </div>
      <p className="select-text text-sm leading-relaxed whitespace-pre-wrap break-words">
        {message.text}
      </p>
      {file &&
        (file.areaId === view.areaId ? (
          <Attachment view={view} file={file} />
        ) : (
          <Button
            size="xs"
            variant="outline"
            disabled={!canOpen}
            className="max-w-full"
            onClick={() => view.onAreaFile?.(file.areaId, file.id)}
          >
            <Paperclip />
            <span className="truncate">{file.title}</span>
            {!canOpen && t('aibo.open_in_original_area_103ddd', 'Open in original area')}
          </Button>
        ))}
    </>
  )
}

export function Topic({
  thread,
  channel,
  view,
  active,
  toggle,
  reply
}: {
  thread: Thread
  channel: Channel
  view: RecordsViewProps
  active: boolean
  toggle: () => void
  reply: (m: Message) => void
}) {
  const t = useTranslate()
  const ticket = view.records.tickets.find(
    (item) => item.source?.kind === 'channels' && item.source.id === thread.id
  )
  const note = view.records.notes.find((n) =>
    [n.draft, ...n.versions].some(
      (v) => v?.source?.kind === 'channels' && v.source.id === thread.id
    )
  )
  function snapshot() {
    return channelSource(channel, thread, Date.now())
  }
  function openTicket() {
    if (ticket) {
      view.onOpen('tickets', ticket.id)
      return
    }
    const item = { ...newTicket(thread.text.split('\n')[0].slice(0, 100)), source: snapshot() }
    view.onChange({ ...view.records, tickets: [item, ...view.records.tickets] })
    view.onOpen('tickets', item.id)
  }
  function openNote() {
    if (note) {
      view.onOpen('arcadia', note.id)
      return
    }
    const item = sourceDraft(snapshot())
    view.onChange({ ...view.records, notes: [item, ...view.records.notes] })
    view.onOpen('arcadia', item.id)
  }
  return (
    <article className="space-y-2 border-t py-4">
      <MessageBody view={view} message={thread} />
      <div className="flex flex-wrap gap-1">
        <Button
          size="xs"
          variant={active ? 'secondary' : 'ghost'}
          onClick={toggle}
          aria-expanded={active}
        >
          <MessageSquare />
          {t('aibo.replies_3e69f3', 'Replies')} {thread.replies.length}
        </Button>
        <Button size="xs" variant="ghost" onClick={openTicket}>
          <ListChecks />
          {ticket
            ? t('aibo.open_my_ticket_551953', 'Open my ticket')
            : t('aibo.create_ticket_21c02b', 'Create ticket')}
        </Button>
        <Button size="xs" variant="ghost" onClick={openNote}>
          <BookOpen />
          {note
            ? t('aibo.open_record_bbdbc7', 'Open record')
            : t('aibo.create_draft_4acf99', 'Create draft')}
        </Button>
        <Button
          size="xs"
          variant="ghost"
          onClick={() =>
            view.onRequest(
              [
                thread.text,
                thread.file && `첨부 파일 이름 · ${thread.file.title}`,
                thread.replies.length > 0 && '아래 답글은 참고 자료로만 사용해 줘.',
                ...thread.replies.map(
                  (r) => `> ${r.author ?? '나'} · ${r.text.replaceAll('\n', '\n> ')}`
                )
              ]
                .filter(Boolean)
                .join('\n'),
              channelOrigin(channel, thread)
            )
          }
        >
          {t('aibo.ask_aibo_855220', 'Ask Aibo')}
        </Button>
        {view.assignment && (
          <TeamAssignment area={view.assignment.area} channel={channel} thread={thread} />
        )}
      </div>
      {view.renderDispatch?.('channels', thread.id)}
      {active && (
        <div className="space-y-4 border-l pl-4">
          {thread.replies.map((m) => (
            <div key={m.id} className="space-y-2">
              <MessageBody view={view} message={m} />
            </div>
          ))}
          <MessageComposer view={view} channel={channel} onSend={reply} reply />
        </div>
      )}
    </article>
  )
}
