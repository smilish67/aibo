import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  CalendarPlus,
  CheckCheck,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  ClipboardList,
  Eye,
  EyeOff,
  FileText,
  MessageCircle,
  Timer,
  Trash2,
  UsersRound
} from 'lucide-react'
import type { ActivityDetail, ActivityEntry } from '../../../shared/activity'
import { describeActivity, elapsedLabel } from '../../../shared/activity'
import type { Job } from '../../../shared/domain'
import { preferences } from '../../../shared/guide'
import { blankEvent, clock, dayOf, prettyDay } from '../../../shared/schedule'
import { useAction, useClock, useDesk, ipc } from '../app'
import { Badge } from '../character/Character'

const states = {
  waiting: '대기',
  running: '작업 중',
  review: '검토 요청',
  failed: '확인 필요',
  done: '완료',
  cancelled: '중단'
}
const modes = { relay: '순서대로', parallel: '동시에', review: '단계별 검토' }

function Elapsed({ start }: { start: number }) {
  const now = useClock(1000)
  return <>{elapsedLabel(Math.max(0, now - start))}</>
}

export function CurrentWork() {
  const { state, who, go, activate, run, open } = useDesk()
  const { allChats } = preferences(who)
  const work = who.tools.includes('team')
    ? state.jobs.filter((j) => j.state === 'running' || j.state === 'review')
    : []
  const chats = who.tools.includes('chats')
    ? state.chats.filter((c) => !c.archived && c.running && (c.owner === who.id || allChats))
    : []
  const focus = who.tools.includes('focus') ? state.focus : undefined
  const total = work.length + chats.length + (focus ? 1 : 0)
  const find = (owner: string) => state.profiles.find((p) => p.id === owner)
  return (
    <aside className="av-now" aria-label="진행 중인 일">
      <div className="av-who">
        <Badge who={who} size={50} />
        <div>
          <b>{who.name}</b>
          <p>
            {work.some((j) => j.state === 'review')
              ? '확인을 기다리는 결과가 있어요.'
              : total
                ? '지금 함께하는 일이 ' + total + '건 있어요.'
                : '진행 중인 일이 없어요.'}
          </p>
        </div>
      </div>
      {total > 0 ? (
        <div className="av-current">
          {work.slice(0, 5).map((j) => (
            <button key={j.id} onClick={() => go('team', { jobId: j.id })}>
              <UsersRound size={16} />
              <span className="grow">
                <b>
                  {find(j.owner)?.name} · {states[j.state]}
                </b>
                <small>
                  {j.steps.filter((s) => s.state === 'done').length}/{j.steps.length}단계
                  {j.state === 'running' && (
                    <>
                      {' '}
                      · <Elapsed start={j.created} />
                    </>
                  )}
                </small>
              </span>
              <ChevronRight size={15} />
            </button>
          ))}
          {work.length > 5 && (
            <button onClick={() => go('team')}>협업 {work.length}건 모두 보기</button>
          )}
          {chats.slice(0, 4).map((c) => (
            <button key={c.id} onClick={() => run(() => activate(c.owner, c.id))}>
              <MessageCircle size={16} />
              <span className="grow">
                <b>{find(c.owner)?.name} · 답변 작성 중</b>
                <small>
                  <Elapsed start={c.updated} />
                </small>
              </span>
              <ChevronRight size={15} />
            </button>
          ))}
          {chats.length > 4 && <button onClick={() => go('library')}>대화 찾기</button>}
          {focus && (
            <button onClick={() => go('focus')}>
              <Timer size={16} />
              <span className="grow">
                <b>
                  {find(focus.owner)?.name} · {focus.remaining != null ? '잠시 멈춤' : '집중 중'}
                </b>
                <small>{focus.minutes}분 집중</small>
              </span>
              <ChevronRight size={15} />
            </button>
          )}
        </div>
      ) : (
        <div className="av-next">
          <p>기록을 선택하면 관련 대화와 작업을 다시 열고, 다음에 할 일을 정할 수 있어요.</p>
          <div className="row wrap">
            <button className="subtle" onClick={() => go('today')}>
              오늘 일정 보기
            </button>
            {who.tools.includes('team') && (
              <button className="link-button" onClick={() => open({ type: 'job' })}>
                협업 맡기기
                <ArrowUpRight size={14} />
              </button>
            )}
          </div>
        </div>
      )}
    </aside>
  )
}

