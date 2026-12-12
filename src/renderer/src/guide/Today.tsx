import { useEffect, useState, type CSSProperties } from 'react'
import {
  ArrowRight,
  BookMarked,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronRight,
  History,
  ListChecks,
  MessageCircle,
  Plus,
  Settings2,
  Sunrise,
  Timer,
  UsersRound
} from 'lucide-react'
import { dayOf, clock, between, calendarColors, prettyDay } from '../../../shared/schedule'
import { substitute, briefingLabels, type Brief, type Part } from '../../../shared/guide'
import { proposedTime } from '../../../shared/timeblocks'
import type { TaskBrief } from '../../../shared/tasks'
import { useDesk, ipc, Loading, errorText } from '../app'
import { PetStage, CharacterSelect, ClockRead } from '../Desktop'
import { Badge } from '../character/Character'
import { Links } from './Links'
import './today.css'

const signs = {
  schedule: CalendarDays,
  tasks: ListChecks,
  team: UsersRound,
  activity: History,
  knowledge: BookMarked
}
export default function Today() {
  const { now, who, state, open, go, insert, run, notify, react, route } = useDesk()
  const [report, set] = useState<Brief>()
  const [problem, fail] = useState('')
  const zone = state.settings.timezone
  const plan = state.settings.workspace.plan
  const day = dayOf(now, zone)
  const minute = clock(now, zone)
  const owner = who.id
  useEffect(() => {
    let live = true
    void ipc<Brief>('guide:today', { owner })
      .then((value) => {
        if (live) {
          set(value)
          fail('')
        }
      })
      .catch((e) => {
        if (live) fail(errorText(e))
      })
    return () => {
      live = false
    }
  }, [state, minute, owner, route.seq])
  if (problem)
    return (
      <div className="empty">
        <p>{problem}</p>
        <button className="subtle" onClick={() => go('today')}>
          다시 확인
        </button>
      </div>
    )
  if (!report) return <Loading />
  const agenda = report.sections.includes('schedule') ? between(state.schedule, day, day, zone) : []
  const rest = agenda.filter((o) => !o.complete && o.end > now)
  const next = rest[0]
  const jobs = report.sections.includes('team') ? state.jobs.filter((j) => j.owner === who.id) : []
  const queue = jobs.filter(
    (j) => j.state === 'review' || j.state === 'running' || j.state === 'failed'
  )
  const review = queue.find((j) => j.state === 'review')
  const idea = report.suggestion
  const hh = Number(minute.slice(0, 2))
  const hello =
    hh < 6
      ? '늦은 시간이네요'
      : hh < 12
        ? '좋은 아침이에요'
        : hh < 18
          ? '좋은 오후예요'
          : '오늘도 수고했어요'
  const name = state.settings.nickname
  const main = review
    ? '검토할 작업이 도착했어요'
    : next
      ? next.start <= now
        ? '지금은 ' + next.event.title + ' 시간이에요'
        : next.time + '에 ' + next.event.title + ' 일정이 있어요'
      : idea
        ? '첫 작업 시간을 골라 봤어요'
        : hello
  const note = review
    ? review.brief
    : idea
      ? '“' +
        idea.title +
        '”에 ' +
        (idea.day === day ? '오늘' : prettyDay(idea.day)) +
        ' ' +
        idea.time +
        '부터 ' +
        idea.duration +
        '분을 잡을 수 있어요.'
      : rest.length
        ? '남은 일정 ' +
          rest.length +
          '개' +
          (report.total ? ', 할 일 ' + report.total + '개' : '') +
          '를 함께 살펴볼까요?'
        : report.total
          ? '열린 할 일이 ' + report.total + '개예요. 어디부터 시작할까요?'
          : '오늘 꼭 하고 싶은 일을 하나만 적어 볼까요?'
  const schedule = (task: TaskBrief) => {
    const draft = proposedTime({ task, events: state.schedule, zone, owner, now, plan })
    if (draft) open({ type: 'event', draft })
    else
      notify('마감 전 작업 가능한 시간에 빈칸이 없어요.', {
        label: '시간표 열기',
        do: () => go('calendar', { tab: 'timetable' })
      })
  }
  const finish = (item: TaskBrief) =>
    open({
      type: 'confirm',
      title: '할 일을 마쳤나요?',
      body: '“' + item.title + '”을 완료로 옮겨요. 작업 일정은 남겨 둡니다.',
      accept: '완료로 이동',
      onConfirm: async () => {
        await ipc('tasks:finishBrief', {
          id: item.id,
          title: item.title,
          expectedRev: item.rev,
          approved: true,
          requestId: crypto.randomUUID()
        })
        react('celebrate')
        notify('할 일을 마쳤어요.', { label: '확인', do: () => go('tasks', { tab: item.id }) })
      }
    })
  function part(key: Part) {
    const Icon = signs[key]
    const target = key === 'schedule' ? 'calendar' : key
    if (!report) return
    if (
      (key === 'activity' && !report.activity.length) ||
      (key === 'knowledge' && !report.notes.length) ||
      (key === 'team' && !jobs.length)
    )
      return
    return (
      <section className={'today-part for-' + key} key={key}>
        <header className="between">
          <button className="today-title" onClick={() => go(target)}>
            <Icon size={19} />
            <b>{briefingLabels[key]}</b>
            {key === 'tasks' && !!report.total && <small>{report.total}</small>}
            <ChevronRight size={16} />
          </button>
          {key === 'schedule' ? (
            <button
              className="icon-button"
              title="오늘 일정 추가"
              onClick={() => open({ type: 'event', day })}
            >
              <Plus size={17} />
            </button>
          ) : key === 'tasks' ? (
            <button
              className="icon-button"
              title="할 일 추가"
              onClick={() => go('tasks', { tab: 'new' })}
            >
              <Plus size={17} />
            </button>
          ) : key === 'team' ? (
            <button className="icon-button" title="일 맡기기" onClick={() => open({ type: 'job' })}>
              <Plus size={17} />
            </button>
          ) : null}
        </header>
        {key === 'schedule' &&
          (agenda.length ? (
            agenda.slice(0, 8).map((o) => (
              <div
                key={o.key}
                className={'daily-entry ' + (o.complete ? 'complete' : '')}
                style={{ '--color': calendarColors[o.event.color] } as CSSProperties}
              >
                <time>{o.event.allDay ? '종일' : o.time}</time>
                <button
                  className="daily-name"
                  onClick={() => open({ type: 'event', day: o.day, event: o.event })}
                >
                  {o.event.title}
                </button>
                <button
                  className="daily-finish"
                  aria-label={o.event.title + ' 일정 완료 전환'}
                  aria-pressed={o.complete}
                  onClick={() =>
                    run(() =>
                      ipc('calendar:toggle', { id: o.event.id, day: o.day, rev: o.event.rev })
                    )
                  }
                >
                  <Check size={13} />
                </button>
              </div>
            ))
          ) : (
            <button className="today-empty" onClick={() => open({ type: 'event', day })}>
              정해진 일정이 없어요. <span>시간 정하기</span>
            </button>
          ))}
        {key === 'tasks' &&
          (report.tasks.length ? (
            report.tasks.slice(0, 6).map((t) => (
              <div key={t.id} className="daily-entry">
                <button
                  className="daily-finish"
                  title="할 일 완료"
                  aria-label={t.title + ' 완료'}
                  onClick={() => finish(t)}
                >
                  <Check size={13} />
                </button>
                <button className="daily-name" onClick={() => go('tasks', { tab: t.id })}>
                  {t.title}
                </button>
                {t.due && (
                  <time className={t.due < day ? 'overdue' : ''}>
                    {t.due === day ? '오늘' : t.due.slice(5).replace('-', '.')}
                  </time>
                )}
                {who.tools.includes('schedule') && (
                  <button
                    className="icon-button"
                    title="빈 시간 추천"
                    aria-label={t.title + ' 작업 시간 추천'}
                    onClick={() => schedule(t)}
                  >
                    <CalendarPlus size={16} />
                  </button>
                )}
              </div>
            ))
          ) : (
            <button className="today-empty" onClick={() => go('tasks', { tab: 'new' })}>
              할 일이 비었어요. <span>첫 할 일 적기</span>
            </button>
          ))}
        {key === 'team' &&
          (queue.length ? queue : jobs).slice(0, 4).map((job) => (
            <div className="daily-entry" key={job.id}>
              <div className="daily-team">
                {job.members.slice(0, 3).map((id) => {
                  const p = state.profiles.find((c) => c.id === id)
                  return p ? <Badge key={id} who={p} size={25} /> : null
                })}
              </div>
              <button className="daily-name" onClick={() => go('team', { jobId: job.id })}>
                {job.brief}
              </button>
              <span className="fine">
                {
                  {
                    running: '진행 중',
                    failed: '확인 필요',
                    review: '검토 대기',
                    done: '완료',
                    cancelled: '중단'
                  }[job.state]
                }
              </span>
            </div>
          ))}
        {key === 'knowledge' && <Links items={report.notes} show={3} />}
        {key === 'activity' && <Links items={report.activity} show={3} />}
      </section>
    )
  }
  return (
    <div className="today-flow">
      <main>
        <header className="today-header">
          <CharacterSelect />
          <span className="grow" />
          {who.tools.includes('focus') && (
            <button className="row" title="집중 시간" onClick={() => open({ type: 'focus' })}>
              <Timer size={16} />
              <ClockRead />
            </button>
          )}
          <button
            className="icon-button"
            title="오늘 화면 설정"
            aria-label="오늘 화면 설정"
            onClick={() => go('settings', { tab: 'guide' })}
          >
            <Settings2 size={18} />
          </button>
        </header>
        <div className="cover-day">
          <div className="cover-copy">
            <span>
              <Sunrise size={17} />
              {prettyDay(day, true)}　{minute}
            </span>
            <h1>
              {name && !next && !idea && !review ? name + '님, ' : ''}
              {main}
            </h1>
            <p>{note}</p>
            <div className="row wrap">
              {review ? (
                <button className="primary" onClick={() => go('team', { jobId: review.id })}>
                  검토하기 <ArrowRight size={15} />
                </button>
              ) : idea ? (
                <button className="primary" onClick={() => open({ type: 'event', draft: idea })}>
                  <CalendarPlus size={16} />
                  작업 시간 확인
                </button>
              ) : who.tools.includes('tasks') ? (
                <button className="primary" onClick={() => go('tasks', { tab: 'new' })}>
                  <Plus size={17} />할 일 적기
                </button>
              ) : null}
              <button className="subtle" onClick={() => go('chat')}>
                <MessageCircle size={16} />
                대화하기
              </button>
            </div>
          </div>
          <div className="cover-stage">
            <PetStage />
          </div>
        </div>
        <div className="today-quick">
          {state.settings.workspace.shortcuts.map((i) => (
            <button
              key={i.label}
              title={i.text}
              onClick={() => insert({ text: substitute(i.text, who.name, day, minute) })}
            >
              {i.label}
              <ArrowRight size={13} />
            </button>
          ))}
          <button
            title="바로가기 설정"
            aria-label="바로가기 설정"
            onClick={() => go('settings', { tab: 'workspace' })}
          >
            <Plus size={16} />
          </button>
        </div>
        {report.warnings.map((w) => (
          <p key={w} className="hint">
            {w}
          </p>
        ))}
        <div className="today-parts">{report.sections.map(part)}</div>
        {report.sections.every((p) => !['schedule', 'tasks'].includes(p)) && (
          <button className="link-button" onClick={() => go('settings', { tab: 'guide' })}>
            오늘 화면 구성하기 <ArrowRight size={14} />
          </button>
        )}
      </main>
    </div>
  )
}
