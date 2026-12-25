import { useEffect, useMemo, useState } from 'react'
import { Bell, CircleCheck, ShieldCheck, X } from 'lucide-react'
import {
  memoryText,
  post,
  type MorningQuestion,
  type ScheduledTask,
  type ShellProps
} from '@aibo/client'
import type { Issue } from '@aibo/protocol'
import { stepOf } from '@aibo/work-ui'
import { locale, tr } from '@aibo/words'
import { failure, useHost, useRead, type Read, type Session } from './host'
import { dueNow, IssueRow, useIssueData } from './issues'
import { Sources } from './menu'
import { allowNotices, noticesPossible } from './notices'
import { ToolRow, type Tool } from './apps'
import { TaskRow } from './scheduled'
import { AskCard, Permit } from './stage'
import type { Ask, Reading } from './talk'
import { SessionRow } from './work'

type Question = Omit<Ask, 'type'> | (Omit<Reading, 'type'> & { kind: 'read-access' })
type Waiting = Question & { projectId: string; prompt: string }
type Approval = { id: string; projectId?: string; label: string; action: string }
type Code = { id: string; label: string; approvalId: string; approvalStatus: string }
/** Something Aibo made that the person has not heard of. */
type Made = { id: string; projectId: string; areaId: string }
type Agenda = { timeZone: string; items: { id: string; title: string; start: string; end: string }[] }
const none: never[] = []

/** Everything that waits for the person, read in one place so that the count and the list agree. */
export function useToday(props: ShellProps, root: string, pc: boolean, sessions: Read<Session[]>) {
  const { client, deviceId, user } = props
  const auth = ['auth:approval_required', 'auth:2fa_required', 'auth:resolved'] as const
  const asks = useRead<Waiting[]>(client, root + '/assistant/asks', ['aibo:reply'])
  const approvals = useRead<Approval[]>(client, root + '/approvals', [...auth])
  const codes = useRead<Code[]>(client, root + '/challenges', [...auth])
  // Guests have no memory, so nothing is asked about one.
  const morning = useRead<MorningQuestion>(
    client,
    props.workspace.role === 'guest' ? undefined : root + '/arcadia/vault/question',
    ['arcadia:question', 'aibo:reply']
  )
  const agenda = useRead<Agenda>(client, '/api/google/agenda?period=today', [], deviceId)
  const tools = useRead<Tool[]>(client, root + '/apps', ['app:changed'])
  const tasks = useRead<ScheduledTask[]>(
    client,
    props.workspace.role === 'guest' ? undefined : root + '/scheduled',
    ['app:changed', 'project:changed']
  )
  const issues = useIssueData(client, root)
  const made = useRead<Made[]>(
    client,
    props.workspace.role === 'guest' ? undefined : root + '/assistant/makings',
    ['app:changed']
  )
  const byApproval = new Map(codes.data?.map((c) => [c.approvalId, c]))
  const pending = (approvals.data ?? none).filter(
    (a) => !byApproval.has(a.id) || byApproval.get(a.id)!.approvalStatus === 'pending'
  )
  const ready = (codes.data ?? none).filter((c) => c.approvalStatus === 'approved')
  const blocked = (sessions.data ?? none).filter((s) => s.alive && s.state === 'blocked')
  const question = morning.data?.text ? morning.data : undefined
  const soon = issues.list?.filter((i) => dueNow(i, issues, user.id)) ?? none
  // What Aibo has done stays here until somebody has looked at it.
  const review =
    issues.list?.filter((i) => {
      const state = issues.states.get(i.stateId)
      return state && stepOf(state) === 'check'
    }) ?? none
  const next = agenda.data?.items.find((e) => e.start.length > 10 && Date.parse(e.start) > Date.now())
  const clock = (iso: string) =>
    new Date(iso).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })
  const today = {
    asks,
    approvals,
    codes,
    morning,
    agenda,
    tools: tools.data ?? none,
    tasks,
    issues,
    made,
    // What was made in the project on screen she tells there herself. The phone has no work areas.
    elsewhere: (made.data ?? none).filter(
      (one) => one.areaId === 'main' && one.projectId !== props.projectId
    ),
    pending,
    ready,
    blocked,
    question,
    review,
    soon: soon.filter((i) => !review.includes(i)),
    next: next && clock(next.start) + ' ' + next.title,
    clock,
    finished: (sessions.data ?? none).filter(
      (s) =>
        (s.state === 'done' || s.state === 'error') &&
        Date.now() - Date.parse(s.changedAt) < 20 * 3600000
    )
  }
  const count =
    (asks.data?.length ?? 0) +
    pending.length +
    ready.length +
    blocked.length +
    review.length +
    Number(!!question)
  return { today, count }
}
type TodayData = ReturnType<typeof useToday>['today']

