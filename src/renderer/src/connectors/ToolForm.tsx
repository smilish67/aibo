import { useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Braces,
  Check,
  ClipboardList,
  LoaderCircle,
  ShieldCheck
} from 'lucide-react'
import {
  argumentObject,
  connectorLimits,
  record,
  type ExternalTool,
  type ConnectorServer,
  type ConnectorApproval,
  type ConnectorOutput
} from '../../../shared/connectors'
import { Modal, ipc, errorText, useDesk, useAction } from '../app'
import { Endpoint, serverRef } from './Connection'
import { Result } from './Result'
import { Prepare } from './Prepare'
import { proposedInput } from './suggestion'

interface Field {
  key: string
  kind: string
  tip: string
  required: boolean
  options?: string[]
}
function fieldsFor(input: Record<string, unknown>): Field[] | undefined {
  const properties = input.properties
  if (!record(properties)) {
    if (input.additionalProperties === false && !Array.isArray(input.required)) return []
    return
  }
  if (
    Object.keys(properties).length > 20 ||
    input.oneOf ||
    input.anyOf ||
    input.allOf ||
    input.$ref
  )
    return
  const fields: Field[] = []
  for (const [key, schema] of Object.entries(properties)) {
    if (
      !record(schema) ||
      typeof schema.type !== 'string' ||
      !['string', 'integer', 'number', 'boolean'].includes(schema.type) ||
      key.length > 100
    )
      return
    const required = Array.isArray(input.required) && input.required.includes(key)
    const options =
      schema.type === 'boolean'
        ? ['true', 'false']
        : schema.type === 'string' &&
            Array.isArray(schema.enum) &&
            schema.enum.length <= 60 &&
            schema.enum.every((v) => typeof v === 'string' && v.length > 0 && v.length <= 200)
          ? schema.enum
          : undefined
    const tip = typeof schema.description === 'string' ? schema.description.slice(0, 340) : ''
    fields.push({ key, kind: schema.type, tip, required, options })
  }
  return fields
}
function formJson(fields: Field[], values: Record<string, string>) {
  const pairs: [string, string | number | boolean][] = []
  for (const field of fields) {
    const raw = Object.hasOwn(values, field.key) ? values[field.key] : ''
    if (!raw) {
      if (field.required) throw Error(field.key + ' 값을 입력해 주세요.')
      continue
    }
    if (field.kind === 'string') pairs.push([field.key, raw])
    else if (field.kind === 'boolean') pairs.push([field.key, raw === 'true'])
    else {
      const number = Number(raw)
      if (!Number.isFinite(number) || (field.kind === 'integer' && !Number.isSafeInteger(number)))
        throw Error(field.key + '에 올바른 숫자를 입력해 주세요.')
      pairs.push([field.key, number])
    }
  }
  return JSON.stringify(Object.fromEntries(pairs), null, 2)
}

