import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { agentMarks, modelLabel, thinks, usualModel } from '@aibo/client'
import type { DesktopStatus } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { updated, useHost, useRead } from './host'
import { AgentIcon } from './work'

type Brain = DesktopStatus['settings']['brain']

/** The agent Aibo talks through. When its quota runs out, or it is gone, whoever is out with the phone
 * goes on with another one or another model. Installing and logging in stay on the PC. */
export function Engine() {
  const { client, root, run } = useHost()
  const path = root + '/desktop'
  const read = useRead<DesktopStatus>(client, path)
  // What Core said last, and what is on its way there.
  const [now, set] = useState<DesktopStatus>()
  const [wanted, want] = useState<Brain>()
  useEffect(() => set(undefined), [read.data])
  const status = now ?? read.data
  const brain = wanted ?? status?.settings.brain
  const talks = brain && brain.agent !== 'off'
  // Whoever goes back to an agent finds the model they had there.
  const models = useRef(new Map<string, string | undefined>())
  const list = useRead<{ id: string; name: string }[]>(
    client,
    talks ? `${path}/models?host=${encodeURIComponent(brain.host)}&agent=${brain.agent}` : undefined
  )
  if (!status || !brain) return null
  const { settings, character, machines } = status
  const found = machines.flatMap((m) =>
    m.agents.filter(thinks).map((agent) => ({ agent, host: m.id, place: m.name }))
  )
  const many = new Set(found.map((f) => f.host)).size > 1
  const there = found.some((f) => f.agent === brain.agent && f.host === brain.host)
  const model = brain.model ?? (brain.agent === 'agy' ? usualModel : '')
  function choose(next: Brain) {
    want(next)
    void run(async () => {
      const body = { settings: { ...settings, brain: next }, character }
      set(await client.request<DesktopStatus>(path, updated('PUT', body)))
    }).finally(() => want((latest) => (latest === next ? undefined : latest)))
  }
  return (
    <>
      <h2>{tr('Agent for conversation')}</h2>
      {!found.length ? (
        <p className="fine">{tr('Connect an agent on the PC first.')}</p>
      ) : (
        <section className="rows" role="radiogroup" aria-label={tr('Agent for conversation')}>
          {found.map(({ agent, host, place }) => {
            const on = agent === brain.agent && host === brain.host
            return (
              <button
                key={host + '/' + agent}
                role="radio"
                aria-checked={on}
                onClick={() => {
                  if (on) return
                  models.current.set(brain.host + '/' + brain.agent, brain.model)
                  choose({ agent, host, model: models.current.get(host + '/' + agent) })
                }}
              >
                <AgentIcon agent={agent} />
                <span>
                  {agentMarks[agent]![2]}
                  {many && <small>{place}</small>}
                </span>
                {on && <Check />}
              </button>
            )
          })}
        </section>
      )}
      {there && (
        <section className="rows">
          <label>
            <span>{tr('Model')}</span>
            <select
              value={model}
              disabled={!list.data}
              onChange={(e) => choose({ ...brain, model: e.target.value || undefined })}
            >
              {brain.agent !== 'agy' && (
                <option value="">
                  {tr("{names}'s default", { names: agentMarks[brain.agent as 'codex']![2] })}
                </option>
              )}
              {model && !list.data?.some((m) => m.id === model) && (
                <option value={model}>{modelLabel(model)}</option>
              )}
              {list.data?.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        </section>
      )}
    </>
  )
}
