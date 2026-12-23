/*
 * Buzz App, Block, Inc. and Buzz contributors. Apache-2.0.
 * Changed for Aibo on 2026-12-18. Adapted filter combinations and empty states to paginated, scoped activity from Core.
 * 2026-12-20: Resolve activity authors through the channel workspace.
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/inbox/InboxFilters.tsx
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/inbox/InboxPage.tsx
 * See docs/ux/buzz-implementation.md for scope and NOTICE.
 */
import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { tr } from '@aibo/words'
import { Overlay, useData, stamp } from '../shared.tsx'
import { useBuzz } from './context.ts'

type ActivityFilter = 'all' | 'threads' | 'mentions' | 'dms' | 'reactions'
type SenderFilter = 'everyone' | 'humans' | 'agents'
const views = [
  { value: 'all', label: tr('All') },
  { value: 'threads', label: tr('Threads') },
  { value: 'mentions', label: tr('Mentions') },
  { value: 'dms', label: tr('DM') },
  { value: 'reactions', label: tr('Reactions') }
] as const
const senders = [
  { value: 'everyone', label: tr('Everyone') },
  { value: 'humans', label: tr('People') },
  { value: 'agents', label: tr('Agents') }
] as const
type Event = {
  id: string
  channelId: string
  parentMessageId: string | null
  summary: string
  authorId: string
  createdAt: string
  emoji: string | null
  unread: number
  firstUnreadReplyId: string | null
}
export function Activity({
  search,
  initial,
  words = '',
  close
}: {
  search: boolean
  initial?: string
  words?: string
  close: () => void
}) {
  const { p, w, rooms, prefs, select, nameOf } = useBuzz()
  const [view, show] = useState<ActivityFilter>('all')
  const [sender, from] = useState<SenderFilter>('everyone')
  const [unreadOnly, only] = useState(false)
  const [channel, limit] = useState(initial ?? '')
  const [query, find] = useState(words)
  const [offset, page] = useState(0)
  const params = new URLSearchParams({ kind: search ? 'search' : view, sender, offset: String(offset) })
  if (w.scope) params.set('projectId', w.scope)
  if (channel) params.set('channelId', channel)
  if (query) params.set('q', query)
  if (unreadOnly) params.set('unread', 'true')
  const { data, error } = useData<Event[]>(p.client, w.path + '/channel-activity?' + params, w.version)
  const rows = data?.filter((item) => view !== 'threads' || !prefs.mutedThreads[item.parentMessageId!])
  const caughtUp = unreadOnly && view === 'all' && sender === 'everyone' && !channel && data && !offset
  return (
    <Overlay title={search ? tr('Search messages') : tr('Activity')} close={close}>
      <div className="aw-pad bz-options">
        {search ? (
          <input
            data-autofocus
            aria-label={tr('Search words')}
            placeholder={tr('Search messages')}
            value={query}
            maxLength={200}
            onChange={(e) => {
              find(e.target.value)
              page(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing)
                e.currentTarget.closest('dialog')?.querySelector<HTMLButtonElement>('.bz-event')?.click()
            }}
          />
        ) : (
          <div className="bz-move" aria-label={tr('Kind of activity')}>
            {views.map(({ value, label }) => (
              <button
                key={value}
                aria-pressed={view === value}
                onClick={() => {
                  show(value)
                  if (value === 'reactions') only(false)
                  page(0)
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="bz-filter">
          <select
            aria-label={tr('Which conversations')}
            value={channel}
            onChange={(e) => {
              limit(e.target.value)
              page(0)
            }}
          >
            <option value="">{tr('All conversations')}</option>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <select
            aria-label={tr('From')}
            value={sender}
            onChange={(e) => {
              from(e.target.value as SenderFilter)
              page(0)
            }}
          >
            {senders.map((x) => (
              <option key={x.value} value={x.value}>
                {x.label}
              </option>
            ))}
          </select>
          {!search && (
            <label>
              <input
                type="checkbox"
                checked={unreadOnly}
                disabled={view === 'reactions'}
                onChange={(e) => {
                  only(e.target.checked)
                  page(0)
                }}
              />
              {tr('Unread')}
            </label>
          )}
        </div>
        <div className="bz-results">
          {error ? (
            <button onClick={w.reload}>{tr("Couldn't load · try again")}</button>
          ) : !rows ? (
            <small role="status">{tr('Loading…')}</small>
          ) : !rows.length ? (
            <>
              <p>{caughtUp ? tr("You're all caught up.") : tr('No result matches.')}</p>
              <button
                onClick={() => {
                  only(false)
                  show('all')
                  from('everyone')
                  find('')
                  limit('')
                  page(0)
                }}
              >
                {tr('See all')}
              </button>
            </>
          ) : (
            rows.map((row, i) => {
              const room = rooms.find((r) => r.id === row.channelId)
              if (!room) return null
              return (
                <button
                  key={i}
                  className="bz-event"
                  onClick={() => {
                    const unread = !search && row.firstUnreadReplyId
                    select(room, unread || row.id, !!unread)
                    close()
                  }}
                >
                  <small>
                    {!!row.unread && <i className="bz-dot" />} {room.name} · {nameOf(row.authorId)} ·{' '}
                    {stamp(row.createdAt)} {row.parentMessageId ? tr('· Reply') : ''}
                  </small>
                  <span>
                    {row.emoji && row.emoji + ' '}
                    {row.summary}
                  </span>
                </button>
              )
            })
          )}
        </div>
        {(offset > 0 || data?.length === 60) && (
          <div className="bz-filter">
            <button disabled={!offset} onClick={() => page(offset - 60)}>
              <ChevronLeft />
              {tr('Previous')}
            </button>
            <button disabled={data?.length !== 60} onClick={() => page(offset + 60)}>
              {tr('Next')}
              <ChevronRight />
            </button>
          </div>
        )}
      </div>
    </Overlay>
  )
}
