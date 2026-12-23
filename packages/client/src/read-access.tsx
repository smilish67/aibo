import { useEffect, useRef, useState } from 'react'
import { tr } from '@aibo/words'
import { rich } from '@aibo/words/react'
import { post, RequestError, workspacePath, type InstructionProgress } from './transport.ts'
import type { ShellProps } from './session.tsx'

type Frame = Extract<InstructionProgress, { type: 'read-access' }>
type Category = Frame['category']
type Policy = 'ask' | 'allow' | 'deny'
type Decision = 'once' | 'skip' | 'allow' | 'deny'
type Settings = { provider: string | null; binding: string; controls: Record<Category, Policy> }
const path = '/assistant/read-access'
const categories = {
  channel: tr('Private channel'),
  file: tr('Personal files'),
  calendar: tr('Calendar')
}
const policies = { ask: tr('Ask every time'), allow: tr('Always allow'), deny: tr('Always block') }
const choices = {
  once: tr('Allow this once'),
  skip: tr('Not this time'),
  allow: policies.allow,
  deny: policies.deny
}

export type ReadRequest = {
  frame: Frame
  owner: string
  slot: string
  turn: string
  status: 'waiting' | 'sending' | 'failed'
  decide: (decision: Decision) => void
}

// Keep decisions with the open stream, even when its panel temporarily shows another area.
// No permission, provider or pending prompt is persisted in the renderer.
export function useReadRequests({ client, workspace, user, deviceId }: ShellProps) {
  const owner = JSON.stringify([workspace.id, user.id, deviceId])
  const [requests, set] = useState<ReadRequest[]>([])
  const active = useRef(new Map<string, { turn: string; controller: AbortController }>())
  useEffect(() => {
    const controllers = active.current
    return () => {
      for (const { controller } of controllers.values()) controller.abort()
      controllers.clear()
    }
  }, [client, owner])

  function receive(slot: string, turn: string, frame: Frame) {
    if (active.current.has(frame.id)) return
    const controller = new AbortController()
    active.current.set(frame.id, { turn, controller })
    const { signal } = controller
    let sending = false
    const change = (status: ReadRequest['status']) =>
      set((rows) => rows.map((row) => (row.frame === frame ? { ...row, status } : row)))
    async function decide(decision: Decision) {
      if (sending || signal.aborted) return
      sending = true
      change('sending')
      try {
        const result = await client.request<{ ok: boolean }>(
          workspacePath(workspace.id) + path + '/' + frame.id,
          {
            ...post({ decision }),
            headers: { 'X-Aibo-Device': deviceId },
            signal: AbortSignal.any([signal, AbortSignal.timeout(12000)])
          }
        )
        if (result?.ok !== true) throw Error('unconfirmed')
        if (signal.aborted) return
        settle(frame.id)
      } catch (error) {
        if (signal.aborted) return
        // The request behind it has ended.
        if (error instanceof RequestError && error.status === 404) return settle(frame.id)
        sending = false
        change('failed')
      }
    }
    set((rows) => [...rows, { frame, owner, slot, turn, status: 'waiting', decide }])
  }
  /** It waits for the person as long as it takes, and goes once it is answered or the request ends. */
  function settle(id: string) {
    active.current.get(id)?.controller.abort()
    set((rows) => rows.filter((row) => row.frame.id !== id))
  }
  function finish(turn: string) {
    for (const [id, entry] of active.current) {
      if (entry.turn !== turn) continue
      entry.controller.abort()
      active.current.delete(id)
    }
    set((rows) =>
      rows.some((row) => row.turn === turn) ? rows.filter((row) => row.turn !== turn) : rows
    )
  }
  return { requests: requests.filter((row) => row.owner === owner), receive, settle, finish }
}

