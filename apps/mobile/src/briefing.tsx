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
const needsReauth = (error: unknown) =>
  error instanceof RequestError && error.status === 409 && error.code === 'google_reauth'

// One session backs all three reads. A changed cookie on the HUD's next poll
// also invalidates an open document list and an otherwise idle weekly agenda.
function useGoogle(open: boolean) {
  const { client, network } = useMobile()
  const [stopped, stop] = useState<RequestError>()
  const [visible, setVisible] = useState(() => !document.hidden)
  const online = visible && network === 'online'
  const active = online && !stopped
  const calendar = useData<Schedule[]>(active ? '/api/google/calendar?range=today' : null, [], 60000)
  const weekly = useData<Schedule[]>(active && open ? '/api/google/calendar?range=week' : null)
  const drive = useData<Doc[]>(active && open ? '/api/google/drive' : null)
  const errors = [calendar.error, weekly.error, drive.error]
  const changed = errors.find((e): e is RequestError => e instanceof RequestError && e.status === 401)
  const blocked = changed ?? stopped ?? errors.find((e): e is RequestError => needsReauth(e))
  // Returning from Google can resolve a revoked grant. Only a full reload
  // can replace the current app session and its bound device.
  const retry = () => stop((reason) => (reason?.status === 401 ? reason : undefined))
  useEvent((e) => {
    if (e.type === 'google:reauth') stop((reason) => reason ?? new RequestError(409, 'google_reauth'))
    if (e.type === 'ws:ready') retry()
  })
  useEffect(() => {
    if (blocked && blocked !== stopped) stop(blocked)
  }, [blocked, stopped])
  const resetToday = calendar.reset
  const resetWeek = weekly.reset
  const resetDrive = drive.reset
  useEffect(() => {
    // A page can return from the back-forward cache in the same task.
    const hide = () => {
      setVisible(false)
      resetToday()
      resetWeek()
      resetDrive()
    }
    const resume = () => {
      if (document.hidden) return
      setVisible(true)
      if (client.state === 'online') retry()
    }
    const sync = () => (document.hidden ? hide() : resume())
    window.addEventListener('blur', hide)
    window.addEventListener('focus', resume)
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', resume)
    document.addEventListener('visibilitychange', sync)
    return () => {
      window.removeEventListener('blur', hide)
      window.removeEventListener('focus', resume)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', resume)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [client, resetToday, resetWeek, resetDrive])
  function safe<T>(read: ReturnType<typeof useData<T>>) {
    return blocked && online ? { ...read, data: undefined, error: blocked } : read
  }
  return {
    calendar: safe(calendar),
    weekly: safe(weekly),
    drive: safe(drive),
    blocked: online ? blocked : undefined
  }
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
    if (error.status === 401)
      return <button onClick={() => location.reload()}>로그인 변경 · 새로고침</button>
    if (needsReauth(error))
      return (
        <a
          className="google"
          href="/api/google/start?from=mobile"
          target="_blank"
          rel="noopener noreferrer"
        >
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
export function useInbox(briefOpen: boolean) {
  const { workspace, network } = useMobile()
  const root = workspacePath(workspace.id)
  const guest = workspace.role === 'guest'
  const approvals = useData<Approval[]>(guest ? null : root + '/approvals', auth, 60000)
  const [visible, setVisible] = useState(() => !document.hidden)
  const active = visible && network === 'online' && !guest
  const challenges = useData<Challenge[]>(active ? root + '/challenges' : null, auth, 30000)
  // A request can outlive the sheet. Keep its lock and feedback in the workspace.
  const [sending, setSending] = useState<string[]>([])
  const [result, report] = useState('')
  async function send(item: Approval | Challenge, request: Promise<unknown>, success: string) {
    setSending((ids) => [...ids, item.id])
    report('')
    try {
      await request
      report(success)
    } catch (error) {
      report(message(error))
    } finally {
      setSending((ids) => ids.filter((id) => id !== item.id))
      if ('approvalStatus' in item && item.approvalStatus === 'approved') challenges.reset()
      else {
        approvals.refresh()
        challenges.refresh()
      }
    }
  }
  useEffect(() => {
    if (network !== 'online') challenges.reset()
  }, [network, challenges.reset])
  useEffect(() => {
    const hide = () => {
      // A frozen page can resume before React commits the hidden state.
      challenges.reset()
      setVisible(false)
    }
    const sync = () => (document.hidden ? hide() : setVisible(true))
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', sync)
    return () => {
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', sync)
    }
  }, [challenges.reset])
  const questions = useData<Question[]>(guest ? null : root + '/arcadia/questions', ['arcadia:question'])
  const google = useGoogle(briefOpen)
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    tick(Date.now())
    const timer = setInterval(
      () => tick(Date.now()),
      challenges.data?.length || approvals.data?.length ? 500 : 30000
    )
    return () => clearInterval(timer)
  }, [challenges.data, approvals.data])
  const codes = challenges.data?.filter((c) => live(c.expiresAt, Date.now())) ?? []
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
    ...google,
    approvals,
    challenges,
    sending,
    send,
    result,
    report,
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

// Clear the actual DOM value when the card expires, is dismissed or goes offline.
function clearOnRemoval(input: HTMLInputElement | null) {
  if (input)
    return () => {
      input.value = ''
    }
}

function ApprovalCard({
  item,
  inbox
}: {
  item: Approval | Challenge
  inbox: ReturnType<typeof useInbox>
}) {
  const { client, workspace, network, projects } = useMobile()
  const { now, sending, send } = inbox
  const challenge = 'approvalStatus' in item ? item : null
  const seconds = Math.max(0, Math.ceil((Date.parse(item.expiresAt) - now) / 1000))
  const disabled = sending.includes(item.id) || network !== 'online' || seconds === 0
  const canSend = () =>
    !disabled && !document.hidden && client.state === 'online' && live(item.expiresAt, Date.now())
  function decide(ok: boolean) {
    if (!canSend()) return
    void send(
      item,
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
            if (!canSend()) {
              input.value = ''
              return
            }
            // No React state, retry, telemetry or queued transport for this single-use secret.
            const request = client.request('/api/auth/2fa/' + challenge.id, post({ code: input.value }))
            input.value = ''
            void send(item, request, '인증 코드를 전달했어요.')
          }}
        >
          <input
            ref={clearOnRemoval}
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
  const { codes, actions, result, report, questions, calendar, approvals, challenges, guest, failed } =
    inbox
  const { client, workspace } = useMobile()
  const [week, setWeek] = useState(false)
  const { weekly, drive, blocked } = inbox
  useEffect(() => () => report(''), [report])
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
            !inbox.count && (
              <p className="quiet">
                {challenges.data ? '승인이나 인증이 필요한 작업이 없어요.' : '인증 요청 확인 중…'}
              </p>
            )
          )}
          {[...codes, ...actions].map((item) => (
            <ApprovalCard key={item.id} item={item} inbox={inbox} />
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
      {blocked ? (
        <section>
          <h3>
            <CalendarDays />
            Google 일정과 최근 문서
          </h3>
          {blocked.status === 401 && (
            <p className="quiet">아이보 로그인 상태가 달라져 이전 계정의 자료를 가렸어요.</p>
          )}
          <Google error={blocked} refresh={calendar.refresh} />
        </section>
      ) : (
        <>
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
      )}
    </>
  )
}
