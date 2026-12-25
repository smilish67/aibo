import { MemoryRoom } from './memory'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  CalendarDays,
  Check,
  CircleCheck,
  Eye,
  File,
  MessageCircleQuestion,
  Pin,
  Play,
  RefreshCw,
  ShieldCheck
} from 'lucide-react'
import { VoiceSetup } from './machine'
import { usePC } from './pc'
import { Along, askTitle, CharacterStudio, RequestError, post } from '@aibo/client'
import { ChannelsView, IssuesView, stepOf, WebLink } from '@aibo/work-ui'
import { Id, type AppManifest, type Issue, type IssueState, type WorkViewProps } from '@aibo/protocol'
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
import { NothingScheduled, Scheduled, useScheduled } from './scheduled'
import { AtWork } from './sessions'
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
/** Something Aibo wants to know before it goes on, wherever it came up. */
type Question = Parameters<typeof askTitle>[0] & {
  id: string
  projectId?: string
  areaId?: string
  prompt: string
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
const date = (s: string) =>
  s.length === 10 ? s : new Date(s).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' })
/** Everything that waits for the person, read in one place so that the count and the list agree. */
export function useWaiting() {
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
  const asked = useResource<Question[]>(writable ? root + '/assistant/asks' : undefined, ['aibo:reply'])
  useEffect(() => {
    window.addEventListener('aibo:asks', asked.reload)
    return () => window.removeEventListener('aibo:asks', asked.reload)
  }, [asked.reload])
  const going = useResource<Issue[]>(writable ? root + '/issues?stateGroup=started' : undefined, [
    'issue:changed'
  ])
  const catalog = useResource<{ libraries: { states: IssueState[] }[] }>(
    writable ? root + '/issue-catalog' : undefined,
    ['project:changed']
  )
  const reload = useCallback(() => {
    approvals.reload()
    challenges.reload()
    asked.reload()
    going.reload()
  }, [approvals.reload, challenges.reload, asked.reload, going.reload])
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
  const questions = asked.data?.filter((q) => !q.projectId || active.has(q.projectId)) ?? []
  // What Aibo has done stays here until somebody has looked at it.
  const states = catalog.data?.libraries.flatMap((library) => library.states) ?? []
  const looks = states.filter((state) => stepOf(state) === 'check').map(({ id }) => id)
  const review = going.data?.filter((i) => looks.includes(i.stateId) && active.has(i.projectId)) ?? []
  const done = (project: string) =>
    states.find((state) => state.projectId === project && state.stateGroup === 'completed')?.id
  const count = (pending?.length ?? 0) + (codes?.length ?? 0) + questions.length + review.length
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
    questions,
    review,
    done,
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
type Queue = ReturnType<typeof useWaiting>
export function Global({ route, waiting }: { route: Route; waiting: Queue }) {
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
  const { key } = route
  const { setSubjectProject, setActiveChannel } = h
  const onSubjectProjectChange = useCallback(
    (id?: string) => setSubjectProject(key, id),
    [setSubjectProject, key]
  )
  const onChannelChange = useCallback(
    (id?: string) => setActiveChannel(key, id),
    [setActiveChannel, key]
  )
  const work: WorkViewProps & {
    onReview?: (
      source: { kind: 'issue' | 'thread'; id: string },
      projectId?: string,
      label?: string
    ) => void
    onFocusChange: typeof onFocusChange
    onSubjectProjectChange: typeof onSubjectProjectChange
    atWork: (issueId: string, brief?: boolean) => ReactNode
    beside: (issueId: string, projectId: string) => ReactNode
  } = {
    client: h.client,
    workspaceId: h.workspace.id,
    userId: h.user.id,
    currentProjectId: h.projectId || undefined,
    focusId: route.id,
    onFocusChange,
    onSubjectProjectChange,
    atWork: (issueId, brief) => <AtWork issue={issueId} brief={brief} />,
    beside: (id, project) => <Along id={id} project={project} />,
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
              source.kind !== 'issue'
                ? tr('Take on what this thread asks for.')
                : label
                  ? tr('Please take on issue {issueKey}', { issueKey: label })
                  : tr('Take this issue and get it done'),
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
          onChannelChange={onChannelChange}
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
          openPage={
            localReview && window.aiboPC?.openPage
              ? (page) => void window.aiboPC!.openPage!(page)
              : undefined
          }
          client={h.client}
          workspaceId={h.workspace.id}
          canEdit={h.workspace.role === 'owner'}
        />
      )
    case 'apps':
    case 'arcadia':
      if (!h.writable)
        return <p className="d-empty">{tr('Only members of the workspace can see this.')}</p>
      return route.section === 'arcadia' ? (
        <MemoryRoom />
      ) : (
        <Today queue={waiting} google={route.id === 'google'} />
      )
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
/** The one place for what needs the person and for what goes on by itself: what waits for an answer or
 * a look, what is set for a time with how it went, and the small apps. */
function Today({ queue, google }: { queue: Queue; google: boolean }) {
  const { projects, client, root, run, projectId: p, focus, notify, go } = useHost()
  const { approvals, challenges, reload, busy, submit } = queue
  const [filtered, set] = useState(false)
  const [revision, bump] = useState(0)
  const only = filtered && p ? '?projectId=' + encodeURIComponent(p) : ''
  const apps = useResource<App[]>(root + '/apps' + only, ['app:changed', 'project:changed'])
  const tasks = useScheduled()
  useEffect(() => {
    reload()
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [reload])
  const names = new Map(projects.map((project) => [project.id, project.name]))
  const match = (v: { projectId?: string }) => !filtered || !p || p === v.projectId
  const questions = queue.questions.filter(match)
  const pending = queue.pending?.filter(match)
  const codes = queue.codes?.filter(match)
  const review = queue.review.filter(match)
  const scheduled = tasks.data?.filter(match)
  const calm =
    !!pending && !!codes && !(pending.length + codes.length + questions.length + review.length)
  const known = calm && apps.data && scheduled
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
        <StageHeader
          title={tr('Today')}
          filtered={filtered}
          set={set}
          reload={() => {
            reload()
            apps.reload()
            tasks.reload()
            bump((n) => n + 1)
          }}
        />
        {(!pending || !codes) && <Status error={error} reload={reload} />}
        {known &&
          (filtered && !scheduled.length && !apps.data?.length ? (
            <Empty sign={<CircleCheck />} title={tr('Nothing in this project')} />
          ) : (
            <p className="d-calm">
              <CircleCheck />
              {tr('Nothing is waiting for you')}
            </p>
          ))}
        {known && !filtered && !scheduled.length && !apps.data?.length && <NothingScheduled />}
        {questions.map((q) => (
          <div className="d-card d-row d-request" key={q.id}>
            <MessageCircleQuestion />
            <div>
              <b>{askTitle(q)}</b>
              <small>{[names.get(q.projectId ?? ''), q.prompt].filter(Boolean).join(' · ')}</small>
            </div>
            {/* Aibo asks where the work is, with everything that belongs to the question. */}
            <button
              className="d-end d-primary"
              onClick={() => q.projectId && focus(q.projectId, undefined, q.areaId)}
            >
              {tr('Answer')}
            </button>
          </div>
        ))}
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
        {!!review.length && (
          <section className="sch">
            <h3>{tr('Please check')}</h3>
            <ul>
              {review.map((issue) => (
                <li key={issue.id}>
                  <div className="sch-row">
                    <button onClick={() => go('issues', issue.id)}>
                      <Eye />
                      <span>
                        <b>{issue.title}</b>
                        <small>
                          {[issue.issueKey, projects.length > 1 && names.get(issue.projectId)]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      </span>
                    </button>
                    <button
                      disabled={busy.has(issue.id)}
                      onClick={() => {
                        const move = (stateId?: string) =>
                          client.request(
                            root + '/issues/' + encodeURIComponent(issue.id),
                            updated('PATCH', { stateId })
                          )
                        run(async () => {
                          await submit(issue.id, () => move(queue.done(issue.projectId)))
                          notify(tr('Marked as done.'), () => run(() => move(issue.stateId)))
                        })
                      }}
                    >
                      <Check />
                      {tr('Done')}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!!scheduled?.length && <Scheduled list={scheduled} reload={tasks.reload} />}
        {!tasks.data && <Status {...tasks} />}
        {!apps.data ? (
          <Status {...apps} />
        ) : (
          !!apps.data.length && (
            <>
              <h3>{tr('Apps')}</h3>
              {apps.data.map((a) => (
                <AppPanel key={a.id + ':' + revision} app={a} refresh={apps.reload} />
              ))}
            </>
          )
        )}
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
            <Google asked={google} setReauth={queue.setReauth} invalidateLogin={queue.invalidateLogin} />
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
  asked,
  setReauth,
  invalidateLogin
}: {
  asked: boolean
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
  // Nothing the reader could do about it: said only to whoever came for it.
  if (changed || (unconfigured && !connect && !asked)) return null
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