export function ReadPrompt({ request, question }: { request: ReadRequest; question?: string }) {
  const { frame, status, decide } = request
  const category = categories[frame.category]
  return (
    <div
      className="d-read-prompt"
      data-aibo-consent={request.turn}
      role="group"
      aria-label={tr('Share the original: {category}', { category })}
    >
      {question && (
        <div className="d-truncate" title={question}>
          {question}
        </div>
      )}
      <div>
        {rich('Send {subject} to {provider}, only as much as needed?', {
          subject: <b>{frame.subject}</b>,
          provider: <b>{frame.provider}</b>
        })}
      </div>
      <div className="d-read-hint">
        {tr('“Always” is remembered. You can change it in the model settings.')}
      </div>
      {status === 'sending' && <div role="status">{tr('Passing on your choice…')}</div>}
      {status === 'failed' && (
        <div role="alert">{tr("Couldn't confirm your choice. Please choose again.")}</div>
      )}
      <div className="d-read-actions">
        {(Object.keys(choices) as Decision[]).map((choice) => (
          <button
            type="button"
            key={choice}
            aria-disabled={status === 'sending'}
            onClick={() => decide(choice)}
          >
            {choices[choice]}
          </button>
        ))}
      </div>
    </div>
  )
}

export function ReadAccessSettings({
  client,
  workspace,
  deviceId
}: Pick<ShellProps, 'client' | 'workspace' | 'deviceId'>) {
  const root = workspacePath(workspace.id)
  const [data, set] = useState<Settings>()
  const [message, tell] = useState('')
  const [busy, mark] = useState(false)
  const current = useRef<AbortController | null>(null)
  async function load(change?: { binding: string; category: Category; policy: Policy }) {
    if (current.current) return
    const controller = new AbortController()
    current.current = controller
    mark(true)
    tell('')
    try {
      const result = await client.request<Settings>(root + path, {
        ...(change && { method: 'PUT', body: JSON.stringify(change) }),
        headers: { 'X-Aibo-Device': deviceId },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)])
      })
      if (controller.signal.aborted) return
      set(result)
      if (change)
        tell(tr('Saved the setting for {categories}.', { categories: categories[change.category] }))
    } catch {
      if (controller.signal.aborted) return
      set(undefined)
      tell(
        change
          ? tr("Can't tell whether it was saved. Load the current settings again.")
          : tr("Couldn't load the current settings.")
      )
    } finally {
      if (!controller.signal.aborted) {
        current.current = null
        mark(false)
      }
    }
  }
  useEffect(() => {
    void load()
    return () => {
      current.current?.abort()
      current.current = null
    }
  }, [client, root, deviceId])

  return (
    <section className="d-read-settings" aria-label={tr('Originals sent to the model')}>
      <h3>{tr('Originals sent to the model')}</h3>
      {data?.provider ? (
        <>
          <div>
            {(Object.keys(categories) as Category[]).map((category) => (
              <div
                className="d-read-choice"
                role="group"
                aria-label={categories[category]}
                key={category}
              >
                <span>{categories[category]}</span>
                <span>
                  {(Object.keys(policies) as Policy[]).map((policy) => (
                    <button
                      type="button"
                      key={policy}
                      aria-pressed={data.controls[category] === policy}
                      aria-disabled={busy}
                      onClick={() => {
                        if (data.controls[category] !== policy)
                          void load({ binding: data.binding, category, policy })
                      }}
                    >
                      {policies[policy]}
                    </button>
                  ))}
                </span>
              </div>
            ))}
          </div>
          <small>
            {tr('Only what a task you gave {provider} needs is sent. Your choice applies right away.', {
              provider: data.provider
            })}
          </small>
        </>
      ) : (
        data && <p>{tr('No conversation model is saved.')}</p>
      )}
      <div role="status">{busy ? (data ? tr('Saving…') : tr('Loading…')) : message}</div>
      {!busy && !data && (
        <button type="button" onClick={() => void load()}>
          {tr('Load again')}
        </button>
      )}
    </section>
  )
}
