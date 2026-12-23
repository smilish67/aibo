import { MemoryRoom } from './memory'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  BookOpen,
  CalendarDays,
  Check,
  Blocks,
  CircleCheck,
  File,
  Pin,
  Play,
  RefreshCw,
  ShieldCheck
} from 'lucide-react'
import { usePC, VoiceSetup } from './machine'
import { CharacterStudio, RequestError, post } from '@aibo/client'
import { ChannelsView, IssuesView, WebLink } from '@aibo/work-ui'
import { Id, type AppManifest, type WorkViewProps } from '@aibo/protocol'
import {
  Empty,
  Status,
  failure,
  localReview,
  useHost,
  useResource,
  updated,
  webUrl,
  type Route
} from './shared'
import { replaceLink } from './links'
import './global.css'

type RequestItem = { id: string; projectId?: string; label: string; expiresAt: string }
type Approval = RequestItem & { action: string }
const injection = 'auth.2fa.inject'
type Challenge = RequestItem & {
  approvalStatus: string
  approvalId: string
  projectId: string
  anchorId: string
  areaId: string | null
}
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
  const { root, writable, projects } = useHost()
  const [reauth, setReauth] = useState(false)
  const [loginChanged, setLoginChanged] = useState(false)
  const invalidateLogin = useCallback(() => setLoginChanged(true), [])
  const auth = [
    'auth:approval_required',
    'auth:2fa_required',
    'auth:resolved',
    'anchor:updated'
  ] as const
  const approvals = useResource<Approval[]>(writable ? root + '/approvals' : undefined, [...auth])
  const challenges = useResource<Challenge[]>(writable ? root + '/challenges' : undefined, [...auth])
  const reload = useCallback(() => {
    approvals.reload()
    challenges.reload()
  }, [approvals.reload, challenges.reload])
  // The badge and the list must agree even when only one request has returned.
  // An unapproved challenge is represented by its approval, never another row.
  const [busy, setBusy] = useState(new Set<string>())
  const [resolved, setResolved] = useState(new Set<string>())
  const active = new Set(projects.map((project) => project.id))
  const visible = (row: RequestItem) =>
    (!row.projectId || active.has(row.projectId)) && !resolved.has(row.id)
  const codes = challenges.data?.filter((c) => visible(c) && c.approvalStatus === 'approved')
  const byApproval = new Map(challenges.data?.map((c) => [c.approvalId, c]))
  const pending = approvals.data?.filter((a) => {
    if (!visible(a)) return false
    const challenge = byApproval.get(a.id)
    if (challenge) return challenge.projectId === a.projectId && challenge.approvalStatus === 'pending'
    // A successful challenge read supersedes stale device approvals. Keep
    // the row visible during an outage, without guessing a destination.
    return a.action !== injection || !challenges.data
  })
  const count = (pending?.length ?? 0) + (codes?.length ?? 0)
  async function submit(id: string, action: () => Promise<unknown>) {
    setBusy((ids) => new Set(ids).add(id))
    try {
      await action()
      setResolved((ids) => new Set(ids).add(id))
    } finally {
      setBusy((ids) => {
        const next = new Set(ids)
        next.delete(id)
        return next
      })
      reload()
    }
  }
  useEffect(() => {
    // Hold successful decisions through a slow refresh, including a return
    // from the board. Drop them once the authoritative list catches up.
    const remaining = new Set([...(approvals.data ?? []), ...(challenges.data ?? [])].map((v) => v.id))
    setResolved((ids) => (ids.size ? new Set([...ids].filter((id) => remaining.has(id))) : ids))
  }, [approvals.data, challenges.data])
  useEffect(() => {
    const expires = [...(approvals.data || []), ...(challenges.data || [])].map((v) =>
      Date.parse(v.expiresAt)
    )
    if (!expires.length) return
    const timer = setTimeout(reload, Math.max(1000, Math.min(...expires) - Date.now() + 100))
    return () => clearTimeout(timer)
  }, [approvals.data, challenges.data])
  return {
    approvals,
    challenges,
    byApproval,
    pending,
    codes,
    count,
    reload,
    submit,
    busy,
    reauth: reauth && !loginChanged,
    loginChanged,
    invalidateLogin,
    setReauth
  }
}
type Queue = ReturnType<typeof useInbox>
export function Global({ route, inbox }: { route: Route; inbox: Queue }) {
  const h = useHost()
  const pc = usePC()
  const live = useRef(false)
  useLayoutEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  // Preserve the surface, drafts and caret. The initial route is consumed by
  // the mounted view. Its subsequent selections update only the share URL.
  const onFocusChange = useCallback(
    (id?: string) => {
      if (!live.current || (route.section !== 'issues' && route.section !== 'channels')) return
      if (!id) replaceLink()
      else if (Id.safeParse(id).success)
        replaceLink(h.workspace.id, { kind: route.section === 'issues' ? 'issue' : 'thread', id })
    },
    [route.section, h.workspace.id]
  )
  const work: WorkViewProps & {
    onReview?: (
      source: { kind: 'issue' | 'thread'; id: string },
      projectId?: string,
      label?: string
    ) => void
    onFocusChange: typeof onFocusChange
    onSubjectProjectChange: typeof h.setSubjectProject
  } = {
    client: h.client,
    workspaceId: h.workspace.id,
    userId: h.user.id,
    currentProjectId: h.projectId || undefined,
    focusId: route.id,
    onFocusChange,
    onSubjectProjectChange: h.setSubjectProject,
    onOpen: (...args) => {
      if (live.current) h.open(...args)
    },
    onReview: h.writable
      ? (source, id, label) => {
          const p = id || h.projectId
          if (p) {
            if (h.projectId !== p) h.selectProject(p)
            void h.ask(
              p,
              source.kind === 'issue'
                ? (label ?? '이') + ' 이슈를 검토해 줘.'
                : '이 스레드를 검토해 줘.',
              [],
              { id: crypto.randomUUID(), delegation: source }
            )
          } else h.notify('먼저 프로젝트를 선택하세요.')
        }
      : undefined,
    onBoard: h.writable
      ? (id, payload) =>
          h.run(async () => {
            const c = await h.insert(id, 'live_ref', payload)
            if (live.current) h.focus(id, c.id)
          })
      : undefined
  }
  switch (route.section) {
    case 'issues':
      return <IssuesView {...work} />
    case 'channels':
      return (
        <ChannelsView
          {...work}
          companionName={h.character?.manifest.displayName}
          initialChannelId={route.channelId}
          workspaceWide={route.workspaceWide}
          onChannelChange={h.setActiveChannel}
          onChannelLink={(id, workspaceWide) => {
            if (!live.current) return
            if (id && Id.safeParse(id).success)
              replaceLink(h.workspace.id, { kind: 'channel', id, workspaceWide })
            else replaceLink()
          }}
        />
      )
    case 'studio':
      return (
        <CharacterStudio
          voiceSetup={<VoiceSetup />}
          pickModelFolder={
            localReview && pc.status && window.aiboPC
              ? () => window.aiboPC!.pickDirectory('model')
              : undefined
          }
          client={h.client}
          workspaceId={h.workspace.id}
          canEdit={h.workspace.role === 'owner'}
        />
      )
    case 'inbox':
    case 'apps':
    case 'arcadia':
      if (!h.writable) return <p className="d-empty">워크스페이스 멤버만 확인할 수 있어요.</p>
      if (route.section === 'inbox') return <Inbox queue={inbox} />
      if (route.section === 'apps') return <Apps />
      return localReview ? <MemoryRoom /> : <Arcadia />
  }
}
function StageHeader({
  title,
  filtered,
  set,
  reload
}: {
  title: string
  filtered: boolean
  set: (v: boolean) => void
  reload: () => void
}) {
  const { projects, projectId: p } = useHost()
  const project = projects.find((x) => x.id === p)
  return (
    <header className="d-row">
      <h2>{title}</h2>
      <span className="d-end" />
      {project && (filtered || projects.length > 1) && (
        <button aria-pressed={filtered} onClick={() => set(!filtered)}>
          {filtered && <Check />}
          {project.name}만 보기
        </button>
      )}
      <button title="새로고침" onClick={reload}>
        <RefreshCw />
      </button>
    </header>
  )
}
function Inbox({ queue }: { queue: Queue }) {
  const { projects, client, root, run, projectId: p, focus, notify } = useHost()
  const { approvals, challenges, reload, busy, submit } = queue
  const [filtered, set] = useState(false)
  useEffect(() => {
    reload()
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [reload])
  const names = new Map(projects.map((project) => [project.id, project.name]))
  const match = (v: RequestItem) => !filtered || !p || p === v.projectId
  const pending = queue.pending?.filter(match)
  const codes = queue.codes?.filter(match)
  const error = approvals.error || challenges.error
  const opening = useRef<AbortController | undefined>(undefined)
  useLayoutEffect(() => () => opening.current?.abort(), [])
  async function reveal(target: Challenge, link: HTMLButtonElement) {
    // The card may have been archived or the request resolved in another
    // window since this list rendered. Check before changing either desk.
    opening.current?.abort()
    const controller = new AbortController()
    opening.current = controller
    const { signal } = controller
    try {
      const rows = await client.request<Challenge[]>(root + '/challenges', { signal })
      if (signal.aborted || !link.isConnected) return
      const current = rows.find((row) => row.id === target.id)
      if (
        !current?.areaId ||
        current.projectId !== target.projectId ||
        current.approvalId !== target.approvalId ||
        current.anchorId !== target.anchorId ||
        current.areaId !== target.areaId
      ) {
        reload()
        notify('이 요청의 세션을 더 이상 열 수 없어요.')
        return
      }
      focus(current.projectId, current.anchorId, current.areaId)
    } catch (e) {
      if (!signal.aborted && link.isConnected) notify(failure(e))
    }
  }
  function target(row: Approval | Challenge) {
    const { projectId } = row
    if (!projectId) return '워크스페이스'
    const name = names.get(projectId)
    if ('action' in row && row.action !== injection)
      return (
        <button type="button" onClick={() => focus(projectId)}>
          {name} · 보드 열기
        </button>
      )
    const challenge = 'anchorId' in row ? row : queue.byApproval.get(row.id)
    if (!challenge || !Id.safeParse(challenge.areaId).success) return name
    return (
      <button type="button" onClick={(e) => void reveal(challenge, e.currentTarget)}>
        {name} · 세션 보기
      </button>
    )
  }
  function decide(id: string, decision: string) {
    opening.current?.abort()
    run(
      () => submit(id, () => client.request(root + '/approvals/' + id, post({ decision }))),
      decision === 'approve' ? '승인했어요.' : '거절했어요.'
    )
  }
  return (
    <div className="d-scroll">
      <div className="d-page d-overview">
        <StageHeader title="받은 편지함" filtered={filtered} set={set} reload={reload} />
        {(!pending || !codes) && <Status error={error} reload={reload} />}
        {pending && codes && !pending.length && !codes.length && (
          <Empty
            sign={<CircleCheck />}
            title={filtered && queue.count ? '이 프로젝트에는 없어요' : '기다리는 일이 없어요'}
          >
            <p>허락이 필요한 일이 생기면 여기에 모여요.</p>
          </Empty>
        )}
        {pending?.map((a) => (
          <div className="d-card d-row d-request" key={a.id}>
            <ShieldCheck />
            <div>
              <b>{a.label}</b>
              <small>
                {target(a)} · {date(a.expiresAt)}까지
              </small>
            </div>
            <button className="d-end" disabled={busy.has(a.id)} onClick={() => decide(a.id, 'reject')}>
              거절
            </button>
            <button
              className="d-primary"
              disabled={busy.has(a.id) || (a.action === injection && !queue.byApproval.has(a.id))}
              onClick={() => decide(a.id, 'approve')}
            >
              승인
            </button>
          </div>
        ))}
        {codes?.map((c) => (
          <form
            key={c.id}
            className="d-card d-stack d-request"
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault()
              if (busy.has(c.id)) return
              opening.current?.abort()
              const input = e.currentTarget.querySelector('input')!
              const init = post({ code: input.value })
              input.value = ''
              run(
                () =>
                  submit(c.id, () => client.request('/api/auth/2fa/' + encodeURIComponent(c.id), init)),
                '인증번호를 전달했어요.'
              )
            }}
          >
            <div>
              <b>{c.label}</b>
              <small>
                {target(c)} · {date(c.expiresAt)}까지 · 이 기기에서 한 번만 입력할 수 있어요.
              </small>
            </div>
            <div className="d-row">
              <input
                disabled={busy.has(c.id)}
                aria-label="인증번호"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                type="password"
                required
                autoComplete="off"
                placeholder="인증번호 6자리"
              />
              <button disabled={busy.has(c.id)} className="d-primary">
                인증
              </button>
            </div>
          </form>
        ))}
        {!filtered &&
          !localReview &&
          (queue.loginChanged ? (
            <div className="d-row">
              <p role="status">로그인 상태가 변경됐어요. 이전 계정의 일정과 문서를 숨겼어요.</p>
              <button onClick={() => location.reload()}>
                <RefreshCw /> 페이지 새로고침
              </button>
            </div>
          ) : (
            <Google setReauth={queue.setReauth} invalidateLogin={queue.invalidateLogin} />
          ))}
      </div>
    </div>
  )
}
const periods = { today: '오늘', tomorrow: '내일', week: '이번 주', nextWeek: '다음 주' }
type Period = keyof typeof periods
type Agenda = { timeZone: string; from: string; until: string; items: Appointment[] }

