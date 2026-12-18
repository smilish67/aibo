import { useEffect, useState } from 'react'
import { CalendarDays, Check, File, Pin, Play, RefreshCw, ShieldCheck } from 'lucide-react'
import { CharacterStudio, RequestError, post } from '@aibo/client'
import { ChannelsView, IssuesView, SearchView } from '@aibo/work-ui'
import type { AppManifest, WorkViewProps } from '@aibo/protocol'
import { Status, useHost, useResource, updated, webUrl, type Route } from './shared'

type Approval = { id: string; projectId?: string; label: string; expiresAt: string }
type Challenge = Approval & { approvalStatus: string; approvalId: string }
type Drive = { id: string; name: string; url: string; modifiedTime?: string }
type Appointment = { id: string; title: string; start: string; end: string; url?: string }
type App = {
  id: string
  name: string
  enabled: boolean
  manifest: AppManifest
  lastRunAt: string | null
  lastStatus: string | null
}
type Question = {
  id: string
  patternSummary: string
  proposedRuleMd: string
  evidenceTranscriptIds: string[]
  status: string
  shownDate: string
}
type Note = {
  id: string
  contentMd: string
  projectId: string | null
  sourceTranscriptId: string
  status: string
  createdAt: string
}
const date = (s: string) =>
  s.length === 10 ? s : new Date(s).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' })
