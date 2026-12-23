import { useEffect, useRef, useState } from 'react'
import { post, RequestError, workspacePath, type InstructionProgress } from './transport.ts'
import type { ShellProps } from './session.tsx'

type Frame = Extract<InstructionProgress, { type: 'read-access' }>
type Category = Frame['category']
type Policy = 'ask' | 'allow' | 'deny'
type Decision = 'once' | 'skip' | 'allow' | 'deny'
type Settings = { provider: string | null; binding: string; controls: Record<Category, Policy> }
const path = '/assistant/read-access'
const categories = { channel: '비공개 채널', file: '개인 파일', calendar: '일정' }
const policies = { ask: '매번 묻기', allow: '계속 허용', deny: '계속 차단' }
const choices = {
  once: '이번 요청만 허용',
  skip: '이번만 거절',
  allow: policies.allow,
  deny: policies.deny
}

export type ReadRequest = {
  frame: Frame
  owner: string
  slot: string
  turn: string
  status: 'waiting' | 'sending' | 'failed' | 'expired'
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
    const expires = Date.parse(frame.expiresAt)
    let sending = false
    const change = (status: ReadRequest['status']) =>
      set((rows) => rows.map((row) => (row.frame === frame ? { ...row, status } : row)))
    function expire() {
      controller.abort()
      change('expired')
    }
    async function decide(decision: Decision) {
      if (sending || signal.aborted) return
      if (Date.now() >= expires) return expire()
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
        controller.abort()
        set((rows) => rows.filter((row) => row.frame !== frame))
      } catch (error) {
        if (signal.aborted) return
        if ((error instanceof RequestError && error.status === 404) || Date.now() >= expires)
          return expire()
        sending = false
        change('failed')
      }
    }
    set((rows) => [...rows, { frame, owner, slot, turn, status: 'waiting', decide }])
    if (Date.now() >= expires) return expire()
    const timer = window.setTimeout(expire, expires - Date.now())
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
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
  return { requests: requests.filter((row) => row.owner === owner), receive, finish }
}

export function ReadPrompt({ request, question }: { request: ReadRequest; question?: string }) {
  const { frame, status, decide } = request
  const category = categories[frame.category]
  if (status === 'expired') return <small role="status">{category} 공유 요청이 만료됐어요.</small>
  return (
    <div
      className="d-read-prompt"
      data-aibo-consent={request.turn}
      role="group"
      aria-label={category + ' 원문 공유'}
    >
      {question && (
        <div className="d-truncate" title={question}>
          {question}
        </div>
      )}
      <div>
        <b>{frame.subject}</b>, 필요한 만큼 <b>{frame.provider}</b>에 보낼까요?
      </div>
      <div className="d-read-hint">‘계속’을 고르면 기억해요. 모델 설정에서 바꿀 수 있어요.</div>
      {status === 'sending' && <div role="status">선택을 전달하고 있어요…</div>}
      {status === 'failed' && <div role="alert">선택을 확인하지 못했어요. 다시 선택해 주세요.</div>}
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
      if (change) tell(categories[change.category] + ' 설정을 저장했어요.')
    } catch {
      if (controller.signal.aborted) return
      set(undefined)
      tell(
        change
          ? '저장 여부를 확인할 수 없어요. 현재 설정을 다시 불러오세요.'
          : '현재 설정을 불러오지 못했어요.'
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
    <section className="d-read-settings" aria-label="모델에 보내는 원문">
      <h3>모델에 보내는 원문</h3>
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
          <small>{data.provider}에 부탁한 일에 필요한 만큼만 보내요. 고르면 바로 적용돼요.</small>
        </>
      ) : (
        data && <p>저장된 대화 모델이 없어요.</p>
      )}
      <div role="status">{busy ? (data ? '저장 중…' : '불러오는 중…') : message}</div>
      {!busy && !data && (
        <button type="button" onClick={() => void load()}>
          다시 불러오기
        </button>
      )}
    </section>
  )
}