function Code({ code, reload }: { code: Code; reload: () => void }) {
  const { client, run } = useHost()
  const [busy, set] = useState(false)
  return (
    <form
      className="card code"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault()
        const input = e.currentTarget.querySelector('input')!
        const { value } = input
        if (busy || value.length !== 6) return
        input.value = ''
        input.blur()
        set(true)
        void run(
          () => client.request('/api/auth/2fa/' + encodeURIComponent(code.id), post({ code: value })),
          tr('The code was passed on.')
        ).then(() => {
          set(false)
          reload()
        })
      }}
    >
      <b>{code.label}</b>
      <input
        aria-label={tr('Sign-in code')}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        placeholder="••••••"
        required
        disabled={busy}
        onInput={(e) => {
          if (/^\d{6}$/.test(e.currentTarget.value)) e.currentTarget.form!.requestSubmit()
        }}
      />
    </form>
  )
}

function Notices() {
  const { client, notify, pc } = useHost()
  const [hidden, hide] = useState(() => localStorage.getItem('aibo:no-notices') === '1')
  if (!pc || hidden || !noticesPossible() || Notification.permission !== 'default') return null
  const never = () => {
    localStorage.setItem('aibo:no-notices', '1')
    hide(true)
  }
  return (
    <div className="card row">
      <Bell />
      <b>{tr("Shall your phone tell you when you're away?")}</b>
      <button
        onClick={() =>
          void allowNotices(client).then(
            (on) => {
              notify(
                on
                  ? tr("You'll hear about answers and questions from now on.")
                  : tr("Turn notifications on in the iPhone's Settings.")
              )
              hide(true)
            },
            (e) => notify(failure(e))
          )
        }
      >
        {tr('Turn on')}
      </button>
      <button className="icon" aria-label={tr('Close the hint about notifications')} onClick={never}>
        <X />
      </button>
    </div>
  )
}

/** The answers stay where they are while the reasons unfold below them. */
function Question({
  question,
  decide
}: {
  question: MorningQuestion
  decide: (decision: 'accept' | 'dismiss') => void
}) {
  const [why, ask] = useState(false)
  const { text, body = '', was, seen = [] } = question
  return (
    <div className="card ask morning" role="group" aria-label={text}>
      <small>{tr('Thought about it overnight')}</small>
      <b>{text}</b>
      <p>{memoryText(body)}</p>
      {was && (
        <p className="was">
          <small>{tr('So far')}</small>
          {memoryText(was)}
        </p>
      )}
      <div className="choices">
        <button onClick={() => decide('accept')}>{tr('Yes, always')}</button>
        <button onClick={() => decide('dismiss')}>{tr('No')}</button>
      </div>
      {seen.length > 0 && (
        <>
          <button className="why" aria-expanded={why} onClick={() => ask(!why)}>
            {tr('Why?')}
          </button>
          {why && <Sources lines={seen} />}
        </>
      )}
    </div>
  )
}