export function useInbox() {
  const { root, writable } = useHost()
  const auth = [
    'auth:approval_required',
    'auth:2fa_required',
    'auth:resolved',
    'anchor:updated'
  ] as const
  const approvals = useResource<Approval[]>(writable ? root + '/approvals' : undefined, [...auth])
  const challenges = useResource<Challenge[]>(writable ? root + '/challenges' : undefined, [...auth])
  const reload = () => {
    approvals.reload()
    challenges.reload()
  }
  const count = new Set([
    ...(approvals.data || []).map((a) => a.id),
    ...(challenges.data || []).map((c) => c.approvalId)
  ]).size
  useEffect(() => {
    const expires = [...(approvals.data || []), ...(challenges.data || [])].map((v) =>
      Date.parse(v.expiresAt)
    )
    if (!expires.length) return
    const timer = setTimeout(reload, Math.max(1000, Math.min(...expires) - Date.now() + 100))
    return () => clearTimeout(timer)
  }, [approvals.data, challenges.data])
  return { approvals, challenges, count, reload }
}
type Queue = ReturnType<typeof useInbox>
export function Global({ route, inbox }: { route: Route; inbox: Queue }) {
  const h = useHost()
  const work: WorkViewProps = {
    client: h.client,
    workspaceId: h.workspace.id,
    userId: h.user.id,
    currentProjectId: h.projectId || undefined,
    focusId: route.id,
    onOpen: h.open,
    onDelegate: h.writable
      ? (prompt, id) => {
          const p = id || h.projectId
          if (p) {
            if (h.projectId !== p) h.selectProject(p)
            void h.ask(p, prompt)
          } else h.notify('먼저 프로젝트를 선택하세요.')
        }
      : undefined,
    onBoard: h.writable
      ? (id, payload) =>
          h.run(async () => {
            const c = await h.insert(id, 'live_ref', payload)
            h.focus(id, c.id)
          })
      : undefined
  }
  switch (route.section) {
    case 'search':
      return <SearchView {...work} />
    case 'issues':
      return <IssuesView {...work} />
    case 'channels':
      return <ChannelsView {...work} />
    case 'studio':
      return (
        <CharacterStudio
          client={h.client}
          workspaceId={h.workspace.id}
          canEdit={h.workspace.role === 'owner'}
        />
      )
    case 'inbox':
      return <Inbox queue={inbox} />
    case 'apps':
      return <Apps />
    case 'arcadia':
      return <Arcadia />
  }
}
function Scope({ filtered, set }: { filtered: boolean; set: (v: boolean) => void }) {
  const { projects, projectId: p } = useHost()
  if (!p) return null
  return (
    <button aria-pressed={filtered} onClick={() => set(!filtered)}>
      {filtered && <Check />}
      {projects.find((x) => x.id === p)?.name}만 보기
    </button>
  )
}
function Inbox({ queue }: { queue: Queue }) {
  const { writable, client, root, run, projectId: p } = useHost()
  const { approvals, challenges, reload } = queue
  const [filtered, set] = useState(false)
  const match = (v: Approval) => !filtered || p === v.projectId
  const pending = approvals.data?.filter(match)
  const codes = challenges.data?.filter((c) => match(c) && c.approvalStatus === 'approved')
  function decide(id: string, decision: string) {
    run(
      async () => {
        try {
          await client.request(root + '/approvals/' + id, post({ decision }))
        } finally {
          reload()
        }
      },
      decision === 'approve' ? '승인했습니다.' : '거절했습니다.'
    )
  }
  return (
    <div className="d-scroll">
      <div className="d-page">
        <div className="d-row">
          <h2>승인 및 인증</h2>
          <span className="d-end" />
          <Scope filtered={filtered} set={set} />
          <button title="새로고침" onClick={reload}>
            <RefreshCw />
          </button>
        </div>
        {!writable ? (
          <p>승인 요청은 멤버만 확인할 수 있습니다.</p>
        ) : !pending || !codes ? (
          <Status error={approvals.error || challenges.error} reload={reload} />
        ) : (
          <>
            {!pending.length && !codes.length && <p className="d-card">처리할 요청이 없습니다.</p>}
            {pending.map((a) => (
              <div className="d-card d-row" key={a.id}>
                <ShieldCheck />
                <div>
                  {a.label}
                  <small>{date(a.expiresAt)}까지</small>
                </div>
                <button className="d-end" onClick={() => decide(a.id, 'reject')}>
                  거절
                </button>
                <button className="d-primary" onClick={() => decide(a.id, 'approve')}>
                  승인
                </button>
              </div>
            ))}
            {codes.map((c) => (
              <form
                key={c.id}
                className="d-card d-stack"
                autoComplete="off"
                onSubmit={(e) => {
                  e.preventDefault()
                  const input = e.currentTarget.querySelector('input')!
                  const init = post({ code: input.value })
                  input.value = ''
                  run(async () => {
                    try {
                      await client.request('/api/auth/2fa/' + encodeURIComponent(c.id), init)
                    } finally {
                      reload()
                    }
                  }, '인증번호를 전달했습니다.')
                }}
              >
                <b>{c.label}</b>
                <small>{date(c.expiresAt)}까지 · 이 기기에서 한 번만 입력할 수 있습니다.</small>
                <div className="d-row">
                  <input
                    aria-label="인증번호"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    type="password"
                    required
                    autoComplete="off"
                    placeholder="인증번호 6자리"
                  />
                  <button className="d-primary">인증</button>
                </div>
              </form>
            ))}
          </>
        )}
        {!filtered && <Google />}
      </div>
    </div>
  )
}
function Google() {
  const { projectId: p, writable, insert, run, focus } = useHost()
  const [week, change] = useState(false)
  const events = useResource<Appointment[]>('/api/google/calendar?range=' + (week ? 'week' : 'today'))
  const files = useResource<Drive[]>('/api/google/drive')
  const connect = [events.error, files.error].some(
    (e) => e instanceof RequestError && e.code === 'google_reauth'
  )
  return (
    <>
      <div className="d-row">
        <CalendarDays />
        <h2>Google 캘린더</h2>
        <span className="d-end" />
        <button aria-pressed={!week} onClick={() => change(false)}>
          오늘
        </button>
        <button aria-pressed={week} onClick={() => change(true)}>
          이번 주
        </button>
      </div>
      {connect && <a href="/api/google/start">Google 계정 연결</a>}
      {!events.data ? (
        <Status {...events} />
      ) : !events.data.length ? (
        <p>예정된 일정이 없습니다.</p>
      ) : (
        events.data.map((a) => (
          <div className="d-card" key={a.id}>
            {webUrl(a.url) ? (
              <a target="_blank" rel="noreferrer" href={webUrl(a.url)}>
                {a.title}
              </a>
            ) : (
              a.title
            )}
            <small>
              {date(a.start)} – {date(a.end)}
            </small>
          </div>
        ))
      )}
      <div className="d-row">
        <File />
        <h2>최근 Drive 문서</h2>
        <button className="d-end" title="Drive 새로고침" onClick={files.reload}>
          <RefreshCw />
        </button>
      </div>
      {!files.data ? (
        <Status {...files} />
      ) : !files.data.length ? (
        <p>최근 문서가 없습니다.</p>
      ) : (
        files.data.map((f) => (
          <div key={f.id} className="d-card d-row">
            <a href={webUrl(f.url)} rel="noreferrer" target="_blank">
              {f.name}
            </a>
            {p && writable && webUrl(f.url) && (
              <button
                className="d-end"
                onClick={() =>
                  run(async () => {
                    const card = await insert(p, 'live_ref', {
                      refType: 'drive',
                      refId: f.id,
                      title: f.name,
                      url: f.url,
                      status: f.modifiedTime ? date(f.modifiedTime) : 'Drive'
                    })
                    focus(p, card.id)
                  })
                }
              >
                <Pin />
                보드에 참조
              </button>
            )}
          </div>
        ))
      )}
    </>
  )
}
function Arcadia() {
  const { root, projectId: p, writable, client, run } = useHost()
  const path = root + '/arcadia'
  const q = useResource<Question[]>(path + '/questions', ['arcadia:question'])
  const n = useResource<Note[]>(path + '/notes', ['arcadia:question'])
  const index = useResource<{ contentMd: string }>(path + '/index', ['arcadia:question'])
  const [filtered, set] = useState(false)
  const notes = n.data?.filter((v) => !filtered || v.projectId === p)
  const questions = q.data?.filter((v) => v.status === 'pending')
  const decide = (id: string, decision: string) =>
    run(async () => {
      await client.request(path + '/questions/' + id, post({ decision }))
      q.reload()
      n.reload()
      index.reload()
    })
  return (
    <div className="d-scroll">
      <div className="d-page">
        <div className="d-row">
          <h2>아르카디아</h2>
          <span className="d-end" />
          <Scope filtered={filtered} set={set} />
          <button
            title="새로고침"
            onClick={() => {
              q.reload()
              n.reload()
              index.reload()
            }}
          >
            <RefreshCw />
          </button>
        </div>
        {!filtered && (
          <>
            <h3>아침 질문</h3>
            {!questions ? (
              <Status {...q} />
            ) : !questions.length ? (
              <p>새 질문이 없습니다.</p>
            ) : (
              questions.map((v) => (
                <div className="d-card" key={v.id}>
                  <b>{v.patternSummary}</b>
                  <pre>{v.proposedRuleMd}</pre>
                  <small>
                    {v.shownDate} · 근거 대화 {v.evidenceTranscriptIds.length}개
                  </small>
                  {writable && (
                    <div className="d-row">
                      <button onClick={() => decide(v.id, 'dismiss')}>넘기기</button>
                      <button className="d-primary" onClick={() => decide(v.id, 'accept')}>
                        규칙으로 저장
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
            <h3>확인한 규칙</h3>
            {index.data ? (
              <pre className="d-card">{index.data.contentMd || '저장된 규칙이 없습니다.'}</pre>
            ) : (
              <Status {...index} />
            )}
          </>
        )}
        <h3>기록</h3>
        {!notes ? (
          <Status {...n} />
        ) : !notes.length ? (
          <p>아직 기록이 없습니다.</p>
        ) : (
          notes.map((v) => (
            <div className="d-card" key={v.id}>
              <small>
                {date(v.createdAt)} · {v.status}
              </small>
              <pre>{v.contentMd}</pre>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
function Apps() {
  const { root } = useHost()
  const apps = useResource<App[]>(root + '/apps', ['app:changed'])
  return (
    <div className="d-scroll">
      <div className="d-page">
        <div className="d-row">
          <h2>전역 앱</h2>
          <button title="새로고침" className="d-end" onClick={apps.reload}>
            <RefreshCw />
          </button>
        </div>
        {!apps.data ? (
          <Status {...apps} />
        ) : !apps.data.length ? (
          <p className="d-card">보드에서 반복 작업을 위한 산출물을 전역 앱으로 승격하세요.</p>
        ) : (
          apps.data.map((a) => <AppPanel key={a.id} app={a} refresh={apps.reload} />)
        )}
      </div>
    </div>
  )
}
function AppPanel({ app, refresh }: { app: App; refresh: () => void }) {
  const { root, writable, run, client } = useHost()
  const path = root + '/apps/' + encodeURIComponent(app.id)
  const kv = useResource<Record<string, unknown>>(path + '/kv', ['app:changed'])
  const [result, show] = useState('')
  const enabled = writable && app.enabled
  return (
    <section className="d-card d-stack">
      <div className="d-row">
        <h3>{app.name}</h3>
        <small>
          {app.enabled ? '사용 중' : '사용 중지'} · v{app.manifest.version}
        </small>
      </div>
      <small>
        실행 주기 {app.manifest.schedule} ·{' '}
        {app.lastRunAt ? date(app.lastRunAt) + ' ' + (app.lastStatus || '') : '실행 기록 없음'}
      </small>
      {!kv.data ? (
        <Status {...kv} />
      ) : (
        app.manifest.mobileSheet.widgets.map((w, i) => {
          if (w.type === 'action')
            return (
              <button
                key={i}
                disabled={!enabled}
                className="d-primary"
                onClick={() =>
                  run(async () => {
                    const output = await client.request(
                      path + '/tools/' + encodeURIComponent(w.tool),
                      post()
                    )
                    show(JSON.stringify(output, null, 2) ?? '실행했습니다.')
                    kv.reload()
                    refresh()
                  })
                }
              >
                <Play />
                {w.label}
              </button>
            )
          const v = Number(kv.data![w.key])
          if (w.type === 'progress')
            return (
              <label key={i}>
                {w.label} {Number.isFinite(v) ? Math.round(v * 100) + '%' : '측정 전'}
                <progress value={Number.isFinite(v) ? v : 0} max={1} />
              </label>
            )
          return (
            <Slider
              key={w.key + v}
              label={w.label || (w.key === 'daily_limit_usd' ? '일일 한도 (USD)' : w.key)}
              value={Number.isFinite(v) ? v : w.min}
              {...{ min: w.min, max: w.max, step: w.step }}
              enabled={enabled}
              save={(value) =>
                run(async () => {
                  await client.request(path + '/kv', updated('PATCH', { [w.key]: value }))
                  kv.reload()
                }, '설정을 저장했습니다.')
              }
            />
          )
        })
      )}
      {result && <pre>{result}</pre>}
    </section>
  )
}
function Slider({
  label,
  value,
  enabled,
  save,
  ...range
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  enabled: boolean
  save: (n: number) => void
}) {
  const [next, set] = useState(value)
  return (
    <div className="d-row">
      <label className="d-grow">
        {label} · {next}
        <input
          type="range"
          {...range}
          value={next}
          onChange={(e) => set(e.target.valueAsNumber)}
          disabled={!enabled}
        />
      </label>
      <button disabled={!enabled || next === value} onClick={() => save(next)}>
        저장
      </button>
    </div>
  )
}