function Approval({
  preview,
  server,
  cancel,
  finish
}: {
  preview: ConnectorApproval
  server: ConnectorServer
  cancel: () => void
  finish: (result?: ConnectorOutput) => void
}) {
  const { who } = useDesk()
  const [consent, agree] = useState(false)
  const [error, fail] = useState('')
  const { busy, act } = useAction()
  const close = () => {
    if (busy) {
      void ipc('connectors:cancel').catch(() => {})
      return
    }
    if (error) {
      finish()
      return
    }
    void ipc('connectors:discard', { token: preview.token }).catch(() => {})
    cancel()
  }
  const run = () =>
    act(async () => {
      if (!consent || preview.owner !== who.id || error) return
      try {
        const value = await ipc<ConnectorOutput>('connectors:commit', {
          token: preview.token,
          approved: true
        })
        finish(value)
      } catch (e) {
        fail(errorText(e))
      }
    })
  return (
    <Modal
      title="외부 도구 실행 검토"
      className="cx-dialog"
      wide
      onClose={close}
      actions={
        <>
          <button className="subtle" onClick={close}>
            {busy ? '요청 중단' : error ? '닫기' : '취소'}
          </button>
          {!error && (
            <button
              className="primary"
              disabled={busy || !consent || preview.owner !== who.id}
              onClick={run}
            >
              {busy ? (
                <>
                  <LoaderCircle size={15} className="spin" />
                  확인 중
                </>
              ) : (
                <>
                  <Check size={15} />
                  이번 한 번 실행
                </>
              )}
            </button>
          )}
        </>
      }
    >
      <Endpoint server={server} />
      <div className="cx-line">
        <b>{who.name}</b>
        <ArrowRight size={14} />
        <code>tools/call · {preview.tool}</code>
      </div>
      <div className="column">
        <b>보낼 인수</b>
        <pre className="cx-preview" dir="ltr">
          {preview.json}
        </pre>
      </div>
      {!!Object.keys(preview.headers).length && (
        <div className="column">
          <b>HTTP 헤더에도 포함할 인수</b>
          <pre className="cx-preview" dir="ltr">
            {JSON.stringify(preview.headers, null, 2)}
          </pre>
          <p className="hint">
            서버의 규칙에 따라 일부 값은 인코딩해 헤더에도 보냅니다. 중간 서버에서 볼 수 있어요.
          </p>
        </div>
      )}
      <div className="cx-warn">
        <AlertTriangle size={16} />
        <p>
          이 서버는 외부 데이터를 변경할 수 있습니다. 도구 목록을 다시 읽고 내용이 일치할 때만
          실행해요. 보낸 뒤에는 중단해도 서버가 이미 처리했을 수 있어요.
        </p>
      </div>
      {error ? (
        <p className="error-note" role="alert">
          {error}
        </p>
      ) : (
        <label className="cx-permit">
          <input
            type="checkbox"
            checked={consent}
            disabled={busy}
            onChange={(e) => agree(e.target.checked)}
          />
          서버 주소와 도구, 보낼 값을 확인했어요.
        </label>
      )}
    </Modal>
  )
}

