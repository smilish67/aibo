import { useState } from 'react'
import { Hash, Link2, Link2Off } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Choice, Desk, Field, Row, Search, matches } from './controls'
import { newId, saveItem, type Channel, type RecordsViewProps } from './model'
import { MessageComposer, Topic } from './Topic'
import { useTranslate } from '@/i18n/use-translate'

export function ChannelRow({
  item,
  open,
  current
}: {
  item: Channel
  open: () => void
  current?: boolean
}) {
  const thread = item.threads[0]
  return (
    <Row
      icon={<Hash />}
      label={item.title}
      current={current}
      detail={thread?.replies.at(-1)?.text ?? thread?.text}
      onClick={open}
      meta={item.threads.length > 0 ? `${item.threads.length}개 글` : null}
    />
  )
}

function NewChannel({
  view,
  save,
  cancel
}: {
  view: RecordsViewProps
  save: (item: Channel) => void
  cancel: () => void
}) {
  const t = useTranslate()
  const [name, setName] = useState('')
  const title = name.trim().replace(/^#+/u, '').trim()
  const duplicate = view.channels.channels.some(
    (c) => c.title.toLowerCase() === title.toLowerCase()
  )
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (title && !duplicate) {
          save({ id: newId(), title, areaIds: [view.areaId], threads: [] })
        }
      }}
    >
      <Field label={t('aibo.channel_name_d9b04b', 'Channel name')}>
        <Input
          value={name}
          variant="name"
          placeholder={t('aibo.what_will_you_discuss_630dc7', 'What will you discuss?')}
          aria-invalid={duplicate}
          onChange={(e) => setName(e.target.value)}
          maxLength={100}
        />
      </Field>
      {duplicate && (
        <p className="text-xs text-destructive">
          {t('aibo.that_channel_name_is_already_cb9e65', 'That channel name is already in use.')}
        </p>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t(
          'aibo.this_channel_is_visible_across_a8d0fe',
          'This channel is visible across all areas on this device. It also appears on the home page for “{{value0}}”. Area materials and internal comments stay private.',
          { value0: view.title }
        )}
      </p>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={cancel}>
          {t('aibo.cancel_19b2d1', 'Cancel')}
        </Button>
        <Button type="submit" size="sm" disabled={!title || duplicate}>
          {t('aibo.create_channel_70b20b', 'Create channel')}
        </Button>
      </div>
    </form>
  )
}

function Conversation({
  view,
  item,
  save,
  focused
}: {
  view: RecordsViewProps
  item: Channel
  save: (item: Channel) => void
  focused?: string
}) {
  const t = useTranslate()
  const [active, toggle] = useState(focused)
  const [filter, setFilter] = useState('')
  const linked = item.areaIds.includes(view.areaId)
  const threads = item.threads.filter((thread) =>
    matches(
      filter,
      thread.text,
      thread.file?.title,
      ...thread.replies.flatMap((m) => [m.text, m.file?.title])
    )
  )
  const focusedThread = threads.find((thread) => thread.id === focused)
  const rows = focusedThread ? saveItem(threads, focusedThread) : threads
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="truncate text-lg font-semibold">#{item.title}</h2>
        <Button
          variant="outline"
          size="xs"
          onClick={() =>
            save({
              ...item,
              areaIds: linked
                ? item.areaIds.filter((id) => id !== view.areaId)
                : [...item.areaIds, view.areaId]
            })
          }
        >
          {linked ? <Link2Off /> : <Link2 />}
          {linked
            ? t('aibo.unlink_from_home_240924', 'Unlink from home')
            : t('aibo.link_to_this_areas_home_709cc1', 'Link to this area’s home')}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Badge variant="outline">{t('aibo.this_device_cc8ccc', 'This device')}</Badge>{' '}
        {t(
          'aibo.all_areas_can_read_this_a31a45',
          'All areas can read this channel. Tickets and drafts stay in the current area.'
        )}
      </div>
      <MessageComposer
        view={view}
        channel={item}
        onSend={(m) => {
          setFilter('')
          save({ ...item, threads: [{ ...m, replies: [] }, ...item.threads] })
        }}
      />
      {item.threads.length > 0 && (
        <Search
          label={t('aibo.search_posts_and_replies_d993bf', 'Search posts and replies')}
          value={filter}
          onChange={setFilter}
        />
      )}
      {filter && !rows.length && (
        <p className="text-xs text-muted-foreground">
          {t('aibo.no_results_found_300d3c', 'No results found.')}
        </p>
      )}
      <div>
        {rows.map((thread) => (
          <Topic
            key={thread.id}
            view={view}
            thread={thread}
            channel={item}
            active={active === thread.id}
            toggle={() => toggle(active === thread.id ? undefined : thread.id)}
            reply={(m) =>
              save({
                ...item,
                threads: saveItem(item.threads, { ...thread, replies: [...thread.replies, m] })
              })
            }
          />
        ))}
      </div>
    </>
  )
}

export function Channels(view: RecordsViewProps) {
  const t = useTranslate()
  const { channels } = view.channels
  const focused = channels.find((c) => c.threads.some((thread) => thread.id === view.focusId))
  const [selected, select] = useState(focused?.id ?? view.focusId)
  const [scope, setScope] = useState('all')
  const [query, setQuery] = useState('')
  const list = channels.filter(
    (c) => (scope === 'all' || c.areaIds.includes(view.areaId)) && matches(query, c.title)
  )
  const item = selected ? channels.find((c) => c.id === selected) : list[0]
  function save(channel: Channel) {
    view.onChannels({ channels: saveItem(channels, channel) })
    select(channel.id)
  }
  return (
    <Desk
      selected={selected}
      create="새 채널"
      onCreate={() => select('new')}
      onBack={() => select(undefined)}
      list={
        <>
          <Search
            value={query}
            onChange={setQuery}
            label={t('aibo.search_channels_67df50', 'Search channels')}
          />
          <Choice
            value={scope}
            label={t('aibo.channel_scope_76ec5a', 'Channel scope')}
            onChange={setScope}
            items={[
              ['all', '모든 채널'],
              ['linked', '이 영역에 연결됨']
            ]}
          />
          <div>
            {list.map((c) => (
              <ChannelRow
                key={c.id}
                item={c}
                current={c.id === item?.id}
                open={() => select(c.id)}
              />
            ))}
          </div>
          {!list.length && (
            <p className="text-xs text-muted-foreground">
              {scope === 'linked'
                ? t(
                    'aibo.choose_a_channel_from_all_4a6c29',
                    'Choose a channel from All channels and link it to this area.'
                  )
                : t('aibo.no_channels_to_show_4cd51b', 'No channels to show.')}
            </p>
          )}
        </>
      }
    >
      {item ? (
        <Conversation
          key={item.id}
          item={item}
          focused={focused?.id === item.id ? view.focusId : undefined}
          view={view}
          save={save}
        />
      ) : (
        <NewChannel view={view} save={save} cancel={() => select(undefined)} />
      )}
    </Desk>
  )
}
