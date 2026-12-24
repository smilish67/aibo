// What Aibo does by itself at set times. It is set and changed by talking to it. Here one sees when
// each is due and how it went, and can switch it off, start it now or take it away.
import { useEffect, useState } from 'react'
import { Bell, Clock, Pencil, Play, Square, Trash2 } from 'lucide-react'
import { momentOf, post, whenOf, type ScheduledTask } from '@aibo/client'
import type { AssistantLink } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { Empty, updated, useHost, useResource } from './shared'
import { Results } from './stage'
import './scheduled.css'

export function useScheduled() {
  const { root, writable } = useHost()
  return useResource<ScheduledTask[]>(writable ? root + '/scheduled' : undefined, [
    'app:changed',
    'project:changed'
  ])
}

const visit = (link: AssistantLink) =>
  window.dispatchEvent(new CustomEvent('aibo:visit', { detail: link }))

function Task({ task, reload }: { task: ScheduledTask; reload: () => void }) {
  const { root, client, run, notify, suggest, projects } = useHost()
  const { name, last, running } = task
  const [open, unfold] = useState(false)
  // The switch follows the finger. The list confirms it a moment later.
  const [on, turn] = useState(task.on)
  useEffect(() => turn(task.on), [task])
  const path = root + '/scheduled/' + encodeURIComponent(task.id)
  const over = task.once && !task.next
  const project = projects.length > 1 && projects.find(({ id }) => id === task.projectId)?.name
  const went = last?.quiet ? tr('There was nothing to tell.') : last?.text
  const act = (send: Parameters<typeof client.request>[1], to = path) =>
    run(async () => {
      try {
        await client.request(to, send)
      } finally {
        reload()
      }
    })
  return (
    <li data-off={!on || over || undefined}>
      <div className="sch-row">
        <button aria-expanded={open} onClick={() => unfold(!open)}>
          {task.remind ? <Bell /> : <Clock />}
          <span>
            <b>{name}</b>
            <small>{[whenOf(task), project].filter(Boolean).join(' · ')}</small>
            {running ? (
              <small className="sch-now">{tr('At it now')}</small>
            ) : (
              !open &&
              last && (
                <small data-bad={(on && last.failed) || undefined}>
                  {task.once ? went : momentOf(last.at) + ' · ' + went}
                </small>
              )
            )}
          </span>
        </button>
        {!over && (
          <input
            type="checkbox"
            role="switch"
            aria-label={name}
            checked={on}
            onChange={(e) => {
              turn(e.target.checked)
              act(updated('PATCH', { on: e.target.checked }))
            }}
          />
        )}
      </div>
      {open && (
        <div className="sch-more">
          <p>{task.task}</p>
          {last && !task.remind && (
            <div>
              <small>{momentOf(last.at)}</small>
              <p data-bad={last.failed}>{went}</p>
              {!!last.links?.length && <Results links={last.links} visit={visit} />}
            </div>
          )}
          <div className="d-row">
            {running ? (
              <button onClick={() => act({ method: 'DELETE' }, path + '/run')}>
                <Square />
                {tr('Stop')}
              </button>
            ) : (
              !task.remind &&
              !over && (
                <button onClick={() => act(post(), path + '/run')}>
                  <Play />
                  {tr('Do it now')}
                </button>
              )
            )}
            <button onClick={() => suggest(tr('Change “{name}”: ', { name }))}>
              <Pencil />
              {tr('Change')}
            </button>
            <button
              onClick={() =>
                run(async () => {
                  await client.request(path, { method: 'DELETE' })
                  reload()
                  notify(tr('Deleted “{name}”', { name }), () => act(post(), path + '/restore'))
                })
              }
            >
              <Trash2 />
              {tr('Delete')}
            </button>
          </div>
        </div>
      )}
    </li>
  )
}

export function Scheduled({ list, reload }: { list: ScheduledTask[]; reload: () => void }) {
  return (
    <section className="sch">
      <h3>{tr('Scheduled tasks')}</h3>
      <ul>
        {list.map((task) => (
          <Task key={task.id} task={task} reload={reload} />
        ))}
      </ul>
    </section>
  )
}

/** Nothing is set yet. */
export function NothingScheduled() {
  const { suggest } = useHost()
  return (
    <Empty sign={<Clock />} title={tr('Say what should be done, and when')}>
      <p>
        {tr('Aibo does it by itself at that time, and speaks up only when there is something to say.')}
      </p>
      <div>
        {[
          tr('Every weekday at 9, sort out what I have to do that day'),
          tr('Tomorrow at 3 pm, remind me to check the release')
        ].map((words) => (
          <button key={words} onClick={() => suggest(words)}>
            {words}
          </button>
        ))}
      </div>
    </Empty>
  )
}
