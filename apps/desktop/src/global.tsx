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
import { locale, tr } from '@aibo/words'
import { rich } from '@aibo/words/react'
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
  s.length === 10 ? s : new Date(s).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' })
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
                ? tr('Please review {note}.', { note: label ?? tr('this issue') })
                : tr('Please review this thread.'),
              [],
              { id: crypto.randomUUID(), delegation: source }
            )
          } else h.notify(tr('Choose a project first.'))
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
      if (!h.writable)
        return <p className="d-empty">{tr('Only members of the workspace can see this.')}</p>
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
          {rich('Show only {note}{name}', { note: filtered && <Check />, name: project.name })}
        </button>
      )}
      <button title={tr('Refresh')} onClick={reload}>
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
        notify(tr("The session of this request can't be opened any more."))
        return
      }
      focus(current.projectId, current.anchorId, current.areaId)
    } catch (e) {
      if (!signal.aborted && link.isConnected) notify(failure(e))
    }
  }
  function target(row: Approval | Challenge) {
    const { projectId } = row
    if (!projectId) return tr('Workspace')
    const name = names.get(projectId)
    if ('action' in row && row.action !== injection)
      return (
        <button type="button" onClick={() => focus(projectId)}>
          {tr('{name} · open board', { name })}
        </button>
      )
    const challenge = 'anchorId' in row ? row : queue.byApproval.get(row.id)
    if (!challenge || !Id.safeParse(challenge.areaId).success) return name
    return (
      <button type="button" onClick={(e) => void reveal(challenge, e.currentTarget)}>
        {tr('{name} · see session', { name })}
      </button>
    )
  }
  function decide(id: string, decision: string) {
    opening.current?.abort()
    run(
      () => submit(id, () => client.request(root + '/approvals/' + id, post({ decision }))),
      decision === 'approve' ? tr('Approved.') : tr('Declined.')
    )
  }
  return (
    <div className="d-scroll">
      <div className="d-page d-overview">
        <StageHeader title={tr('Inbox')} filtered={filtered} set={set} reload={reload} />
        {(!pending || !codes) && <Status error={error} reload={reload} />}
        {pending && codes && !pending.length && !codes.length && (
          <Empty
            sign={<CircleCheck />}
            title={
              filtered && queue.count ? tr('Nothing in this project') : tr('Nothing is waiting for you')
            }
          >
            <p>{tr('When something needs your OK, it shows up here.')}</p>
          </Empty>
        )}
        {pending?.map((a) => (
          <div className="d-card d-row d-request" key={a.id}>
            <ShieldCheck />
            <div>
              <b>{a.label}</b>
              <small>
                {rich('{target} · until {date}', { target: target(a), date: date(a.expiresAt) })}
              </small>
            </div>
            <button className="d-end" disabled={busy.has(a.id)} onClick={() => decide(a.id, 'reject')}>
              {tr('Decline')}
            </button>
            <button
              className="d-primary"
              disabled={busy.has(a.id) || (a.action === injection && !queue.byApproval.has(a.id))}
              onClick={() => decide(a.id, 'approve')}
            >
              {tr('Approve')}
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
                tr('Passed the code on.')
              )
            }}
          >
            <div>
              <b>{c.label}</b>
              <small>
                {rich('{target} · until {date} · it can be entered once, on this device.', {
                  target: target(c),
                  date: date(c.expiresAt)
                })}
              </small>
            </div>
            <div className="d-row">
              <input
                disabled={busy.has(c.id)}
                aria-label={tr('Sign-in code')}
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                type="password"
                required
                autoComplete="off"
                placeholder={tr('6-digit code')}
              />
              <button disabled={busy.has(c.id)} className="d-primary">
                {tr('Verify')}
              </button>
            </div>
          </form>
        ))}
        {!filtered &&
          !localReview &&
          (queue.loginChanged ? (
            <div className="d-row">
              <p role="status">
                {tr(
                  'You are logged in differently now. The events and documents of the other account are hidden.'
                )}
              </p>
              <button onClick={() => location.reload()}>
                <RefreshCw /> {tr('Reload the page')}
              </button>
            </div>
          ) : (
            <Google setReauth={queue.setReauth} invalidateLogin={queue.invalidateLogin} />
          ))}
      </div>
    </div>
  )
}
const periods = {
  today: tr('Today'),
  tomorrow: tr('Tomorrow'),
  week: tr('This week'),
  nextWeek: tr('Next week')
}
type Period = keyof typeof periods
type Agenda = { timeZone: string; from: string; until: string; items: Appointment[] }