export function Today({
  today: t,
  reply,
  tell
}: {
  today: TodayData
  reply: (ask: Pick<Ask, 'id'>, value: string) => Promise<unknown>
  /** The person wants to hear what was made in this project. */
  tell: (project: string) => void
}) {
  const { client, root, projects, run, notify, projectId, selectProject, go } = useHost()
  // Nothing is sent when she has told of something, so what she has told is looked up here.
  useEffect(t.made.reload, [t.made.reload])
  const [gone, answered] = useState(new Set<string>())
  const open = (id: string) => !gone.has(id)
  const settle = (id: string) => answered((all) => new Set(all).add(id))
  const reopen = (id: string) => answered((all) => new Set([...all].filter((x) => x !== id)))
  const nameOf = (id?: string) =>
    id && id !== projectId ? projects.find((p) => p.id === id)?.name : undefined
  const asks = t.asks.data?.filter((a) => open(a.id)) ?? []
  const pending = t.pending.filter((a) => open(a.id))
  const question = t.question && open('morning/' + t.question.date) ? t.question : undefined
  const events = t.agenda.data?.items ?? []
  const waits =
    asks.length || pending.length || t.ready.length || t.blocked.length || t.review.length || question
  const known = t.asks.data && t.approvals.data && t.issues.list
  async function decide(id: string, decision: 'approve' | 'reject') {
    settle(id)
    const done = await run(
      () => client.request(root + '/approvals/' + encodeURIComponent(id), post({ decision })),
      decision === 'approve' ? tr('Allowed.') : tr('Declined.')
    )
    if (!done) reopen(id)
    t.approvals.reload()
    t.codes.reload()
  }
  const soon = useMemo(() => [...t.soon].sort((a, b) => a.dueDate!.localeCompare(b.dueDate!)), [t.soon])
  return (
    <div className="page today">
      <Notices />
      {asks.map((a) => {
        const about = [nameOf(a.projectId), a.prompt].filter(Boolean).join(' · ')
        const send = (answered: Promise<unknown>) => {
          settle(a.id)
          void answered.then(
            () => t.asks.reload(),
            (e) => {
              reopen(a.id)
              notify(failure(e))
              t.asks.reload()
            }
          )
        }
        return a.kind === 'read-access' ? (
          <Permit
            key={a.id}
            about={about}
            request={{
              frame: { ...a, type: 'read-access' },
              status: 'waiting',
              decide: (decision) =>
                send(client.request(root + '/assistant/read-access/' + a.id, post({ decision })))
            }}
          />
        ) : (
          <AskCard key={a.id} ask={a} about={about} answer={(value) => send(reply(a, value))} />
        )
      })}
      {pending.map((a) => (
        <div className="card ask" key={a.id} role="group" aria-label={a.label}>
          <small>
            <ShieldCheck /> {nameOf(a.projectId) ?? tr('Needs your OK')}
          </small>
          <b>{a.label}</b>
          <div className="choices">
            <button onClick={() => void decide(a.id, 'approve')}>{tr('Allow')}</button>
            <button onClick={() => void decide(a.id, 'reject')}>{tr('Decline')}</button>
          </div>
        </div>
      ))}
      {t.ready.map((c) => (
        <Code key={c.id} code={c} reload={t.codes.reload} />
      ))}
      {!!t.blocked.length && (
        <section aria-label={tr('Sessions waiting for an answer')}>
          {t.blocked.map((s) => (
            <SessionRow key={s.id} session={s} />
          ))}
        </section>
      )}
      {question && (
        <Question
          question={question}
          decide={(decision) => {
            const { date } = question
            settle('morning/' + date)
            void run(() =>
              client.request(root + '/arcadia/vault/question', post({ date, decision }))
            ).then((done) => {
              if (!done) reopen('morning/' + date)
              t.morning.reload()
            })
          }}
        />
      )}
      {!!t.review.length && (
        <section>
          <h2>{tr('Please check')}</h2>
          {t.review.map((i) => (
            <IssueRow key={i.id} issue={i} data={t.issues} />
          ))}
        </section>
      )}
      {!!events.length && (
        <section>
          <h2>{tr('Calendar')}</h2>
          {events.map((e) => (
            <div className="line" key={e.id}>
              <time>{e.start.length === 10 ? tr('All day') : t.clock(e.start)}</time>
              <span>{e.title}</span>
            </div>
          ))}
        </section>
      )}
      {!!soon.length && (
        <section>
          <h2>{tr('Due')}</h2>
          {soon.map((i: Issue) => (
            <IssueRow key={i.id} issue={i} data={t.issues} />
          ))}
        </section>
      )}
      {!!(t.finished.length || t.elsewhere.length) && (
        <section>
          <h2>{tr('Finished work')}</h2>
          {t.elsewhere.map((one) => (
            <button
              key={one.id}
              className="item session"
              onClick={() => {
                tell(one.projectId)
                selectProject(one.projectId)
                go('aibo')
              }}
            >
              <span className="mark-of">
                <CircleCheck />
              </span>
              <span className="item-main">
                <span>{nameOf(one.projectId)}</span>
                <small>{tr('See result')}</small>
              </span>
            </button>
          ))}
          {t.finished.slice(0, 5).map((s) => (
            <SessionRow key={s.id} session={s} />
          ))}
        </section>
      )}
      {!known ? (
        <div className="waiting" role="status" aria-label={tr('Loading')} />
      ) : (
        !waits &&
        !events.length &&
        !soon.length &&
        !t.finished.length &&
        !t.elsewhere.length && (
          <div className="empty">
            <CircleCheck />
            {tr('Nothing needs you right now')}
          </div>
        )
      )}
      {!!t.tasks.data?.length && (
        <section>
          <h2>{tr('Scheduled tasks')}</h2>
          {t.tasks.data.map((task) => (
            <TaskRow key={task.id} task={task} />
          ))}
        </section>
      )}
      {!!t.tools.length && (
        <section>
          <h2>{tr('Apps')}</h2>
          {t.tools.map((tool) => (
            <ToolRow key={tool.id} tool={tool} />
          ))}
        </section>
      )}
    </div>
  )
}
