import { useRef, useState } from 'react'
import { ChevronDown, Plus, SquareTerminal } from 'lucide-react'
import { agentMarks, doing, post, projectPath } from '@aibo/client'
import type { AgentChoice, ProjectArea } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { Quiet, since, useHost, useRead, type Session } from './host'

export function AgentIcon({ agent }: { agent: AgentChoice['agent'] }) {
  const known = agentMarks[agent]
  if (!known) return <SquareTerminal aria-hidden="true" />
  return (
    <i className="agent" aria-hidden="true" style={{ '--hue': known[1] } as React.CSSProperties}>
      {known[0]}
    </i>
  )
}
export function SessionRow({ session: s }: { session: Session }) {
  const { go, projects, projectId } = useHost()
  const label = s.alive || s.state === 'done' || s.state === 'error' ? doing(s) : undefined
  const other = s.projectId !== projectId && projects.find((p) => p.id === s.projectId)?.name
  const parts = s.parts.filter((p) => p.state === 'working' || p.state === 'blocked')
  return (
    <button
      className="item session"
      data-state={label ? s.state : undefined}
      data-rest={!s.alive || undefined}
      onClick={() => go('work', { at: 'session', id: s.id, title: s.title })}
    >
      <span className="mark-of">
        <AgentIcon agent={s.agent} />
      </span>
      <span className="item-main">
        <span>{s.title}</span>
        <small>
          {label && <em>{label}</em>}
          {other && <span>{other}</span>}
          {s.say ? <span className="cut">{s.say}</span> : !label && since(s.changedAt)}
        </small>
        {parts.map((p) => (
          <small key={p.id} className="part">
            {p.title ?? tr('Work handed out')}
            {p.say && <span className="cut">{p.say}</span>}
          </small>
        ))}
      </span>
    </button>
  )
}

type Status = {
  machines: { id: string; name: string; agents: AgentChoice['agent'][] }[]
  settings: { session?: AgentChoice }
}
/** Starts an agent or a shell on the PC, in the folder of this project. */
function Start() {
  const { client, root, workspace, projectId, run, push } = useHost()
  const dialog = useRef<HTMLDialogElement>(null)
  const [wanted, want] = useState(false)
  const path = projectId ? projectPath(workspace.id, projectId) : ''
  const status = useRead<Status>(client, wanted ? root + '/desktop' : undefined)
  const areas = useRead<ProjectArea[]>(client, wanted && path ? path + '/areas' : undefined)
  const area = areas.data?.find((a) => a.id === 'main')
  const machine = status.data?.machines.find((m) => m.id === area?.host)
  const usual = status.data?.settings.session
  if (!path) return null
  const start = (choice: AgentChoice) =>
    run(async () => {
      const { id, title } = await client.request<Session>(
        root + '/sessions',
        post({ projectId, ...choice })
      )
      dialog.current?.close()
      push({ at: 'session', id, title })
    })
  return (
    <>
      <button
        className="more"
        onClick={() => {
          want(true)
          dialog.current?.showModal()
        }}
      >
        <Plus /> {tr('Start new')}
      </button>
      <dialog
        ref={dialog}
        className="compose choose"
        aria-label={tr('Start new')}
        data-own-touch=""
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      >
        <div>
          {!status.data || !areas.data ? (
            <Quiet<unknown> read={status.error ? status : areas} />
          ) : area?.folder ? (
            <>
              {machine?.agents.map((agent) => (
                <button
                  key={agent}
                  onClick={() => void start(usual?.agent === agent ? usual : { agent })}
                >
                  <AgentIcon agent={agent} />
                  {agentMarks[agent]?.[2] ?? agent}
                </button>
              ))}
              <button onClick={() => void start({ agent: 'shell' })}>
                <SquareTerminal />
                {tr('Terminal')}
              </button>
            </>
          ) : (
            <p>{tr('Choose the folder of this project on the PC first.')}</p>
          )}
        </div>
      </dialog>
    </>
  )
}

export function Work() {
  const { sessions, pc, workspace } = useHost()
  if (!pc) return <div className="empty">{tr('Visible on a phone connected to Aibo on your PC')}</div>
  const list = sessions.data ?? []
  const live = list.filter((s) => s.alive)
  const past = list.filter((s) => !s.alive)
  const order = ['blocked', 'error', 'done', 'working', 'idle']
  live.sort((a, b) => order.indexOf(a.state ?? 'idle') - order.indexOf(b.state ?? 'idle'))
  return (
    <div className="page">
      <Quiet read={sessions}>
        {live.map((s) => (
          <SessionRow key={s.id} session={s} />
        ))}
        {!live.length && (
          <div className="empty">
            <SquareTerminal />
            {tr('Nothing is running on the PC')}
          </div>
        )}
        {workspace.role !== 'guest' && <Start />}
        {!!past.length && (
          <details className="group">
            <summary>
              <h2>{tr('Earlier sessions')}</h2>
              <small>{past.length}</small>
              <ChevronDown />
            </summary>
            {past.map((s) => (
              <SessionRow key={s.id} session={s} />
            ))}
          </details>
        )}
      </Quiet>
    </div>
  )
}