// Date-only values are civil days. Only instants belong on the server's clock.
const civil = new Intl.DateTimeFormat(locale(), { timeZone: 'UTC', dateStyle: 'long' })
function days(start: string, until: string) {
  const first = civil.format(Date.parse(start))
  const last = civil.format(Date.parse(until) - 1)
  return first === last ? first : first + ' – ' + last
}

function CalendarEvents({ timeZone, from, until, items }: Agenda) {
  const day = new Intl.DateTimeFormat(locale(), { timeZone, dateStyle: 'long' })
  const clock = new Intl.DateTimeFormat(locale(), { timeZone, timeStyle: 'short' })
  function when({ start, end }: Appointment) {
    if (start.length === 10) return tr('{days}, all day', { days: days(start, end) })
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
      {!items.length && <p>{tr('Nothing planned.')}</p>}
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
  if (network !== 'online')
    return <p role="status">{tr('Your Google events load again once connected.')}</p>
  if (changed) return null
  if (connect || unconfigured) {
    return (
      <section>
        <h3 className="d-row">
          <CalendarDays />
          {tr('Google Calendar and Drive')}
        </h3>
        <div className="d-row">
          <p>
            {connect
              ? tr('Connect your Google account to see your events and recent documents.')
              : failure(events.error)}
          </p>
          {connect ? (
            <a href="/api/google/start" data-aibo-google="">
              {tr('Connect a Google account')}
            </a>
          ) : (
            <button data-aibo-google="" onClick={reload}>
              <RefreshCw />
              {tr('Try again')}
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
        <h3>{tr('Google Calendar')}</h3>
        <div className="d-row d-end" role="group" aria-label={tr('Period')}>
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
        <h3>{tr('Recent Drive documents')}</h3>
        <button className="d-end" title={tr('Refresh Drive')} onClick={reload}>
          <RefreshCw />
        </button>
      </div>
      {!files.data ? (
        <Status {...files} reload={reload} />
      ) : !files.data.length ? (
        <p>{tr('No recent documents.')}</p>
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
                {tr('Refer to it on the board')}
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
    // Rules of a project start with it. Earlier versions wrote the word in Korean.
    const match = /^- \[(?:project|프로젝트) ([^\]]+)\] (.+)$/.exec(line)
    if (!match) {
      if (!projectId && !/^- \[(?:project|프로젝트)/.test(line)) rules.push(line)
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
        notify(decision === 'accept' ? tr('Saved as a rule.') : tr('Skipped the question.'))
      } catch (error) {
        if (error instanceof RequestError && error.code === 'evidence_changed') {
          setChanged(true)
        } else if (error instanceof RequestError && error.code === 'question_resolved') {
          setResolved(true)
          notify(tr('This question was already handled.'))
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
        <span className="d-state">{changed ? tr('Source changed') : tr('Waiting for approval')}</span>
        <small className="d-end">{question.shownDate}</small>
      </div>
      <div className="d-proposal">{question.proposedRuleMd}</div>
      <div className="d-row">
        {changed ? (
          <p role="alert">
            {tr(
              "It can't be saved because its source changed. Look at the recent records and skip this question."
            )}
          </p>
        ) : (
          <p>
            {tr('{note}Use this rule from now on?', {
              note: evidence.length > 1 && tr('You asked for this several times. ')
            })}
          </p>
        )}
        <div className="d-row d-end">
          <button disabled={saving} onClick={() => decide('dismiss')}>
            {tr('Not now')}
          </button>
          <button disabled={saving || changed} className="d-primary" onClick={() => decide('accept')}>
            {tr('Save as a rule')}
          </button>
        </div>
      </div>
      {evidence.length > 0 && (
        <details>
          <summary>{tr('See {count} {count/source/sources}', { count: evidence.length })}</summary>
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
        <StageHeader title={tr('Arcadia')} filtered={filtered} set={set} reload={reload} />
        {error ? (
          <Status error={error} reload={reload} />
        ) : (
          <>
            <section aria-label={tr('Morning question')}>
              <h3>{tr('Morning question')}</h3>
              {!questions ? (
                <Status reload={reload} />
              ) : !questions.length ? (
                <p>{tr('No new questions.')}</p>
              ) : (
                questions.map(({ q: question, evidence, id }) => (
                  <MorningQuestion
                    key={question.id}
                    question={question}
                    project={id ? names.get(id)! : tr('Workspace')}
                    evidence={evidence}
                    reload={reload}
                  />
                ))
              )}
            </section>
            <section aria-label={tr('Rules you confirmed')}>
              <h3>{tr('Rules you confirmed')}</h3>
              {!rules ? (
                <Status {...index} />
              ) : !rules.length ? (
                <p>{tr('No rules saved.')}</p>
              ) : (
                <ul className="d-records">
                  {rules.map((rule, i) => (
                    <li key={i} className="d-row">
                      <span className="d-state">
                        <Check />
                        {tr('Confirmed')}
                      </span>
                      <span>{rule}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {!scope && <Wiki path={path + '/wiki'} />}
            <section aria-label={tr('Records')}>
              <h3>{tr('Records')}</h3>
              {!notes ? (
                <Status {...n} />
              ) : !notes.length ? (
                <p>{tr('No records yet.')}</p>
              ) : (
                <ol className="d-records">
                  {notes.map((v) => (
                    <li key={v.id}>
                      <div className="d-row">
                        <b>{v.projectId ? names.get(v.projectId) : tr('Workspace')}</b>
                        <small>{v.status === 'candidate' ? tr('Possible rule') : tr('Recorded')}</small>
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
        <BookOpen /> {tr('Wiki rooms · read only')}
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
        setMessage(
          enabled
            ? tr('Reading this room is allowed now.')
            : tr('Reading this room is no longer allowed.')
        )
      }
    } catch (error) {
      setMessage(
        error instanceof RequestError && error.code === 'wiki_unavailable'
          ? tr('Check the room, whether it may be read, and the name of the document.')
          : failure(error)
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="d-stack">
      <p>{tr('Off unless you turn it on. Only rooms connected to the server can be read.')}</p>
      <div className="d-row">
        <input
          aria-label={tr('Room ID')}
          placeholder={tr('Room ID')}
          value={room}
          disabled={busy}
          onChange={(e) => {
            setRoom(e.target.value)
            setMessage('')
            setContent(undefined)
          }}
        />
        <button disabled={busy || !validRoom} onClick={() => request('enable')}>
          {tr('Allow reading')}
        </button>
        <button disabled={busy || !validRoom} onClick={() => request('disable')}>
          {tr('Stop allowing')}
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
          aria-label={tr('Document name')}
          placeholder={tr('Document name (without .md)')}
          value={name}
          disabled={busy}
          onChange={(e) => {
            setName(e.target.value)
            setMessage('')
            setContent(undefined)
          }}
        />
        <button disabled={busy || !validRoom || !validName}>{tr('Open document')}</button>
      </form>
      {((room && !validRoom) || (name && !validName)) && (
        <small>
          {tr(
            'Start with a letter or digit, and use only letters, digits, underscores, dots, colons and hyphens. Up to 128 characters.'
          )}
        </small>
      )}
      {(message || busy) && <p role="status">{busy ? tr('Working…') : message}</p>}
      {content !== undefined && <pre className="d-card">{content || tr('This document is empty.')}</pre>}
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
          title={tr('Apps')}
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
            title={filtered ? tr('Nothing in this project') : tr('Say what tool you need')}
          >
            {!filtered && (
              <>
                <p>{tr("It becomes a small app that runs by itself when it's time, and lives here.")}</p>
                <div>
                  {[
                    tr('Keep an eye on issues that are due soon'),
                    tr('Show me how far the project is')
                  ].map((words) => (
                    <button key={words} onClick={() => suggest(words)}>
                      {words}
                    </button>
                  ))}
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
      return tr('No usage data')
    case 'ok':
      return tr('Fine')
    case 'over_limit':
      return tr('Daily limit reached')
    case 'error':
    case 'failed':
      return tr('Run failed')
    default:
      return tr('Unknown result')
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
      ? tr('There are no issues to count.')
      : metric === 'deadline_ratio'
        ? tr('No open issues have a due date.')
        : undefined
  const enabled = writable && app.enabled && !busy
  const minutes = /^\*\/(\d+) \* \* \* \*$/.exec(app.manifest.schedule)?.[1]
  const schedule = minutes
    ? tr('Every {minutes} {minutes/minute/minutes}', { minutes })
    : app.manifest.schedule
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
        <span className="d-end d-state">{app.enabled ? tr('On') : tr('Turned off')}</span>
      </div>
      <div className="d-row d-schedule">
        <span>{tr('Runs · {schedule}', { schedule })}</span>
        {app.lastRunAt ? (
          <>
            <span>{tr('Last run · {date}', { date: date(app.lastRunAt) })}</span>
            {!(empty && app.lastStatus === 'no_data') && (
              <b className={app.lastStatus === 'over_limit' ? 'd-warning' : undefined}>
                {appStatus(app.lastStatus)}
              </b>
            )}
          </>
        ) : (
          <span>{app.enabled ? tr('Waiting for its first run') : tr('Never ran')}</span>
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
                {busy ? tr('Running…') : tr(w.label ?? '')}
              </button>
            )
          const v = kv.data![w.key]
          if (typeof v !== 'number' || !Number.isFinite(v))
            return (
              <p key={i}>
                {tr(w.label ?? '')} ·{' '}
                {w.key === 'spend_ratio'
                  ? tr("Waiting for today's usage data.")
                  : empty && !app.lastRunAt
                    ? tr('Not checked yet.')
                    : empty || tr("Can't read the value.")}
              </p>
            )
          if (w.type === 'progress')
            return (
              <label key={i}>
                {tr(w.label ?? '')} {Math.round(v * 100)}%
                <progress value={Math.min(v, 1)} max={1} />
              </label>
            )
          return (
            <Slider
              key={w.key + v}
              label={
                (w.label && tr(w.label)) ||
                (w.key === 'daily_limit_usd' ? tr('Daily limit (USD)') : w.key)
              }
              value={v}
              {...{ min: w.min, max: w.max, step: w.step }}
              enabled={enabled}
              save={(value) =>
                run(async () => {
                  await client.request(path + '/kv', updated('PATCH', { [w.key]: value }))
                  kv.reload()
                }, tr('Settings saved.'))
              }
            />
          )
        })
      )}
      {error && <p role="alert">{tr("Couldn't get the result. {error}", { error })}</p>}
      {result && !(empty && result.status === 'no_data') && (
        <pre role="status">
          {tr('Your run · {note}{note2}{note3}{note4}', {
            note: result.status ? appStatus(result.status) : tr('Run finished'),
            note2:
              typeof result.done === 'number' &&
              typeof result.total === 'number' &&
              result.total > 0 &&
              ' ' +
                tr('· {done} of {total} {note}', {
                  total: result.total,
                  done: result.done,
                  note: metric === 'deadline_ratio' ? tr('on time') : tr('Done')
                }),
            note3:
              typeof result.totalUsd === 'number' &&
              ' ' + tr('· ${totalUsd} used', { totalUsd: result.totalUsd }),
            note4:
              typeof result.daily_limit_usd === 'number' &&
              ' ' + tr('· limit ${dailylimitusd}', { dailylimitusd: result.daily_limit_usd })
          })}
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
        {tr('Save')}
      </button>
    </div>
  )
}