function Steps({ job }: { job: Job }) {
  const { state, go } = useDesk()
  const zone = state.settings.timezone
  return (
    <section className="av-steps" aria-label="협업 진행 상황">
      <div className="between wrap">
        <h3>협업 진행 상황</h3>
        <button className="link-button" onClick={() => go('team', { jobId: job.id })}>
          작업실 열기
          <ArrowUpRight size={14} />
        </button>
      </div>
      <p className="hint">
        {modes[job.mode]} · {states[job.state]} ·{' '}
        {job.state === 'running' ? (
          <Elapsed start={job.created} />
        ) : (
          elapsedLabel(Math.max(0, job.updated - job.created))
        )}{' '}
        경과
      </p>
      <ol>
        {job.steps.map((s) => {
          const profile = state.profiles.find((p) => p.id === s.characterId)
          return (
            <li key={s.id}>
              {profile && <Badge who={profile} size={30} />}
              <span className="grow">
                <b>{s.name}</b>
                <small>
                  {s.started ? clock(s.started, zone) : s.role}
                  {s.started && s.ended ? (
                    ' · ' + elapsedLabel(Math.max(0, s.ended - s.started))
                  ) : s.started && s.state === 'running' ? (
                    <>
                      {' '}
                      · <Elapsed start={s.started} />
                    </>
                  ) : null}
                </small>
              </span>
              <span className={'av-phase ' + s.state}>{states[s.state]}</span>
            </li>
          )
        })}
      </ol>
      {job.artifact ? (
        <p className="hint">
          <FileText size={14} /> 결과를 보관함에 저장했어요.
        </p>
      ) : job.saveError ? (
        <p className="hint">결과를 보관함에 저장하지 못했어요. 작업실에서 확인해 주세요.</p>
      ) : null}
    </section>
  )
}

interface Props {
  value: ActivityDetail
  select: (id: string) => void
  close: () => void
  changed: () => void
}

