import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Bot,
  Check,
  Copy,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  TriangleAlert,
  Unplug
} from 'lucide-react'
import { modelLabel, post, thinks, usualModel } from '@aibo/client'
import { AgentChoice, type ExecutionMachine } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { AgentIcon } from './agent-icon'
import { Group, useHost } from './shared'

const names = {
  shell: tr('Plain terminal'),
  agy: 'AGY',
  codex: 'Codex',
  opencode: 'OpenCode',
  copilot: 'Copilot',
  claude: 'Claude Code',
  gemini: 'Gemini CLI',
  off: tr('Not connected')
}
export const agentLabel = (id: keyof typeof names) => names[id]

export type Chosen = { host: string; agent: AgentChoice['agent'] | 'off'; model?: string }
/** Whether the chosen agent is there, where it was chosen. */
export const present = (machines: ExecutionMachine[], { host, agent }: Chosen) =>
  machines.some((m) => m.id === host && m.agents.some((id) => id === agent))

type Model = { id: string; name: string }
type Looking = {
  machines: ExecutionMachine[]
  /** It is looking for agents right now. */
  looking: boolean
  look: () => Promise<unknown>
}

function ModelChoice({
  chosen,
  machines,
  brain,
  again,
  quiet,
  change
}: {
  chosen: Chosen & { agent: AgentChoice['agent'] }
  machines: ExecutionMachine[]
  brain?: boolean
  /** Changes when it is worth asking for the list another time. */
  again: unknown
  /** What is wrong stands right below, so the list needs no words of its own. */
  quiet?: boolean
  change: (model?: string) => void
}) {
  const { client, root } = useHost()
  const { host, agent } = chosen
  const listed = thinks(agent)
  const of = host + '/' + agent
  const [read, set] = useState<{ of: string; models?: Model[] }>()
  const [round, retry] = useState(0)
  useEffect(() => {
    if (!listed) return
    const controller = new AbortController()
    const path = `${root}/desktop/models?host=${encodeURIComponent(host)}&agent=${agent}`
    client.request<Model[]>(path, { signal: controller.signal }).then(
      (models) => !controller.signal.aborted && set({ of, models }),
      () => !controller.signal.aborted && set({ of })
    )
    return () => controller.abort()
  }, [client, root, of, listed, machines, again, round])
  if (!listed)
    return (
      <label>
        {tr('Model')}
        <input
          key={of + (chosen.model ?? '')}
          defaultValue={chosen.model ?? ''}
          placeholder={tr("The agent's default")}
          pattern="[A-Za-z0-9][a-zA-Z0-9._:\/\-]{0,119}"
          title={tr('Type a model ID that starts with a letter or digit.')}
          maxLength={120}
          onBlur={(e) => {
            const text = e.target.value.trim()
            if (text !== (chosen.model ?? '') && e.target.reportValidity()) change(text || undefined)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
      </label>
    )
  // Another agent's list says nothing about this one.
  const { models } = read?.of === of ? read : {}
  // Aibo has a usual model when none is named. In a terminal AGY goes by its own settings.
  const fixed = brain && agent === 'agy'
  const model = chosen.model ?? (fixed ? usualModel : '')
  const known = !model || models?.some((m) => m.id === model)
  return (
    <>
      <label>
        {tr('Model')}
        <select value={model} disabled={!models} onChange={(e) => change(e.target.value || undefined)}>
          {!fixed && <option value="">{tr("{names}'s default", { names: names[agent] })}</option>}
          {!known && (
            <option value={model}>
              {modelLabel(model)}
              {models ? ' ' + tr('· not in the list') : ''}
            </option>
          )}
          {models?.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      {read?.of === of && !models && !quiet && (
        <div className="pc-state" role="status">
          <TriangleAlert />
          <span>{tr("Couldn't load the models.")}</span>
          <button type="button" onClick={() => retry(round + 1)}>
            {tr('Load again')}
          </button>
        </div>
      )}
    </>
  )
}

const states = {
  ready: () => tr('Ready to talk'),
  login_required: (name: string) => tr('You need to log in to {name}.', { name }),
  unavailable: (name: string) => tr("Couldn't connect to {name}. Check the network.", { name }),
  unsupported_model: () => tr("The chosen model isn't available now. Please choose another one."),
  timeout: () => tr('The check took too long.'),
  missing_tool: (name: string) => tr("Can't find {name} any more.", { name }),
  failed: () => tr('Got no result. Check the network and try again.')
}
type State = keyof typeof states
/** Whether it would answer. The model is asked nothing, so it costs nothing. */
function useCheck({ host, agent, model }: Chosen, there: boolean) {
  const { client, root } = useHost()
  const [read, set] = useState<{ of: string; state: State }>()
  const [round, check] = useState(0)
  const of = JSON.stringify({ host, agent, model })
  useEffect(() => {
    if (!there) return
    const controller = new AbortController()
    set(undefined)
    const tell = (state: State) => !controller.signal.aborted && set({ of, state })
    // Whoever goes through the models by keyboard doesn't start the agent for each of them.
    const timer = setTimeout(() => {
      client
        .request<{ status: string }>(root + '/desktop/brain/check', {
          ...post(JSON.parse(of)),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)])
        })
        .then(
          ({ status }) => tell(Object.hasOwn(states, status) ? (status as State) : 'failed'),
          () => tell('failed')
        )
    }, 250)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [client, root, of, there, round])
  const state = read?.of === of ? read.state : undefined
  const again = () => check((n) => n + 1)
  // What was wrong is put right somewhere else, in a terminal or in the browser.
  const wrong = there && !!state && state !== 'ready'
  useEffect(() => {
    if (!wrong) return
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [wrong])
  return { state, again }
}

const logins: Record<string, string> = { agy: 'agy login', codex: 'codex login' }
function CheckRow({
  chosen,
  place,
  state,
  again,
  logIn
}: {
  chosen: Chosen
  place: string
  state?: State
  again: () => void
  /** Opens the agent here, where it asks for the login itself. */
  logIn?: () => void
}) {
  const { notify } = useHost()
  const command = logins[chosen.agent]
  return (
    <div className="pc-state" role="status" data-state={state}>
      {!state ? <LoaderCircle className="st-spin" /> : state === 'ready' ? <Check /> : <TriangleAlert />}
      <span>
        {state ? states[state](names[chosen.agent]) : tr('Checking…')}
        {state === 'login_required' && !logIn && (
          <small>{tr('Run this in a terminal of {place}, then come back.', { place })}</small>
        )}
      </span>
      {state === 'login_required' &&
        (logIn ? (
          <button type="button" className="d-primary" onClick={logIn}>
            {tr('Log in')}
          </button>
        ) : (
          <button
            type="button"
            className="pc-command"
            title={tr('Copy')}
            onClick={() =>
              void navigator.clipboard.writeText(command).then(
                () => notify(tr('Copied.')),
                () => notify(tr("Couldn't copy it."))
              )
            }
          >
            <code>{command}</code>
            <Copy />
          </button>
        ))}
      {state && state !== 'ready' && state !== 'login_required' && state !== 'unsupported_model' && (
        <button type="button" onClick={again}>
          {tr('Check again')}
        </button>
      )}
    </div>
  )
}

const sources = [
  ['agy', tr('With a Google account')],
  ['codex', tr('With a ChatGPT account')]
] as const
/** Without an agent nothing can be done here, and what is missing is only an installation away. */
function NoAgent({ looking, look }: Looking) {
  const [looked, tell] = useState(false)
  return (
    <div className="pc-empty">
      <Bot />
      <h3>{tr('Aibo needs an agent')}</h3>
      <p>
        {tr(
          'Aibo thinks and works through AGY or Codex. Install one of them and log in. When you come back here, it is connected.'
        )}
      </p>
      <Group>
        {sources.map(([agent, account]) => (
          <button key={agent} type="button" onClick={() => void window.aiboPC?.openPage?.(agent)}>
            <AgentIcon agent={agent} />
            {names[agent]}
            <small>{account}</small>
            <span className="d-end">
              {tr('How to install')}
              <ExternalLink />
            </span>
          </button>
        ))}
      </Group>
      <button type="button" disabled={looking} onClick={() => void look().then(() => tell(true))}>
        <RefreshCw className={looking ? 'st-spin' : undefined} />
        {looking ? tr('Looking…') : tr('Look again')}
      </button>
      {looked && !looking && (
        <small role="status">
          {tr('Still nothing. If you have just installed it, close Aibo and open it again.')}
        </small>
      )}
    </div>
  )
}

/** The agents found on this PC. One press takes one. */
export function Agents({
  title,
  note,
  chosen,
  change,
  brain,
  logIn,
  children,
  ...found
}: Looking & {
  title: string
  note: ReactNode
  chosen: Chosen
  change: (next: Chosen) => void
  /** It is about the one Aibo talks through, which has to be ready at any time. */
  brain?: boolean
  logIn?: (agent: AgentChoice['agent'], host: string) => (() => void) | undefined
  /** What only makes sense with an agent. */
  children?: ReactNode
}) {
  const { machines, looking, look } = found
  const rows = machines.flatMap((m) =>
    m.agents.filter((id) => !brain || thinks(id)).map((agent) => ({ host: m.id, place: m.name, agent }))
  )
  const { agent, host } = chosen
  const connected = agent !== 'off' && agent !== 'shell'
  const there = connected && present(machines, chosen)
  const check = useCheck(chosen, !!brain && there)
  // Whoever goes back to an agent finds the model they had there.
  const models = useRef(new Map<string, string | undefined>())
  if (!rows.length) return <NoAgent {...found} />
  const many = new Set(rows.map((r) => r.host)).size > 1
  const place = (id: string) => machines.find((m) => m.id === id)?.name ?? id.replace(/^wsl:/, '')
  const take = (next: { agent: AgentChoice['agent']; host: string }) => {
    models.current.set(host + '/' + agent, chosen.model)
    const key = next.host + '/' + next.agent
    const model = models.current.has(key)
      ? models.current.get(key)
      : next.agent === 'agy'
        ? usualModel
        : undefined
    change({ ...next, model })
  }
  return (
    <>
      <Group
        title={title}
        note={connected && note}
        act={
          <button
            type="button"
            className="pc-again"
            disabled={looking}
            aria-label={tr('Look again')}
            title={tr('Look again')}
            onClick={() => void look()}
          >
            <RefreshCw className={looking ? 'st-spin' : undefined} />
          </button>
        }
      >
        {connected && !there && (
          <button type="button" aria-pressed="true" className="pc-gone">
            <AgentIcon agent={agent} />
            {names[agent]}
            <small>{tr("Can't find it in {place}", { place: place(host) })}</small>
            <span className="pc-mark">
              <TriangleAlert />
            </span>
          </button>
        )}
        {rows.map((row) => {
          const on = row.agent === agent && row.host === host
          return (
            <button
              key={row.host + '/' + row.agent}
              type="button"
              aria-pressed={on}
              onClick={() => !on && take(row)}
            >
              <AgentIcon agent={row.agent} />
              {names[row.agent]}
              {many && <small>{row.place}</small>}
              <span className="pc-mark">{on && <Check />}</span>
            </button>
          )
        })}
        {brain && (
          <button
            type="button"
            aria-pressed={!connected}
            onClick={() => connected && change({ agent: 'off', host })}
          >
            <Unplug />
            {names.off}
            <span className="pc-mark">{!connected && <Check />}</span>
          </button>
        )}
      </Group>
      {there && (
        <Group>
          <ModelChoice
            chosen={{ ...chosen, agent }}
            machines={machines}
            brain={brain}
            again={check.state === 'ready'}
            quiet={brain && check.state !== 'ready'}
            change={(model) => change({ ...chosen, model })}
          />
          {brain && (
            <CheckRow chosen={chosen} place={place(host)} {...check} logIn={logIn?.(agent, host)} />
          )}
        </Group>
      )}
      {connected && children}
    </>
  )
}
