import { useEffect, useState } from 'react'
import { workspacePath, projectPath, post, RequestError } from '@aibo/client'
import type { Issue, IssueState, ServerEvent } from '@aibo/protocol'
import {
  AlarmClock,
  Bell,
  Brain,
  CalendarDays,
  Check,
  ChevronRight,
  ExternalLink,
  FileText,
  ShieldCheck
} from 'lucide-react'
import { useEvent, useData, useMobile, Failed, message, safeLink, dateTime } from './common'

type Schedule = { id: string; title: string; start: string; end: string; url?: string }
type Approval = { id: string; action: string; label: string; expiresAt: string; projectId?: string }
type Challenge = {
  id: string
  label: string
  expiresAt: string
  approvalId: string
  approvalStatus: string
  projectId: string
}
type Question = {
  id: string
  status: string
  patternSummary: string
  proposedRuleMd: string
  shownDate: string
}
type Doc = { id: string; name: string; url: string }
const auth: ServerEvent['type'][] = [
  'auth:2fa_required',
  'auth:approval_required',
  'auth:resolved',
  'anchor:updated'
]
// An unauthorized Google read itself emits google:reauth. Pause these reads
// until a new navigation or connection, so calendar and Drive cannot trigger a retry loop.
function useGoogle<T>(path: string, interval = 0) {
  const [expired, setExpired] = useState(false)
  useEvent((e) => {
    if (e.type === 'google:reauth') setExpired(true)
    if (e.type === 'ws:ready') setExpired(false)
  })
  const result = useData<T>(expired ? null : path, [], interval)
  return expired ? { ...result, error: new RequestError(409, 'google_reauth') } : result
}
const live = (end: string, now: number) => Date.parse(end) > now
const localDay = () => new Date().toLocaleDateString('sv-SE')
function time(iso: string) {
  return iso.length === 10
    ? '종일'
    : new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })
}
function Google({ error, refresh }: { error: unknown; refresh: () => void }) {
  if (error instanceof RequestError) {
    if (error.code === 'google_reauth' || error.status === 401)
      return (
        <a className="google" href="/api/google/start">
          Google 다시 연결 <ExternalLink />
        </a>
      )
    if (error.code === 'google_not_configured') return <span>Google 연동 미설정</span>
  }
  return <button onClick={refresh}>Google 연결 재시도</button>
}
export function Hud({
  calendar,
  count,
  failed
}: Pick<ReturnType<typeof useInbox>, 'calendar' | 'count' | 'failed'>) {
  const { openBrief } = useMobile()
  const next = calendar.data
    ?.filter((e) => (e.end.length === 10 ? e.end > localDay() : live(e.end, Date.now())))
    .sort((a, b) => a.start.localeCompare(b.start))[0]
  return (
    <div className="hud">
      <div className="grow row">
        <CalendarDays />
        {calendar.error ? (
          <Google {...calendar} error={calendar.error} />
        ) : (
          <button onClick={openBrief}>
            {next ? (
              <>
                <b>{time(next.start)}</b> {next.title}
              </>
            ) : calendar.data ? (
              '남은 일정이 없어요'
            ) : (
              '일정 확인 중'
            )}
          </button>
        )}
      </div>
      <button className={count ? 'urgent' : 'alerts'} onClick={openBrief} aria-label="긴급 확인">
        <Bell />
        {failed ? '재확인' : count ? '확인 ' + count : '알림'}
      </button>
    </div>
  )
}
export function useInbox() {
  const { workspace } = useMobile()
  const root = workspacePath(workspace.id)
  const guest = workspace.role === 'guest'
  const approvals = useData<Approval[]>(guest ? null : root + '/approvals', auth, 60000)
  const challenges = useData<Challenge[]>(guest ? null : root + '/challenges', auth, 30000)
  const questions = useData<Question[]>(guest ? null : root + '/arcadia/questions', ['arcadia:question'])
  const calendar = useGoogle<Schedule[]>('/api/google/calendar?range=today', 60000)
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    tick(Date.now())
    const timer = setInterval(
      () => tick(Date.now()),
      challenges.data?.length || approvals.data?.length ? 500 : 30000
    )
    return () => clearInterval(timer)
  }, [challenges.data, approvals.data])
  const codes = challenges.data?.filter((c) => live(c.expiresAt, now)) ?? []
  const actions =
    approvals.data?.filter(
      (a) =>
        a.action !== 'auth.2fa.inject' &&
        live(a.expiresAt, now) &&
        !codes.some((c) => c.approvalId === a.id)
    ) ?? []
  const count = codes.length + actions.length
  return {
    count,
    codes,
    actions,
    now,
    calendar,
    approvals,
    challenges,
    questions,
    guest,
    failed: !!(challenges.error || approvals.error)
  }
}

