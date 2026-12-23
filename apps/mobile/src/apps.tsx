import { useEffect, useRef, useState } from 'react'
import { Blocks, Play } from 'lucide-react'
import { post } from '@aibo/client'
import type { AppManifest } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { failure, Quiet, since, updated, useHost, useLatest, useRead } from './host'

// Small tools that Aibo made and that check something by themselves on the PC or the server.
export type Tool = {
  id: string
  name: string
  enabled: boolean
  manifest: AppManifest
  lastRunAt: string | null
  lastStatus: string | null
}
type Values = Record<string, unknown>
type Outcome = { status?: string; done?: number; total?: number }
type Range = { min: number; max: number; step: number }

const states: Record<string, string> = {
  ok: tr('Fine'),
  over_limit: tr('Limit reached'),
  no_data: tr('No data'),
  error: tr('Run failed'),
  failed: tr('Run failed')
}
const stateOf = (tool: Tool) =>
  !tool.enabled
    ? tr('Off')
    : tool.lastRunAt
      ? (states[tool.lastStatus ?? ''] ?? tr('Unknown result'))
      : tr('Waiting for the first run')
const alarm = (status?: string | null) =>
  status === 'over_limit' ? 'blocked' : status === 'error' || status === 'failed' ? 'error' : undefined

export function ToolRow({ tool }: { tool: Tool }) {
  const { push } = useHost()
  return (
    <button
      className="item session"
      data-state={tool.enabled ? alarm(tool.lastStatus) : undefined}
      onClick={() => push({ at: 'app', id: tool.id })}
    >
      <span className="mark-of">
        <Blocks />
      </span>
      <span className="item-main">
        <span>{tool.name}</span>
        <small>
          <em>{stateOf(tool)}</em>
          {tool.lastRunAt && <span>{since(tool.lastRunAt)}</span>}
        </small>
      </span>
    </button>
  )
}

const unknown: Record<string, string> = {
  spend_ratio: tr("Waiting for today's usage data"),
  progress_ratio: tr('No issues to count'),
  deadline_ratio: tr('No issues with a due date')
}
const nameOf = (key: string, label?: string) =>
  label || (key === 'daily_limit_usd' ? tr('Daily limit (USD)') : key)
const whenOf = (schedule: string) => {
  const every = /^\*\/(\d+) \* \* \* \*$/.exec(schedule)
  return every ? tr('Every {every} {every/minute/minutes}', { every: every[1] }) : schedule
}

function Slide({
  label,
  value,
  may,
  save,
  ...range
}: Range & { label: string; value: number; may: boolean; save: (value: number) => void }) {
  const [next, set] = useState(value)
  const field = useRef<HTMLInputElement>(null)
  const done = useLatest(save)
  useEffect(() => set(value), [value])
  // A value counts once the finger is lifted, not all the way there.
  useEffect(() => {
    const input = field.current!
    const lifted = () => done.current(input.valueAsNumber)
    input.addEventListener('change', lifted)
    return () => input.removeEventListener('change', lifted)
  }, [])
  return (
    <label className="slide" data-own-touch="">
      <span>
        {label} <b>{next}</b>
      </span>
      <input
        ref={field}
        type="range"
        aria-label={label}
        {...range}
        value={next}
        disabled={!may}
        onChange={(e) => set(e.target.valueAsNumber)}
      />
    </label>
  )
}

export function ToolPage({ id }: { id: string }) {
  const { client, root, workspace, notify, run } = useHost()
  const tools = useRead<Tool[]>(client, root + '/apps', ['app:changed'])
  const path = root + '/apps/' + encodeURIComponent(id)
  const values = useRead<Values>(client, path + '/kv', ['app:changed'])
  const [busy, set] = useState(false)
  const [outcome, show] = useState<{ text: string; state?: string }>()
  const tool = tools.data?.find((t) => t.id === id)
  const may = !!tool?.enabled && workspace.role !== 'guest' && !busy
  async function save(key: string, label: string, value: number, before?: number) {
    const done = await run(() => client.request(path + '/kv', updated('PATCH', { [key]: value })))
    values.reload()
    if (done)
      notify(label + ' ' + value, before === undefined ? undefined : () => void save(key, label, before))
  }
  async function execute(name: string) {
    set(true)
    show(undefined)
    try {
      const { status, done, total } = await client.request<Outcome>(
        path + '/tools/' + encodeURIComponent(name),
        post({})
      )
      const parts = [
        status ? (states[status] ?? status) : tr('It ran'),
        total && tr('{done} of {total}', { total, done })
      ]
      show({ text: parts.filter(Boolean).join(' · '), state: alarm(status) })
    } catch (error) {
      show({ text: failure(error), state: 'error' })
    } finally {
      // An answer can get lost after the work was done.
      values.reload()
      tools.reload()
      set(false)
    }
  }
  return (
    <Quiet read={tools} empty={tools.data && !tool && tr('This tool is gone')}>
      {tool && (
        <div className="page tool">
          <h1>{tool.name}</h1>
          <p className="fine">
            {[whenOf(tool.manifest.schedule), stateOf(tool), tool.lastRunAt && since(tool.lastRunAt)]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <Quiet read={values}>
            {tool.manifest.mobileSheet.widgets.map((w, i) => {
              if (w.type === 'action')
                return (
                  <button key={i} className="main" disabled={!may} onClick={() => void execute(w.tool)}>
                    <Play />
                    {busy ? tr('Running…') : tr(w.label ?? '')}
                  </button>
                )
              const value = values.data?.[w.key]
              const label = nameOf(w.key, w.label && tr(w.label))
              if (typeof value !== 'number' || !Number.isFinite(value))
                return (
                  <p key={i} className="fine">
                    {label} · {unknown[w.key] ?? tr('No value yet')}
                  </p>
                )
              if (w.type === 'progress')
                return (
                  <div key={i} className="amount" data-full={value >= 1 || undefined}>
                    <b>{Math.round(value * 100)}%</b>
                    <span>{label}</span>
                    <progress aria-label={label} value={Math.min(value, 1)} max={1} />
                  </div>
                )
              const { min, max, step } = w
              return (
                <Slide
                  key={i}
                  {...{ label, value, may, min, max, step }}
                  save={(next) => next !== value && void save(w.key, label, next, value)}
                />
              )
            })}
          </Quiet>
          {outcome && (
            <p className="outcome" role="status" data-state={outcome.state}>
              {outcome.text}
            </p>
          )}
        </div>
      )}
    </Quiet>
  )
}