export function Details({ value, select, close, changed }: Props) {
  const { entry: e, related } = value
  const { state, who, go, activate, open, notify, run, insert } = useDesk()
  const { busy, act } = useAction()
  const zone = state.settings.timezone
  const { group, title, tool } = describeActivity(e.op)
  const person = state.profiles.find((p) => p.id === e.owner)
  const { allChats, excerpts } = preferences(who)
  const canReadChat = who.tools.includes('chats') && (e.owner === who.id || allChats)
  const canOpen = who.tools.includes(
    (
      {
        chat: 'chats',
        team: 'team',
        calendar: 'schedule',
        knowledge: 'knowledge',
        tasks: 'tasks',
        files: 'files',
        surface: 'browser',
        connectors: 'connectors',
        project: 'files',
        focus: 'focus'
      } as const
    )[group]
  )
  const job =
    (who.tools.includes('team') &&
      state.jobs.find((j) => j.id === e.jobId && j.owner === e.owner)) ||
    undefined
  const chat =
    canReadChat &&
    state.chats.find(
      (c) => !c.archived && c.id === (e.chatId ?? job?.chatId) && c.owner === e.owner
    )
  const calendar =
    who.tools.includes('schedule') &&
    state.schedule.find((item) => item.id === e.eventId && item.owner === e.owner)
  const failed = e.outcome === 'error'
  const when = prettyDay(dayOf(e.at, zone), true) + ' ' + clock(e.at, zone)
  const stamp = dayOf(e.at, zone).slice(5).replace('-', '/') + ' ' + clock(e.at, zone)
  const draft = stamp + ' ' + title + (failed ? ' 오류 확인하기' : ' 결과 확인하기')
  const link = !!(e.chatId || e.jobId || e.eventId)
  const task =
    who.tools.includes('tasks') && e.taskId && e.op !== 'tasks:delete' ? e.taskId : undefined
  const note =
    who.tools.includes('knowledge') && e.noteId && e.op !== 'knowledge:purge' ? e.noteId : undefined
  const restricted = !canOpen || (!canReadChat && (e.chatId || job?.chatId))
  const hide = () =>
    act(async () => {
      await ipc('activity:hide', { id: e.id, hidden: !e.hidden })
      changed()
      notify(e.hidden ? '목록에 다시 표시했어요.' : '목록과 검색에서 숨겼어요.')
    })
  const remove = () =>
    open({
      type: 'confirm',
      title: '이 기록을 지울까요?',
      body: '이 활동 기록은 복구할 수 없어요. 원본과 관련 기록은 그대로 남아요.',
      accept: '기록 삭제',
      danger: true,
      onConfirm: async () => {
        await ipc('activity:delete', { id: e.id, approved: true })
        changed()
        notify('활동 기록을 지웠어요.')
      }
    })
  const goTo = (r: ActivityEntry) => select(r.id)
  return (
    <aside aria-label="기록 상세" className="av-detail">
      <div className="between">
        <button className="link-button" onClick={close}>
          <ArrowLeft size={15} />
          목록으로
        </button>
        <div className="row">
          <button
            className="icon-button"
            aria-label={e.hidden ? '숨김 해제' : '기록 숨기기'}
            title={e.hidden ? '숨김 해제' : '기록 숨기기'}
            disabled={busy}
            onClick={hide}
          >
            {e.hidden ? <Eye size={17} /> : <EyeOff size={17} />}
          </button>
          <button
            className="icon-button"
            aria-label="기록 삭제"
            title="기록 삭제"
            disabled={busy}
            onClick={remove}
          >
            <Trash2 size={17} />
          </button>
        </div>
      </div>
      <div className="av-person">
        {person && <Badge who={person} size={42} />}
        <div className="grow">
          <span>
            {person?.name ?? '이전 캐릭터'} · {tool}
          </span>
          <h2>{title}</h2>
        </div>
      </div>
      <p className="fine">{when}</p>
      <p className={'av-state ' + (failed ? 'error' : 'ok')}>
        {failed ? <CircleAlert size={15} /> : <CircleCheck size={15} />}
        {failed
          ? '오류 발생'
          : e.op === 'chat:send' || e.op === 'team:start'
            ? '요청 접수'
            : '처리됨'}
        <span>· {elapsedLabel(e.duration)}</span>
      </p>
      {failed && <p className="hint">원래 작업을 열어 결과를 확인한 후 다시 시도해 주세요.</p>}
      {job && <Steps job={job} />}
      <section className="av-source">
        <h3>출처</h3>
        <p className="hint">아이보 · 이 기기의 {tool} 활동</p>
        {chat && person && !person.archived && (
          <button onClick={() => run(() => activate(person.id, chat.id))}>
            <MessageCircle size={16} />
            <span className="grow">대화 열기{excerpts && <small>{chat.title}</small>}</span>
            <ChevronRight size={15} />
          </button>
        )}
        {calendar && (
          <button onClick={() => go('calendar', { day: calendar.day })}>
            <CalendarPlus size={16} />
            <span className="grow">일정 열기{excerpts && <small>{calendar.title}</small>}</span>
            <ChevronRight size={15} />
          </button>
        )}
        {task && (
          <button onClick={() => go('tasks', { tab: task })}>
            <ClipboardList size={16} />할 일 열기
            <ArrowUpRight size={15} />
          </button>
        )}
        {note && (
          <button onClick={() => go('knowledge', { tab: note })}>
            <BookOpen size={16} />
            지식 열기
            <ArrowUpRight size={15} />
          </button>
        )}
        {restricted && (
          <p className="hint">이 캐릭터의 도구와 대화 범위에 따라 열 수 없는 출처가 있어요.</p>
        )}
        {link && !restricted && !job && !calendar && (!chat || !person || person.archived) && (
          <p className="hint">원본을 찾지 못했어요. 보관 또는 삭제한 항목인지 확인해 주세요.</p>
        )}
        {!link && !note && !task && group !== 'chat' && canOpen && (
          <button
            onClick={() => {
              const view = group === 'surface' ? 'browser' : group
              if (person && !person.archived && person.id !== who.id)
                run(() => activate(person.id, undefined, {}, view))
              else go(view)
            }}
          >
            {tool} 열기
            <ArrowUpRight size={15} />
          </button>
        )}
      </section>
      <section>
        <h3>이어서 할 일</h3>
        <p className="hint">
          활동 시각과 동작으로 초안을 만들어요. 내용을 확인한 뒤 저장하거나 보내세요.
        </p>
        <div className="av-follow">
          <button
            className="subtle"
            onClick={() =>
              insert({
                text:
                  '[활동 기록] ' +
                  when +
                  ' · ' +
                  title +
                  (failed ? ' · 오류 발생' : '') +
                  '\n다음에 확인할 일을 함께 정리해 주세요.'
              })
            }
          >
            <MessageCircle size={15} />
            대화 초안
          </button>
          {who.tools.includes('tasks') && (
            <button className="subtle" onClick={() => go('tasks', { task: draft })}>
              <CheckCheck size={15} />할 일로
            </button>
          )}
          {who.tools.includes('schedule') && (
            <button
              className="subtle"
              onClick={() =>
                open({ type: 'event', draft: { ...blankEvent(who.id, zone), title: draft } })
              }
            >
              <CalendarPlus size={15} />
              일정 잡기
            </button>
          )}
          {who.tools.includes('team') && (
            <button
              className="subtle"
              onClick={() => open({ type: 'job', draft: { brief: draft } })}
            >
              <UsersRound size={15} />
              협업 맡기기
            </button>
          )}
          {who.tools.includes('knowledge') && (
            <button
              className="subtle"
              onClick={() => go('knowledge', { task: stamp + ' ' + title + ' 검토 기록' })}
            >
              <BookOpen size={15} />
              노트로
            </button>
          )}
        </div>
      </section>
      {!!related.length && (
        <section className="av-related">
          <h3>관련 기록</h3>
          {related.map((r) => (
            <button key={r.id} onClick={() => goTo(r)}>
              <span className="grow">
                {describeActivity(r.op).title}
                {r.outcome === 'error' ? ' · 오류' : ''}
              </span>
              <small>
                {dayOf(r.at, zone).slice(5)} {clock(r.at, zone)}
              </small>
              <ChevronRight size={14} />
            </button>
          ))}
        </section>
      )}
    </aside>
  )
}