function Decision({
  decide,
  disabled,
  yes = '승인',
  no = '거절'
}: {
  decide: (ok: boolean) => void
  disabled: boolean
  yes?: string
  no?: string
}) {
  return (
    <div className="row">
      <button className="soft" disabled={disabled} onClick={() => decide(false)}>
        {no}
      </button>
      <button className="primary grow" disabled={disabled} onClick={() => decide(true)}>
        <Check />
        {yes}
      </button>
    </div>
  )
}

function ApprovalCard({
  item,
  now,
  refresh,
  report
}: {
  item: Approval | Challenge
  now: number
  refresh: () => void
  report: (s: string) => void
}) {
  const { client, workspace, network, projects } = useMobile()
  const [busy, setBusy] = useState(false)
  const challenge = 'approvalStatus' in item ? item : null
  const seconds = Math.max(0, Math.ceil((Date.parse(item.expiresAt) - now) / 1000))
  const disabled = busy || network !== 'online' || seconds === 0
  async function send(request: Promise<unknown>, success: string) {
    setBusy(true)
    try {
      await request
      report(success)
    } catch (e) {
      report(message(e))
    } finally {
      setBusy(false)
      refresh()
    }
  }
  function decide(ok: boolean) {
    if (!live(item.expiresAt, Date.now())) return refresh()
    void send(
      client.request(
        workspacePath(workspace.id) + '/approvals/' + (challenge?.approvalId ?? item.id),
        post({ decision: ok ? 'approve' : 'reject' })
      ),
      ok ? '승인했어요.' : '거절했어요.'
    )
  }
  return (
    <article className="card stack sensitive">
      <div className="row">
        <ShieldCheck />
        <strong className="grow">{challenge ? '2단계 인증' : '실행 승인'}</strong>
        <time>{seconds}초 남음</time>
      </div>
      <small>{projects.find((p) => p.id === item.projectId)?.name}</small>
      <b>{item.label}</b>
      {challenge && <p>인증 코드를 이 세션의 원격 브라우저에 한 번만 입력합니다.</p>}
      {challenge?.approvalStatus === 'approved' ? (
        <form
          className="row"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault()
            const input = e.currentTarget.querySelector('input')!
            if (disabled || !live(item.expiresAt, Date.now())) {
              input.value = ''
              refresh()
              return
            }
            // No React state, retry, telemetry or queued transport for this single-use secret.
            const request = client.request('/api/auth/2fa/' + challenge.id, post({ code: input.value }))
            input.value = ''
            void send(request, '인증 코드를 전달했어요.')
          }}
        >
          <input
            className="grow otp"
            required
            disabled={disabled}
            inputMode="numeric"
            autoComplete="one-time-code"
            type="password"
            aria-label="6자리 인증 코드"
            pattern="[0-9]{6}"
            maxLength={6}
            placeholder="••••••"
          />
          <button className="primary" disabled={disabled}>
            코드 전송
          </button>
        </form>
      ) : (
        <Decision disabled={disabled} decide={decide} yes={challenge ? '인증 승인' : '승인'} />
      )}
    </article>
  )
}

