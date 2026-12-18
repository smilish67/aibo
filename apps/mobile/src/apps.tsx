import { useState } from 'react'
import { AppManifest } from '@aibo/protocol'
import { workspacePath } from '@aibo/client'
import { Boxes, ChevronRight, Play, SlidersHorizontal, Activity } from 'lucide-react'
import { Sheet, useMobile, useData, Failed, message, dateTime } from './common'

type App = {
  id: string
  name: string
  enabled: boolean
  lastRunAt: string | null
  lastStatus: string | null
  manifest: AppManifest
}
type Slider = Extract<AppManifest['mobileSheet']['widgets'][number], { type: 'slider' }>
type Values = Record<string, unknown>

function Threshold({
  widget,
  value,
  onSave,
  disabled
}: {
  widget: Slider
  value: unknown
  onSave: (next: number) => Promise<void>
  disabled: boolean
}) {
  const { key, min, max, step, label } = widget
  const [input, set] = useState<number>()
  const n = input ?? (typeof value === 'number' ? value : min)
  const save = async () => {
    if (input === undefined || disabled) return
    await onSave(input)
    set(undefined)
  }
  return (
    <label className="card stack">
      <span className="row">
        <SlidersHorizontal />
        <span className="grow">{label ?? key}</span>
        <b>{input === undefined && typeof value !== 'number' ? '미설정' : n}</b>
      </span>
      <input
        type="range"
        aria-label={label ?? key}
        {...{ min, max, step, disabled }}
        value={n}
        onChange={(e) => set(e.target.valueAsNumber)}
        onPointerUp={save}
        onKeyUp={save}
        onBlur={save}
        onPointerCancel={() => set(undefined)}
      />
      <span className="row">
        <small className="grow">{min}</small>
        <small>{max}</small>
      </span>
    </label>
  )
}

function Controls({ app, root }: { app: App; root: string }) {
  const { client, workspace, guarded, network } = useMobile()
  const kv = useData<Values>(root + '/kv', ['app:changed'], 15000)
  const [busy, setBusy] = useState(false)
  const [result, report] = useState('')
  const valid = AppManifest.safeParse(app.manifest)
  if (!valid.success) return <p role="alert">앱 설정 형식을 확인해 주세요.</p>
  const disabled = busy || !app.enabled || workspace.role === 'guest' || network !== 'online'
  async function run(task: () => Promise<unknown>, success: string) {
    setBusy(true)
    report('')
    try {
      if ((await task()) !== false) report(success)
    } catch (e) {
      report(message(e))
    } finally {
      setBusy(false)
      kv.refresh()
    }
  }
  const widgets = valid.data.mobileSheet.widgets
  return (
    <>
      <div className="row">
        <small className="grow">
          v{valid.data.version} · {app.enabled ? '활성' : '중지됨'}
        </small>
        <small>{app.lastRunAt ? dateTime(app.lastRunAt) : '실행 기록 없음'}</small>
      </div>
      {workspace.role === 'guest' && <p className="quiet">게스트는 지표만 확인할 수 있어요.</p>}
      {!kv.data ? (
        <Failed {...kv} />
      ) : (
        widgets.map((w, i) => {
          if (w.type === 'action')
            return (
              <button
                key={i}
                className="primary"
                disabled={disabled}
                onClick={() =>
                  run(() => guarded(root + '/tools/' + w.tool, {}), '실행 요청을 보냈어요.')
                }
              >
                <Play />
                {w.label}
              </button>
            )
          const value = kv.data![w.key]
          if (w.type === 'slider')
            return (
              <Threshold
                key={i}
                widget={w}
                value={value}
                disabled={disabled}
                onSave={(n) =>
                  run(
                    () =>
                      client.request(root + '/kv', {
                        method: 'PATCH',
                        body: JSON.stringify({ [w.key]: n })
                      }),
                    '설정을 저장했어요.'
                  )
                }
              />
            )
          const percent = typeof value === 'number' ? Math.round(value * 100) : null
          return (
            <div className="card stack" key={i}>
              <div className="row">
                <Activity />
                <span className="grow">{w.label}</span>
                <b>{percent === null ? '측정 전' : percent + '%'}</b>
              </div>
              {percent !== null && <progress max={100} value={percent} aria-label={w.label} />}
            </div>
          )
        })
      )}
      {!widgets.length && <p className="quiet">이 앱에 등록된 모바일 제어 항목이 없어요.</p>}
      {result && (
        <p className="feedback" role="status">
          {result}
        </p>
      )}
    </>
  )
}
export function Apps() {
  const { workspace } = useMobile()
  const root = workspacePath(workspace.id) + '/apps'
  const apps = useData<App[]>(root, ['app:changed'])
  const [id, select] = useState('')
  const current = apps.data?.find((a) => a.id === id)
  if (!apps.data) return <Failed {...apps} />
  if (!apps.data.length)
    return (
      <div className="empty">
        <Boxes />
        <h2>아직 전역 앱이 없어요</h2>
        <p>데스크톱 보드에서 앱으로 승격한 도구가 여기에 표시돼요.</p>
      </div>
    )
  return (
    <div className="list stack">
      <h2>
        내 앱 <small>{apps.data.length}</small>
      </h2>
      {apps.data.map((a) => (
        <button key={a.id} className="card row app" onClick={() => select(a.id)}>
          <span className="brand">
            <Boxes />
          </span>
          <span className="grow left">
            <b>{a.name}</b>
            <small>{a.lastRunAt ? '최근 실행 ' + dateTime(a.lastRunAt) : '실행 기록 없음'}</small>
          </span>
          <small>{a.enabled ? (a.lastStatus ?? '대기 중') : '중지됨'}</small>
          <ChevronRight />
        </button>
      ))}
      {current && (
        <Sheet title={current.name} close={() => select('')}>
          <Controls app={current} root={root + '/' + encodeURIComponent(id)} />
        </Sheet>
      )}
    </div>
  )
}