// Date-only values are civil days. Only instants belong on the server's clock.
const civil = new Intl.DateTimeFormat('ko-KR', { timeZone: 'UTC', dateStyle: 'long' })
function days(start: string, until: string) {
  const first = civil.format(Date.parse(start))
  const last = civil.format(Date.parse(until) - 1)
  return first === last ? first : first + ' – ' + last
}

function CalendarEvents({ timeZone, from, until, items }: Agenda) {
  const day = new Intl.DateTimeFormat('ko-KR', { timeZone, dateStyle: 'long' })
  const clock = new Intl.DateTimeFormat('ko-KR', { timeZone, timeStyle: 'short' })
  function when({ start, end }: Appointment) {
    if (start.length === 10) return days(start, end) + ' 종일'
    const a = Date.parse(start)
    const b = Date.parse(end)
    const last = day.format(a) === day.format(b) ? '' : day.format(b) + ' '
    return day.format(a) + ' ' + clock.format(a) + ' – ' + last + clock.format(b)
  }
  return (
    <>
      <small tabIndex={-1} data-aibo-google="">
        {days(from, until)} · {timeZone}
      </small>
      {!items.length && <p>예정된 일정이 없어요.</p>}
      {items.map((event) => (
        <div className="d-card" key={event.id}>
          {webUrl(event.url) ? <WebLink href={webUrl(event.url)}>{event.title}</WebLink> : event.title}
          <small>{when(event)}</small>
        </div>
      ))}
    </>
  )
}