function Tasks() {
  const { client, workspace, projectId, open, choose } = useMobile()
  const path = projectId ? projectPath(workspace.id, projectId) : null
  const issues = useData<Issue[]>(path && path + '/issues', ['issue:changed'])
  const states = useData<IssueState[]>(path && path + '/states', ['issue:changed'])
  const [busy, setBusy] = useState('')
  const [error, show] = useState('')
  if (!path)
    return (
      <button className="soft" onClick={choose}>
        프로젝트 선택
      </button>
    )
  if (!issues.data) return <Failed {...issues} />
  if (!states.data) return <Failed {...states} />
  const done = states.data.find((s) => s.stateGroup === 'completed')
  const active = states.data.filter((s) => !['completed', 'cancelled'].includes(s.stateGroup))
  const todo = issues.data
    .filter((i) =>
      active.some(
        (s) =>
          s.id === i.stateId &&
          (i.dueDate ? i.dueDate <= localDay() : s.stateGroup === 'started' || i.priority === 'urgent')
      )
    )
    .sort((a, b) => (a.dueDate ?? 'z').localeCompare(b.dueDate ?? 'z'))
  return (
    <>
      {!todo.length && <p className="quiet">기한이 다가온 이슈나 진행 중인 일이 없어요.</p>}
      {todo.map((i) => (
        <div className="row card" key={i.id}>
          <button className="grow left" onClick={() => open('issue', i.id, i.projectId)}>
            <small>
              {i.issueKey} · {i.dueDate ?? active.find((s) => s.id === i.stateId)?.name}
            </small>
            {i.title}
          </button>
          {done && workspace.role !== 'guest' && (
            <button
              className="soft"
              disabled={!!busy}
              aria-label={i.issueKey + ' 완료'}
              onClick={async () => {
                setBusy(i.id)
                show('')
                try {
                  await client.request(workspacePath(workspace.id) + '/issues/' + i.id, {
                    method: 'PATCH',
                    body: JSON.stringify({ stateId: done.id })
                  })
                  issues.refresh()
                } catch (e) {
                  show(message(e))
                } finally {
                  setBusy('')
                }
              }}
            >
              <Check />
              완료
            </button>
          )}
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
    </>
  )
}
export function Briefing({ inbox }: { inbox: ReturnType<typeof useInbox> }) {
  const { codes, actions, now, questions, calendar, approvals, challenges, guest, failed } = inbox
  const { client, workspace } = useMobile()
  const [week, setWeek] = useState(false)
  const weekly = useGoogle<Schedule[]>('/api/google/calendar?range=week')
  const drive = useGoogle<Doc[]>('/api/google/drive')
  const [result, report] = useState('')
  const [busy, setBusy] = useState(false)
  const q = questions.data?.find(
    (q) => q.status === 'pending' && (!q.shownDate || q.shownDate.slice(0, 10) === localDay())
  )
  const schedule = week ? weekly : calendar
  function refresh() {
    approvals.refresh()
    challenges.refresh()
  }
  return (
    <>
      {result && (
        <p className="feedback" role="status">
          {result}
        </p>
      )}
      {!guest && (
        <>
          <h3>
            <ShieldCheck />
            긴급 확인 · {inbox.count}
          </h3>
          {failed ? (
            <Failed error={approvals.error ?? challenges.error} refresh={refresh} />
          ) : (
            !inbox.count && <p className="quiet">승인이나 인증이 필요한 작업이 없어요.</p>
          )}
          {[...codes, ...actions].map((item) => (
            <ApprovalCard key={item.id} {...{ item, now, report, refresh }} />
          ))}
          {q && (
            <article className="card stack">
              <h3>
                <Brain />
                아르카디아 · 아침 질문
              </h3>
              <p>{q.patternSummary}</p>
              <strong>{q.proposedRuleMd}</strong>
              <Decision
                disabled={busy}
                no="건너뛰기"
                yes="규칙으로 저장"
                decide={async (ok) => {
                  setBusy(true)
                  try {
                    await client.request(
                      workspacePath(workspace.id) + '/arcadia/questions/' + q.id,
                      post({ decision: ok ? 'accept' : 'dismiss' })
                    )
                    report(ok ? '규칙으로 저장했어요.' : '오늘 질문을 건너뛰었어요.')
                    questions.refresh()
                  } catch (e) {
                    report(message(e))
                  } finally {
                    setBusy(false)
                  }
                }}
              />
            </article>
          )}
          {questions.error && (
            <div className="quiet">
              아침 질문을 불러올 수 없어요. <button onClick={questions.refresh}>다시 시도</button>
            </div>
          )}
        </>
      )}
      <h3>
        <AlarmClock />
        오늘 할 일
      </h3>
      <Tasks />
      <div className="row">
        <h3 className="grow">
          <CalendarDays />
          일정
        </h3>
        <div className="switch">
          <button aria-pressed={!week} onClick={() => setWeek(false)}>
            오늘
          </button>
          <button aria-pressed={week} onClick={() => setWeek(true)}>
            이번 주
          </button>
        </div>
      </div>
      {schedule.error ? (
        <Google error={schedule.error} refresh={schedule.refresh} />
      ) : schedule.data?.length === 0 ? (
        <p className="quiet">등록된 일정이 없어요.</p>
      ) : (
        schedule.data?.map((e) => (
          <a className="line" key={e.id} href={safeLink(e.url)} target="_blank" rel="noreferrer">
            <small>
              {week ? (e.start.length === 10 ? e.start.slice(5) : dateTime(e.start)) : time(e.start)}
            </small>
            {e.title}
            {safeLink(e.url) && <ChevronRight />}
          </a>
        ))
      )}
      <h3>
        <FileText />
        최근 Google Drive 문서
      </h3>
      {drive.error ? (
        <Google error={drive.error} refresh={drive.refresh} />
      ) : drive.data?.length === 0 ? (
        <p className="quiet">최근 문서가 없어요.</p>
      ) : (
        drive.data?.map((d) => (
          <a className="line" key={d.id} href={safeLink(d.url)} target="_blank" rel="noreferrer">
            {d.name}
            <ExternalLink />
          </a>
        ))
      )}
    </>
  )
}