export function ToolForm({
  tool,
  server,
  reset
}: {
  tool: ExternalTool
  server: ConnectorServer
  reset: () => void
}) {
  const { route } = useDesk()
  const proposal = proposedInput(route, tool)
  const [applied, accept] = useState(false)
  const [confirm, ask] = useState(false)
  const fields = useMemo(() => fieldsFor(tool.input), [tool])
  const [raw, edit] = useState(!fields)
  const [values, change] = useState<Record<string, string>>({})
  const [json, write] = useState('{}')
  const [review, show] = useState<ConnectorApproval>()
  const [result, publish] = useState<ConnectorOutput>()
  const [error, fail] = useState('')
  const { act, busy } = useAction()
  const target = useRef<HTMLDivElement>(null)
  function switchTo(useRaw: boolean) {
    if (!fields || useRaw === raw) return
    try {
      fail('')
      if (useRaw) {
        const next = formJson(
          fields.map((f) => ({ ...f, required: false })),
          values
        )
        if (next.length > connectorLimits.arguments)
          throw Error('모든 입력을 합쳐 24,000자를 넘었어요.')
        write(next)
      } else {
        const input = argumentObject(json)
        const pairs = Object.entries(input).map(([key, value]) => {
          const field = fields.find((f) => f.key === key)
          if (
            !field ||
            typeof value !== (field.kind === 'integer' ? 'number' : field.kind) ||
            (field.options && !field.options.includes(String(value))) ||
            value === ''
          )
            throw Error()
          return [key, String(value)]
        })
        change(Object.fromEntries(pairs))
      }
      edit(useRaw)
    } catch {
      fail('현재 값은 다른 편집 방식으로 옮길 수 없어요. 입력한 내용을 확인해 주세요.')
    }
  }
  const preview = () =>
    act(async () => {
      try {
        fail('')
        const data = raw ? json : formJson(fields ?? [], values)
        if (data.length > connectorLimits.arguments)
          throw Error('모든 입력을 합쳐 24,000자를 넘었어요.')
        const answer = await ipc<ConnectorApproval>('connectors:preview', {
          ...serverRef(server),
          tool: tool.id,
          json: data
        })
        show(answer)
      } catch (e) {
        fail(errorText(e))
      }
    })
  function finish(output?: ConnectorOutput) {
    show(undefined)
    publish(output)
    if (output) requestAnimationFrame(() => target.current?.scrollIntoView({ block: 'nearest' }))
    else reset()
  }
  return (
    <>
      <fieldset className="cx-input" disabled={busy}>
        <div className="cx-prepare">
          <Prepare tool={tool} />
          {proposal && !applied && (
            <button className="subtle" disabled={busy} onClick={() => ask(true)}>
              제안한 입력 불러오기
            </button>
          )}
        </div>
        {route.task && route.toolName === tool.name && route.tab === tool.id && !proposal && (
          <p role="alert" className="error-note">
            제안한 입력을 불러올 수 없어요. 중복한 이름이나 숨긴 문자가 없는 JSON 객체를 사용해
            주세요.
          </p>
        )}
        <div className="between wrap">
          <b>도구 입력</b>
          {fields && (
            <div className="segment">
              <button aria-pressed={!raw} onClick={() => switchTo(false)}>
                <ClipboardList size={14} />
                양식
              </button>
              <button aria-pressed={raw} onClick={() => switchTo(true)}>
                <Braces size={14} />
                JSON
              </button>
            </div>
          )}
        </div>
        {raw ? (
          <label className="field">
            인수 JSON
            <textarea
              aria-label="인수 JSON"
              dir="ltr"
              spellCheck={false}
              autoComplete="off"
              rows={7}
              maxLength={connectorLimits.arguments}
              className="cx-json"
              value={json}
              onChange={(e) => {
                fail('')
                write(e.target.value)
              }}
            />
          </label>
        ) : fields?.length ? (
          fields.map((f) => {
            const set = (v: string) => {
              fail('')
              change((current) => ({ ...current, [f.key]: v }))
            }
            const value = Object.hasOwn(values, f.key) ? values[f.key] : ''
            return (
              <label key={f.key} className="field">
                <span>
                  <b>{f.key}</b>{' '}
                  <small className="muted">
                    {f.required ? '필수' : '선택'} · {f.kind}
                  </small>
                </span>
                {f.options ? (
                  <select value={value} aria-label={f.key} onChange={(e) => set(e.target.value)}>
                    <option value="">선택해 주세요.</option>
                    {f.options.map((choice, i) => (
                      <option value={choice} key={i}>
                        {choice}
                      </option>
                    ))}
                  </select>
                ) : f.kind === 'string' ? (
                  <textarea
                    rows={2}
                    spellCheck={false}
                    autoComplete="off"
                    aria-label={f.key}
                    value={value}
                    maxLength={connectorLimits.arguments}
                    onChange={(e) => set(e.target.value)}
                  />
                ) : (
                  <input
                    type="number"
                    step={f.kind === 'integer' ? '1' : 'any'}
                    aria-label={f.key}
                    value={value}
                    onChange={(e) => set(e.target.value)}
                  />
                )}
                {f.tip && <span className="hint">{f.tip}</span>}
              </label>
            )
          })
        ) : (
          <p className="hint">입력할 항목이 없어요. 빈 객체로 실행을 검토할 수 있어요.</p>
        )}
        <details>
          <summary>서버에서 받은 입력 규칙</summary>
          <pre className="cx-preview">{JSON.stringify(tool.input, null, 2)}</pre>
        </details>
        <div className="cx-note">
          <ShieldCheck size={16} />
          검토할 때는 이 기기에서만 검사해요. 암호나 개인 정보는 넣지 마세요.
        </div>
        {error && (
          <p className="error-note" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy} onClick={preview}>
          {busy ? '규칙 확인 중' : '보낼 내용 검토'}
          <ArrowRight size={15} />
        </button>
      </fieldset>
      <div ref={target}>
        {result && <Result key={result.at} output={result} clear={() => publish(undefined)} />}
      </div>
      {proposal && confirm && (
        <Modal
          title="제안한 입력 확인"
          className="cx-dialog"
          wide
          onClose={() => ask(false)}
          actions={
            <>
              <button className="subtle" onClick={() => ask(false)}>
                취소
              </button>
              <button
                className="primary"
                onClick={() => {
                  accept(true)
                  ask(false)
                  fail('')
                  edit(true)
                  change({})
                  write(proposal)
                  publish(undefined)
                }}
              >
                입력란에 적용
              </button>
            </>
          }
        >
          <Endpoint server={server} local />
          <b>{tool.name}</b>
          <pre className="cx-preview" dir="ltr">
            {proposal}
          </pre>
          <p className="explain">
            현재 입력이 위 값으로 바뀝니다. 적용한 뒤 수정할 수 있어요. 서버에 보내려면 별도로
            검토하고 승인해야 합니다.
          </p>
        </Modal>
      )}
      {review && (
        <Approval preview={review} server={server} cancel={() => show(undefined)} finish={finish} />
      )}
    </>
  )
}