// Clear the previous response before paint, including A → B → A and same-path
// retries. A late response must never repopulate a different account or period.
function useGoogleRead<T>(path: string, revision: number) {
  const { client, deviceId, network } = useHost()
  const [result, set] = useState<{ data?: T; error?: unknown }>({})
  useLayoutEffect(() => {
    set({})
    if (network !== 'online') return
    const controller = new AbortController()
    const { signal } = controller
    client.request<T>(path, { signal, headers: { 'X-Aibo-Device': deviceId } }).then(
      (data) => {
        if (!signal.aborted) set({ data })
      },
      (error) => {
        if (!signal.aborted) set({ error })
      }
    )
    return () => controller.abort()
  }, [client, deviceId, network, path, revision])
  return result
}

function Google({
  setReauth,
  invalidateLogin
}: {
  setReauth: (expired: boolean) => void
  invalidateLogin: () => void
}) {
  const { projectId: p, writable, insert, run, focus, client, network } = useHost()
  const [period, change] = useState<Period>('today')
  const [revision, bump] = useState(0)
  const [denied, setDenied] = useState(false)
  const reload = useCallback(() => {
    setDenied(false)
    bump((n) => n + 1)
  }, [])
  useEffect(() => {
    setDenied(false)
    const unsubscribe = client.subscribe((event) => {
      if (event.type === 'google:reauth') setDenied(true)
    })
    window.addEventListener('focus', reload)
    window.addEventListener('pageshow', reload)
    return () => {
      unsubscribe()
      window.removeEventListener('focus', reload)
      window.removeEventListener('pageshow', reload)
    }
  }, [client, network, reload])
  const events = useGoogleRead<Agenda>('/api/google/agenda?period=' + period, revision)
  const files = useGoogleRead<Drive[]>('/api/google/drive', revision)
  // The app's login can change while a provider consent banner is visible.
  // Invalidate both reads and the shell banner until the bound device reloads.
  const changed = [events.error, files.error].some((e) => e instanceof RequestError && e.status === 401)
  useLayoutEffect(() => {
    if (changed) invalidateLogin()
  }, [changed, invalidateLogin])
  const connect =
    denied ||
    [events.error, files.error].some(
      (e) => e instanceof RequestError && e.status === 409 && e.code === 'google_reauth'
    )
  const unconfigured = [events.error, files.error].every(
    (e) => e instanceof RequestError && e.code === 'google_not_configured'
  )
  useEffect(() => {
    if (!connect && events.data && files.data) setReauth(false)
  }, [connect, events.data, files.data, setReauth])
  if (network !== 'online') return <p role="status">연결되면 Google 일정을 다시 불러와요.</p>
  if (changed) return null
  if (connect || unconfigured) {
    return (
      <section>
        <h3 className="d-row">
          <CalendarDays />
          Google 캘린더 및 Drive
        </h3>
        <div className="d-row">
          <p>
            {connect ? 'Google 계정을 연결해 일정과 최근 문서를 확인하세요.' : failure(events.error)}
          </p>
          {connect ? (
            <a href="/api/google/start" data-aibo-google="">
              Google 계정 연결
            </a>
          ) : (
            <button data-aibo-google="" onClick={reload}>
              <RefreshCw />
              다시 시도
            </button>
          )}
        </div>
      </section>
    )
  }
  return (
    <>
      <div className="d-row">
        <CalendarDays />
        <h3>Google 캘린더</h3>
        <div className="d-row d-end" role="group" aria-label="일정 기간">
          {(Object.keys(periods) as Period[]).map((key) => (
            <button key={key} aria-pressed={key === period} onClick={() => change(key)}>
              {periods[key]}
            </button>
          ))}
        </div>
      </div>
      {events.data ? <CalendarEvents {...events.data} /> : <Status {...events} reload={reload} />}
      <div className="d-row">
        <File />
        <h3>최근 Drive 문서</h3>
        <button className="d-end" title="Drive 새로고침" onClick={reload}>
          <RefreshCw />
        </button>
      </div>
      {!files.data ? (
        <Status {...files} reload={reload} />
      ) : !files.data.length ? (
        <p>최근 문서가 없어요.</p>
      ) : (
        files.data.map((f) => (
          <div key={f.id} className="d-card d-row">
            <WebLink href={webUrl(f.url)}>{f.name}</WebLink>
            {p && writable && webUrl(f.url) && (
              <button
                className="d-end"
                onClick={() =>
                  run(async () => {
                    const card = await insert(p, 'live_ref', { refType: 'drive', refId: f.id })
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
// The index is Core's current verified subset. Accepted question history can
// also contain superseded or evicted rules, so it cannot stand in for the index.
function savedRules(content: string, names: Map<string, string>, projectId: string | null) {
  const rules: string[] = []
  for (const line of content.split('\n')) {
    if (!line) continue
    const match = /^- \[프로젝트 ([^\]]+)\] (.+)$/.exec(line)
    if (!match) {
      if (!projectId && !line.startsWith('- [프로젝트')) rules.push(line)
      continue
    }
    const [, id, rule] = match
    const name = names.get(id)
    if (name && (!projectId || id === projectId)) rules.push(name + ' · ' + rule)
  }
  return rules
}

function pendingQuestions(questions: Question[], notes: Note[], projectId: string | null) {
  const bySource = new Map(notes.map((n) => [n.sourceTranscriptId, n]))
  return questions.flatMap((q) => {
    if (q.status !== 'pending') return []
    // A summary is prose, never a project identifier. Only link the candidate
    // records referenced by this user's question, all in the same scope.
    if (new Set(q.evidenceTranscriptIds).size !== q.evidenceTranscriptIds.length) return []
    const evidence: Note[] = []
    for (const source of q.evidenceTranscriptIds) {
      const note = bySource.get(source)
      if (
        !note ||
        note.status !== 'candidate' ||
        note.contentMd !== q.proposedRuleMd ||
        (evidence.length && note.projectId !== evidence[0].projectId)
      )
        return []
      evidence.push(note)
    }
    const id = evidence[0]?.projectId
    if (projectId && projectId !== id) return []
    return [{ q, evidence, id }]
  })
}

function MorningQuestion({
  question,
  evidence,
  project,
  reload
}: {
  question: Question
  evidence: Note[]
  project: string
  reload: () => void
}) {
  const { client, root, run, notify } = useHost()
  const [saving, setSaving] = useState(false)
  const [resolved, setResolved] = useState(false)
  const [changed, setChanged] = useState(false)
  function decide(decision: 'accept' | 'dismiss') {
    setSaving(true)
    run(async () => {
      try {
        const path = root + '/arcadia/questions/' + encodeURIComponent(question.id)
        await client.request(path, post({ decision }))
        setResolved(true)
        notify(decision === 'accept' ? '규칙으로 저장했어요.' : '질문을 넘겼어요.')
      } catch (error) {
        if (error instanceof RequestError && error.code === 'evidence_changed') {
          setChanged(true)
        } else if (error instanceof RequestError && error.code === 'question_resolved') {
          setResolved(true)
          notify('이미 처리한 질문이에요.')
        } else throw error
      } finally {
        setSaving(false)
        reload()
      }
    })
  }
  if (resolved) return null
  return (
    <article className="d-card d-stack d-request">
      <div className="d-row">
        <b>{project}</b>
        <span className="d-state">{changed ? '근거 변경' : '승인 대기'}</span>
        <small className="d-end">{question.shownDate}</small>
      </div>
      <div className="d-proposal">{question.proposedRuleMd}</div>
      <div className="d-row">
        {changed ? (
          <p role="alert">근거가 달라져 저장할 수 없어요. 최근 기록을 확인하고 이 질문을 넘겨 주세요.</p>
        ) : (
          <p>{evidence.length > 1 && '같은 요청이 반복됐어요. '}앞으로 이 규칙을 적용할까요?</p>
        )}
        <div className="d-row d-end">
          <button disabled={saving} onClick={() => decide('dismiss')}>
            넘기기
          </button>
          <button disabled={saving || changed} className="d-primary" onClick={() => decide('accept')}>
            규칙으로 저장
          </button>
        </div>
      </div>
      {evidence.length > 0 && (
        <details>
          <summary>근거 기록 {evidence.length}건 보기</summary>
          <ol className="d-records">
            {evidence.map((note) => (
              <li key={note.id}>
                <time dateTime={note.createdAt}>{date(note.createdAt)}</time>
                <div>{note.contentMd}</div>
              </li>
            ))}
          </ol>
        </details>
      )}
    </article>
  )
}

function Arcadia() {
  const { root, projects, projectId, refresh } = useHost()
  useEffect(() => {
    void refresh()
  }, [refresh])
  const path = root + '/arcadia'
  const events = ['arcadia:question', 'project:changed'] as const
  const q = useResource<Question[]>(path + '/questions', [...events])
  const n = useResource<Note[]>(path + '/notes', [...events, 'aibo:reply'])
  const index = useResource<{ contentMd: string }>(path + '/index', [...events, 'aibo:reply'])
  // Core announces new questions, but another device's vote has no event.
  // Check pending decisions on return and while visible. Rebuild the index
  // only when the set of accepted rules changes, not on every check.
  const accepted = q.data
    ?.filter((row) => row.status === 'accepted')
    .map((row) => row.id)
    .join(',')
  const previous = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (accepted === undefined) return
    if (previous.current !== undefined && previous.current !== accepted) index.reload()
    previous.current = accepted
  }, [accepted, index.reload])
  useEffect(() => {
    const check = () => {
      if (!document.hidden) q.reload()
    }
    const timer = q.data?.some((row) => row.status === 'pending') ? setTimeout(check, 15000) : undefined
    window.addEventListener('focus', check)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', check)
    }
  }, [q.data, q.reload])
  const [filtered, set] = useState(false)
  const scope = filtered ? projectId : null
  const names = new Map(projects.map((p) => [p.id, p.name]))
  const notes = n.data?.filter(
    (v) => (v.projectId === null || names.has(v.projectId)) && (!scope || v.projectId === scope)
  )
  const questions = q.data && notes && pendingQuestions(q.data, notes, scope)
  const rules = index.data && savedRules(index.data.contentMd, names, scope)
  function reload() {
    void refresh()
    q.reload()
    n.reload()
    index.reload()
  }
  const error = q.error || n.error || index.error
  return (
    <div className="d-scroll">
      <div className="d-page d-overview">
        <StageHeader title="아르카디아" filtered={filtered} set={set} reload={reload} />
        {error ? (
          <Status error={error} reload={reload} />
        ) : (
          <>
            <section aria-label="아침 질문">
              <h3>아침 질문</h3>
              {!questions ? (
                <Status reload={reload} />
              ) : !questions.length ? (
                <p>새 질문이 없어요.</p>
              ) : (
                questions.map(({ q: question, evidence, id }) => (
                  <MorningQuestion
                    key={question.id}
                    question={question}
                    project={id ? names.get(id)! : '워크스페이스'}
                    evidence={evidence}
                    reload={reload}
                  />
                ))
              )}
            </section>
            <section aria-label="확인한 규칙">
              <h3>확인한 규칙</h3>
              {!rules ? (
                <Status {...index} />
              ) : !rules.length ? (
                <p>저장된 규칙이 없어요.</p>
              ) : (
                <ul className="d-records">
                  {rules.map((rule, i) => (
                    <li key={i} className="d-row">
                      <span className="d-state">
                        <Check />
                        승인 완료
                      </span>
                      <span>{rule}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {!scope && <Wiki path={path + '/wiki'} />}
            <section aria-label="기록">
              <h3>기록</h3>
              {!notes ? (
                <Status {...n} />
              ) : !notes.length ? (
                <p>아직 기록이 없어요.</p>
              ) : (
                <ol className="d-records">
                  {notes.map((v) => (
                    <li key={v.id}>
                      <div className="d-row">
                        <b>{v.projectId ? names.get(v.projectId) : '워크스페이스'}</b>
                        <small>{v.status === 'candidate' ? '규칙 후보' : '기록됨'}</small>
                        <time className="d-end" dateTime={v.createdAt}>
                          {date(v.createdAt)}
                        </time>
                      </div>
                      <div>{v.contentMd}</div>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  )
}

function Wiki({ path }: { path: string }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="d-wiki" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <BookOpen /> 위키 문서방 · 읽기 전용
      </summary>
      {open && <WikiReader path={path} />}
    </details>
  )
}

function WikiReader({ path }: { path: string }) {
  const { client } = useHost()
  const [room, setRoom] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [content, setContent] = useState<string>()
  const validRoom = Id.safeParse(room).success
  const validName = Id.safeParse(name).success
  async function request(action: 'enable' | 'disable' | 'read') {
    if (busy || !validRoom || (action === 'read' && !validName)) return
    setBusy(true)
    setMessage('')
    setContent(undefined)
    const base = path + '/' + encodeURIComponent(room)
    try {
      if (action === 'read') {
        const doc = await client.request<{ contentMd: string }>(base + '/' + encodeURIComponent(name))
        setContent(doc.contentMd)
      } else {
        const enabled = action === 'enable'
        await client.request(base, updated('PUT', { enabled }))
        setMessage(enabled ? '이 문서방의 읽기를 허용했어요.' : '이 문서방의 읽기 허용을 해제했어요.')
      }
    } catch (error) {
      setMessage(
        error instanceof RequestError && error.code === 'wiki_unavailable'
          ? '연결된 문서방과 읽기 허용 여부, 문서 이름을 확인하세요.'
          : failure(error)
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="d-stack">
      <p>기본값은 꺼짐이에요. 서버에 연결된 문서방만 읽을 수 있어요.</p>
      <div className="d-row">
        <input
          aria-label="문서방 ID"
          placeholder="문서방 ID"
          value={room}
          disabled={busy}
          onChange={(e) => {
            setRoom(e.target.value)
            setMessage('')
            setContent(undefined)
          }}
        />
        <button disabled={busy || !validRoom} onClick={() => request('enable')}>
          읽기 허용
        </button>
        <button disabled={busy || !validRoom} onClick={() => request('disable')}>
          허용 해제
        </button>
      </div>
      <form
        className="d-row"
        onSubmit={(e) => {
          e.preventDefault()
          void request('read')
        }}
      >
        <input
          aria-label="문서 이름"
          placeholder="문서 이름 (.md 제외)"
          value={name}
          disabled={busy}
          onChange={(e) => {
            setName(e.target.value)
            setMessage('')
            setContent(undefined)
          }}
        />
        <button disabled={busy || !validRoom || !validName}>문서 열기</button>
      </form>
      {((room && !validRoom) || (name && !validName)) && (
        <small>
          영문이나 숫자로 시작하고 영문, 숫자, 밑줄, 마침표, 콜론, 하이픈만 사용하세요. 최대 128자예요.
        </small>
      )}
      {(message || busy) && <p role="status">{busy ? '처리 중…' : message}</p>}
      {content !== undefined && <pre className="d-card">{content || '빈 문서예요.'}</pre>}
    </div>
  )
}

function Apps() {
  const { root, projectId, suggest } = useHost()
  const [filtered, set] = useState(false)
  const query = filtered && projectId ? '?projectId=' + encodeURIComponent(projectId) : ''
  const [revision, bump] = useState(0)
  const apps = useResource<App[]>(root + '/apps' + query, ['app:changed', 'project:changed'])
  return (
    <div className="d-scroll">
      <div className="d-page d-overview">
        <StageHeader
          title="전역 앱"
          filtered={filtered}
          set={set}
          reload={() => {
            apps.reload()
            bump((n) => n + 1)
          }}
        />
        {!apps.data ? (
          <Status {...apps} />
        ) : !apps.data.length ? (
          <Empty
            sign={<Blocks />}
            title={filtered ? '이 프로젝트에는 없어요' : '필요한 도구를 말해 주세요'}
          >
            {!filtered && (
              <>
                <p>때마다 알아서 도는 작은 앱으로 만들어 여기에 둘게요.</p>
                <div>
                  {['마감이 다가온 이슈를 챙겨 줘', '프로젝트가 얼마나 진행됐는지 보여 줘'].map(
                    (words) => (
                      <button key={words} onClick={() => suggest(words)}>
                        {words}
                      </button>
                    )
                  )}
                </div>
              </>
            )}
          </Empty>
        ) : (
          apps.data.map((a) => <AppPanel key={a.id + ':' + revision} app={a} refresh={apps.reload} />)
        )}
      </div>
    </div>
  )
}

function appStatus(status?: string | null) {
  switch (status) {
    case 'no_data':
      return '정산 자료 없음'
    case 'ok':
      return '정상'
    case 'over_limit':
      return '일일 한도 도달'
    case 'error':
    case 'failed':
      return '실행 실패'
    default:
      return '결과 미확인'
  }
}

type AppResult = { status?: string; totalUsd?: number | null; daily_limit_usd?: number }

function AppPanel({ app, refresh }: { app: App; refresh: () => void }) {
  const { root, writable, run, client } = useHost()
  const path = root + '/apps/' + encodeURIComponent(app.id)
  const kv = useResource<Record<string, unknown>>(path + '/kv', ['app:changed'])
  type Result = AppResult & { done?: number; total?: number }
  const [result, show] = useState<Result>()
  const [error, report] = useState('')
  const [busy, setBusy] = useState(false)
  const metric = app.manifest.mobileSheet.widgets.find((w) => w.type === 'progress')?.key
  const empty =
    metric === 'progress_ratio'
      ? '집계할 이슈가 없어요.'
      : metric === 'deadline_ratio'
        ? '마감일이 있는 미해결 이슈가 없어요.'
        : undefined
  const enabled = writable && app.enabled && !busy
  const schedule = app.manifest.schedule.replace(/^\*\/(\d+) \* \* \* \*$/, '$1분마다')
  function execute(tool: string) {
    setBusy(true)
    show(undefined)
    report('')
    run(async () => {
      try {
        show(await client.request<Result>(path + '/tools/' + encodeURIComponent(tool), post()))
      } catch (e) {
        report(failure(e))
      } finally {
        // A response can be lost after Core commits. Refresh even on failure.
        kv.reload()
        refresh()
        setBusy(false)
      }
    })
  }
  return (
    <section className="d-card d-stack">
      <div className="d-row">
        <h3>{app.name}</h3>
        <small>v{app.manifest.version}</small>
        <span className="d-end d-state">{app.enabled ? '사용 중' : '사용 중지'}</span>
      </div>
      <div className="d-row d-schedule">
        <span>실행 주기 · {schedule}</span>
        {app.lastRunAt ? (
          <>
            <span>최근 실행 · {date(app.lastRunAt)}</span>
            {!(empty && app.lastStatus === 'no_data') && (
              <b className={app.lastStatus === 'over_limit' ? 'd-warning' : undefined}>
                {appStatus(app.lastStatus)}
              </b>
            )}
          </>
        ) : (
          <span>{app.enabled ? '첫 예약 실행 대기 중' : '실행 기록 없음'}</span>
        )}
      </div>
      {!kv.data ? (
        <Status {...kv} />
      ) : (
        app.manifest.mobileSheet.widgets.map((w, i) => {
          if (w.type === 'action')
            return (
              <button key={i} disabled={!enabled} className="d-primary" onClick={() => execute(w.tool)}>
                <Play />
                {busy ? '실행 중…' : w.label}
              </button>
            )
          const v = kv.data![w.key]
          if (typeof v !== 'number' || !Number.isFinite(v))
            return (
              <p key={i}>
                {w.label} ·{' '}
                {w.key === 'spend_ratio'
                  ? '오늘 정산 자료를 기다리고 있어요.'
                  : empty && !app.lastRunAt
                    ? '아직 확인하지 않았어요.'
                    : empty || '값을 확인할 수 없어요.'}
              </p>
            )
          if (w.type === 'progress')
            return (
              <label key={i}>
                {w.label} {Math.round(v * 100)}%
                <progress value={Math.min(v, 1)} max={1} />
              </label>
            )
          return (
            <Slider
              key={w.key + v}
              label={w.label || (w.key === 'daily_limit_usd' ? '일일 한도 (USD)' : w.key)}
              value={v}
              {...{ min: w.min, max: w.max, step: w.step }}
              enabled={enabled}
              save={(value) =>
                run(async () => {
                  await client.request(path + '/kv', updated('PATCH', { [w.key]: value }))
                  kv.reload()
                }, '설정을 저장했어요.')
              }
            />
          )
        })
      )}
      {error && <p role="alert">실행 결과를 확인하지 못했어요. {error}</p>}
      {result && !(empty && result.status === 'no_data') && (
        <pre role="status">
          직접 실행 결과 · {result.status ? appStatus(result.status) : '실행 완료'}
          {typeof result.done === 'number' &&
            typeof result.total === 'number' &&
            result.total > 0 &&
            ` · ${result.total}건 중 ${result.done}건 ${metric === 'deadline_ratio' ? '기한 내' : '완료'}`}
          {typeof result.totalUsd === 'number' && ` · 사용액 ${result.totalUsd}달러`}
          {typeof result.daily_limit_usd === 'number' && ` · 한도 ${result.daily_limit_usd}달러`}
        </pre>
      )}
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
