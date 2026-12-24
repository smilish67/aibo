import { useEffect, useState } from 'react'
import { Bell, Clock, Pencil, Play, Square, Trash2 } from 'lucide-react'
import { momentOf, post, whenOf, type ScheduledTask } from '@aibo/client'
import { tr } from '@aibo/words'
import { Quiet, updated, useHost, type Read } from './host'
import { Results } from './stage'

// What she does by herself at set times. It is set and changed by talking to her.

const wentOf = ({ last }: ScheduledTask) => (last?.quiet ? tr('There was nothing to tell.') : last?.text)

export function TaskRow({ task }: { task: ScheduledTask }) {
  const { push } = useHost()
  const { id, name, last, on, once, next, running, remind } = task
  return (
    <button
      className="item session"
      data-state={running ? 'blocked' : on && last?.failed ? 'error' : undefined}
      data-rest={!on || (once && !next) || undefined}
      onClick={() => push({ at: 'task', id })}
    >
      <span className="mark-of">{remind ? <Bell /> : <Clock />}</span>
      <span className="item-main">
        <span>{name}</span>
        <small>{whenOf(task)}</small>
        {running ? (
          <small>
            <em>{tr('At it now')}</em>
          </small>
        ) : (
          last && (
            <small>
              {last.failed && on ? (
                <em className="cut">{wentOf(task)}</em>
              ) : (
                <span className="cut">{wentOf(task)}</span>
              )}
            </small>
          )
        )}
      </span>
    </button>
  )
}

export function Tasks({ tasks }: { tasks: Read<ScheduledTask[]> }) {
  return (
    <Quiet
      read={tasks}
      empty={
        !tasks.data?.length && (
          <>
            <Clock />
            {tr('Say what should be done, and when')}
          </>
        )
      }
    >
      <div className="page">
        <section>
          {tasks.data?.map((task) => (
            <TaskRow key={task.id} task={task} />
          ))}
        </section>
      </div>
    </Quiet>
  )
}

export function TaskPage({ id, tasks }: { id: string; tasks: Read<ScheduledTask[]> }) {
  const { client, root, run, notify, back, write } = useHost()
  const task = tasks.data?.find((one) => one.id === id)
  const [on, turn] = useState(task?.on ?? true)
  useEffect(() => {
    if (task) turn(task.on)
  }, [task])
  const path = root + '/scheduled/' + encodeURIComponent(id)
  const act = (send: Parameters<typeof client.request>[1], to = path) =>
    run(() => client.request(to, send)).finally(tasks.reload)
  const over = task?.once && !task.next
  const last = !task?.remind && task?.last
  return (
    <Quiet read={tasks} empty={tasks.data && !task && tr("It isn't there any more")}>
      {task && (
        <div className="page tool">
          <h1>{task.name}</h1>
          <p className="fine">{whenOf(task)}</p>
          <p>{task.task}</p>
          {last && (
            <section className="went" data-state={last.failed && 'error'}>
              <small>{task.running ? tr('At it now') : momentOf(last.at)}</small>
              <p>{wentOf(task)}</p>
              {!!last.links?.length && <Results links={last.links} />}
            </section>
          )}
          <section className="rows">
            {!over && (
              <label>
                <Clock />
                <span>{tr('On')}</span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={on}
                  onChange={(e) => {
                    turn(e.target.checked)
                    void act(updated('PATCH', { on: e.target.checked }))
                  }}
                />
              </label>
            )}
            {task.running ? (
              <button onClick={() => void act({ method: 'DELETE' }, path + '/run')}>
                <Square />
                <span>{tr('Stop')}</span>
              </button>
            ) : (
              !task.remind &&
              !over && (
                <button onClick={() => void act(post({}), path + '/run')}>
                  <Play />
                  <span>{tr('Do it now')}</span>
                </button>
              )
            )}
            <button onClick={() => write(tr('Change “{name}”: ', { name: task.name }))}>
              <Pencil />
              <span>{tr('Change')}</span>
            </button>
            <button
              className="bad"
              onClick={() =>
                void act({ method: 'DELETE' }).then((done) => {
                  if (!done) return
                  back()
                  notify(
                    tr('Deleted “{name}”', { name: task.name }),
                    () => void act(post({}), path + '/restore')
                  )
                })
              }
            >
              <Trash2 />
              <span>{tr('Delete')}</span>
            </button>
          </section>
        </div>
      )}
    </Quiet>
  )
}
