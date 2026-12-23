import { useState } from 'react'
import type { Channel } from '@aibo/protocol'
import { Bell, Check, Link, Plus, UserMinus } from 'lucide-react'
import { tr } from '@aibo/words'
import { Overlay, useData, write, stamp } from '../shared.tsx'
import { roomMutation, type Room, type Chat } from '../feed.ts'
import { useBuzz } from './context.ts'
import { kindOf } from './conversation.tsx'
import { MoveToSubmenu } from './sidebar.tsx'

type Close = { close: () => void }
export function CreateRoom({ initial, group, close }: { initial: string; group?: string } & Close) {
  const { p, w, select, prefs, update, nameOf, companionName } = useBuzz()
  const [kind, choose] = useState(initial)
  const [busy, lock] = useState(false)
  const [project, setProject] = useState(w.scope ?? w.current ?? '')
  const waitingForProject = !!project && !w.projects.some((item) => item.id === project)
  const [people, set] = useState<string[]>([])
  const solo = kind === 'solo',
    dm = kind.endsWith('dm')
  const recipients = w.people.filter((x) => x.id !== p.userId)
  // The default room name is saved and must survive active character changes.
  const auto = solo ? tr('Talk with Aibo') : dm ? people.map(nameOf).join(', ').slice(0, 200) : ''
  return (
    <Overlay title={tr('New conversation')} close={close}>
      {w.notice}
      <form
        className="aw-pad aw-form"
        aria-busy={busy}
        inert={busy}
        onSubmit={(e) => {
          e.preventDefault()
          if (busy || waitingForProject) return
          const form = e.currentTarget
          const data = new FormData(form)
          const projectId = project || null
          lock(true)
          void w
            .run(async () => {
              const r = await write<Channel>(p.client, w.path + '/channels', {
                name: String(data.get('name')).trim() || auto,
                projectId,
                topic: data.get('topic'),
                kind: solo ? 'private' : kind,
                isSolo: solo,
                memberIds: people
              })
              // Closing the dialog and choosing another room supersedes this request.
              if (!form.isConnected) return
              if (w.scope && w.scope !== projectId) w.setScope(undefined)
              if (group) update({ placement: { ...prefs.placement, [r.id]: group } })
              select(r)
              w.reload()
              close()
            })
            .finally(() => lock(false))
        }}
      >
        <label>
          {tr('Type')}
          <select
            value={kind}
            onChange={(e) => {
              choose(e.target.value)
              set([])
            }}
          >
            <option value="public">{tr('Public channel')}</option>
            <option value="private">{tr('Private channel')}</option>
            <option value="dm">{tr('Direct message')}</option>
            <option value="group_dm">{tr('Group conversation')}</option>
            <option value="solo">Solo · {companionName}</option>
          </select>
        </label>
        <label>
          {tr('Project')}
          <select
            name="projectId"
            required={solo}
            value={project}
            onChange={(e) => setProject(e.target.value)}
          >
            {waitingForProject && (
              <option value={project} disabled>
                {tr('Checking projects…')}
              </option>
            )}
            <option value="" disabled={solo}>
              {solo ? tr('Choose a project') : tr('For the whole workspace')}
            </option>
            {w.projects.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </label>
        <label className="aw-wide">
          {tr('Name of the conversation')}
          <input
            name="name"
            required={!dm && !solo}
            pattern=".*\S.*"
            maxLength={200}
            placeholder={auto}
            data-autofocus
          />
        </label>
        <label className="aw-wide">
          {tr('Topic')}
          <input name="topic" maxLength={1000} />
        </label>
        {solo ? (
          <small className="aw-wide">
            {w.projects.length
              ? companionName === tr('Aibo')
                ? tr('Only you see it. Aibo answers in the thread.')
                : tr('Only you see it. {companionName} answers in the thread.', { companionName })
              : tr('Create a project first.')}
          </small>
        ) : (
          <fieldset className="aw-wide">
            <legend>
              {kind === 'dm'
                ? tr('With')
                : kind === 'group_dm'
                  ? tr('2 or more people')
                  : tr('In this conversation')}
            </legend>
            {recipients.length ? (
              recipients.map((x) => (
                <label className="aw-member" key={x.id}>
                  <input
                    type={kind === 'dm' ? 'radio' : 'checkbox'}
                    name="members"
                    value={x.id}
                    checked={people.includes(x.id)}
                    onChange={(e) =>
                      set(
                        kind === 'dm'
                          ? [x.id]
                          : e.target.checked
                            ? [...people, x.id]
                            : people.filter((id) => id !== x.id)
                      )
                    }
                  />
                  {x.name}
                </label>
              ))
            ) : (
              <small>{tr('There is nobody else in the workspace.')}</small>
            )}
          </fieldset>
        )}
        <button
          className="aw-primary aw-wide"
          disabled={
            busy ||
            waitingForProject ||
            (dm && people.length < (kind === 'dm' ? 1 : 2)) ||
            (solo && !project)
          }
        >
          {tr('Create conversation')}
        </button>
      </form>
    </Overlay>
  )
}

export function RoomOptions({ room, close }: { room: Room } & Close) {
  const { p, w, notify, guest } = useBuzz()
  const path = w.path + '/channels/' + room.id
  const members = useData<Chat['members']>(p.client, path + '/members', w.version)
  const candidates = w.people.filter((x) => !members.data?.some((m) => m.userId === x.id))
  const owner = !guest && room.createdBy === p.userId
  const manageable = owner && !room.kind.endsWith('dm') && !room.isSolo
  const [selection, pick] = useState('')
  const [busy, lock] = useState(false)
  const [copy, setCopy] = useState<'copied' | 'manual'>()
  const href =
    location.origin + '/?' + new URLSearchParams({ workspace: p.workspaceId, channel: room.id })
  const action = (fn: () => Promise<unknown>, exit = false) => {
    lock(true)
    void w
      .run(async () => {
        await fn()
        w.reload()
        if (exit) close()
      })
      .finally(() => lock(false))
  }
  return (
    <Overlay title={room.name} close={close}>
      <div className="aw-pad bz-options">
        {w.notice}
        <small>
          {kindOf(room)} · {stamp(room.createdAt)}
        </small>
        {!p.compact && (
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(href)
                setCopy('copied')
              } catch {
                setCopy('manual')
              }
            }}
          >
            <Link />
            {copy === 'copied'
              ? tr('Copied the link to the conversation.')
              : tr('Copy link to the conversation')}
          </button>
        )}
        {copy === 'manual' && (
          <label>
            {tr("Can't use the clipboard. Copy the link yourself.")}
            <input readOnly value={href} autoFocus onFocus={(e) => e.currentTarget.select()} />
          </label>
        )}
        {owner && room.canWrite ? (
          <form
            className="bz-fields"
            onSubmit={(e) => {
              e.preventDefault()
              action(
                () =>
                  roomMutation(
                    p,
                    room,
                    path,
                    'PATCH',
                    Object.fromEntries(new FormData(e.currentTarget))
                  ),
                true
              )
            }}
          >
            <label>
              {tr('Name of the conversation')}
              <input required maxLength={200} name="name" defaultValue={room.name} />
            </label>
            <label>
              {tr('Topic')}
              <input name="topic" maxLength={1000} defaultValue={room.topic} />
            </label>
            <button disabled={busy}>
              <Check />
              {tr('Save details')}
            </button>
          </form>
        ) : (
          <p>{room.topic}</p>
        )}
        {room.canWrite && (
          <label>
            <Bell /> {tr('Notifications for this conversation')}
            <select
              disabled={busy}
              value={room.notifyLevel ?? ''}
              onChange={(e) =>
                action(() =>
                  roomMutation(p, room, path + '/members/' + p.userId, 'PUT', {
                    notifyLevel: e.target.value
                  })
                )
              }
            >
              {!room.notifyLevel && (
                <option value="" disabled>
                  {tr('Join to get notifications')}
                </option>
              )}
              <option value="all">{tr('All messages')}</option>
              <option value="mentions">{tr('Mentions and replies in my threads')}</option>
              <option value="none">{tr('Muted · except direct mentions')}</option>
            </select>
          </label>
        )}
        <MoveToSubmenu room={room} />
        <strong>
          {tr('{memberCount} {memberCount/member/members}', { memberCount: room.memberCount })}
        </strong>
        {members.error ? (
          <button onClick={w.reload}>{tr('Try again')}</button>
        ) : (
          <div className="bz-people">
            {members.data?.map((x) => (
              <div key={x.userId}>
                {x.name}
                {room.createdBy === x.userId ? ' ' + tr('· opened it') : ''}
                {manageable && x.userId !== p.userId && (
                  <button
                    disabled={busy}
                    aria-label={tr('Remove member {name}', { name: x.name })}
                    onClick={() => {
                      action(async () => {
                        const url = path + '/members/' + x.userId
                        const { undo } = await roomMutation<{ undo?: string }>(p, room, url, 'DELETE')
                        if (undo)
                          notify(tr('Removed the member.'), () =>
                            roomMutation(p, room, url, 'PUT', { undo })
                          )
                        else notify(tr('This member has already left.'))
                      }, true)
                    }}
                  >
                    <UserMinus />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {manageable && room.canWrite && members.data && candidates.length > 0 && (
          <>
            {room.kind === 'private' && (
              <small>{tr('People you invite can also see what was written before.')}</small>
            )}
            <div className="bz-filter">
              <select
                aria-label={tr('Person to invite')}
                value={selection}
                onChange={(e) => pick(e.target.value)}
              >
                <option value="">{tr('Choose a member')}</option>
                {candidates.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
              <button
                disabled={!selection || busy}
                onClick={() =>
                  action(async () => {
                    await roomMutation(p, room, path + '/members/' + selection, 'PUT', {})
                    pick('')
                  })
                }
              >
                <Plus />
                {tr('Invite')}
              </button>
            </div>
          </>
        )}
        {!owner && !room.kind.endsWith('dm') && room.canWrite && (
          <button
            disabled={busy}
            onClick={() => {
              if (!room.notifyLevel)
                action(() => roomMutation(p, room, path + '/members/' + p.userId, 'PUT', {}))
              else
                action(async () => {
                  const url = path + '/members/' + p.userId
                  await roomMutation(p, room, url, 'DELETE')
                  notify(
                    tr('You left the conversation.'),
                    room.kind === 'public'
                      ? () => roomMutation(p, room, url, 'PUT', { notifyLevel: room.notifyLevel })
                      : undefined
                  )
                }, true)
            }}
          >
            {room.notifyLevel
              ? room.kind === 'private'
                ? tr('Leave private conversation · needs a new invitation')
                : tr('Leave conversation')
              : tr('Join channel')}
          </button>
        )}
        {owner && (
          <button
            disabled={busy}
            onClick={() => {
              action(async () => {
                await roomMutation(p, room, path, 'PATCH', { archived: !room.archivedAt })
                notify(
                  room.archivedAt ? tr('No longer archived.') : tr('Archived the conversation.'),
                  () => roomMutation(p, room, path, 'PATCH', { archived: !!room.archivedAt })
                )
              }, true)
            }}
          >
            {room.archivedAt ? tr('Take out of the archive') : tr('Archive conversation')}
          </button>
        )}
      </div>
    </Overlay>
  )
}

export function Preferences({ close }: Close) {
  const { prefs, update, focusing } = useBuzz()
  const [minutes, set] = useState(30)
  return (
    <Overlay title={tr('Conversation preferences')} close={close}>
      <div className="aw-pad bz-options">
        <label>
          {tr('Where threads open')}
          <select
            value={prefs.thread}
            onChange={(e) => update({ thread: e.target.value as typeof prefs.thread })}
          >
            <option value="right">{tr('At the right')}</option>
            <option value="sheet">{tr('Above the conversation')}</option>
            <option value="main">{tr('In place')}</option>
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={prefs.compact}
            onChange={(e) => update({ compact: e.target.checked })}
          />{' '}
          {tr('Show more compactly')}
        </label>
        {!prefs.compact && (
          <label>
            {tr('Width of messages')}
            <select
              value={prefs.narrow ? 'narrow' : 'wide'}
              onChange={(e) => update({ narrow: e.target.value === 'narrow' })}
            >
              <option value="wide">{tr('Wide')}</option>
              <option value="narrow">{tr('Narrow')}</option>
            </select>
          </label>
        )}
        <label>
          <input
            type="checkbox"
            checked={prefs.format}
            onChange={(e) => update({ format: e.target.checked })}
          />{' '}
          {tr('Formatting tools and automatic lists')}
        </label>
        <label>
          <input
            type="checkbox"
            checked={prefs.modEnter}
            onChange={(e) => update({ modEnter: e.target.checked })}
          />{' '}
          {tr('Send only with ⌘/Ctrl + Enter')}
        </label>
        <label>
          <input
            type="checkbox"
            checked={prefs.viewing}
            onChange={(e) => update({ viewing: e.target.checked })}
          />{' '}
          {tr("Notify me about the conversation I'm looking at, too")}
        </label>
        <strong>{tr('Focus mode')}</strong>
        <small>
          {tr(
            'Keeps only Solo in the list and pauses notifications of other conversations. Search and unread messages still work.'
          )}
        </small>
        {focusing ? (
          <button onClick={() => update({ focusUntil: 0 })}>{tr('End focus')}</button>
        ) : (
          <div className="bz-filter">
            <select
              aria-label={tr('How long')}
              value={minutes}
              onChange={(e) => set(Number(e.target.value))}
            >
              {[15, 30, 60, 120, 240].map((n) => (
                <option key={n} value={n}>
                  {tr('{n} min', { n })}
                </option>
              ))}
            </select>
            <button
              onClick={() => {
                update({ focusUntil: Date.now() + minutes * 60000 })
                close()
              }}
            >
              {tr('Start focus')}
            </button>
          </div>
        )}
        <small>
          {tr(
            '⌘/Ctrl + L write · ⌘/Ctrl + F search · ↑ in an empty box selects a message · R react · T reply · U unread'
          )}
        </small>
      </div>
    </Overlay>
  )
}
