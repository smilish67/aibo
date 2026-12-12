import { useState } from 'react'
import {
  CalendarClock,
  Check,
  ChevronRight,
  Download,
  Folder,
  LoaderCircle,
  MessageCircle,
  PenLine,
  Plus,
  RotateCcw,
  Square,
  Trash2
} from 'lucide-react'
import { useAction, useDesk, ipc, errorText } from '../app'
import { workflowNames, workflowInfo } from './JobEditor'
import { Badge } from '../character/Character'
import { Formatted } from '../chat/Message'
import { dayOf, clock, prettyDay } from '../../../shared/schedule'
import type { Job, JobStep } from '../../../shared/domain'
import { jobMarkdown } from '../../../shared/job-markdown'
import './team.css'

const names = {
  waiting: '대기',
  running: '작업 중',
  done: '완료',
  review: '검토 요청',
  failed: '확인 필요',
  cancelled: '중단'
}
function JobState({ value }: { value: keyof typeof names }) {
  return (
    <span className={'job-state ' + value}>
      {value === 'running' && <LoaderCircle size={13} className="spin" />}
      {value === 'done' && <Check size={13} />}
      {names[value]}
    </span>
  )
}
function Step({ step: s, job: j, index }: { job: Job; step: JobStep; index: number }) {
  const { state } = useDesk()
  const [text, edit] = useState(s.body)
  const [notes, request] = useState('')
  const [error, fail] = useState('')
  const [consent, agree] = useState(false)
  const [writing, toggle] = useState(false)
  const { busy, act } = useAction()
  const p = state.profiles.find((p) => p.id === s.characterId)
  const zone = state.settings.timezone
  const review = s.state === 'review' && j.state === 'review'
  const model = state.providers.find((p) => p.id === s.providerId)
  const next = j.steps[index + 1]
  const shareRevision = s.providerId !== 'local'
  const shareApproval = !!next && next.providerId !== 'local'
  const decide = (action: 'approve' | 'revise') =>
    act(async () => {
      try {
        await ipc('team:' + action, {
          id: j.id,
          run: j.run,
          stepId: s.id,
          body: text,
          instruction: notes,
          consent
        })
      } catch (err) {
        fail(errorText(err))
      }
    })
  return (
    <div className={'job-step ' + s.state}>
      <div className="step-title">
        <span className="count">{index + 1}</span>
        {p && <Badge who={p} size={34} />}
        <span className="grow">
          <b>{s.name}</b> <span className="muted">{s.role}</span>
          <small>
            {s.providerId === 'local' ? '기본 도우미' : (model?.name ?? '이전 연결')}
            {s.started && ' · ' + clock(s.started, zone)}
            {s.ended && ' – ' + clock(s.ended, zone)}
          </small>
        </span>
        <JobState value={s.state} />
      </div>
      {s.instruction && <div className="revised">검토 의견 · {s.instruction}</div>}
      {!!s.body && (!review || !writing) && <Formatted text={review ? text : s.body} />}
      {s.error && <p className="error-note">{s.error}</p>}
      {review && (
        <div className="job-review">
          {writing && (
            <label className="field">
              수정할 결과
              <textarea
                rows={7}
                value={text}
                onChange={(e) => {
                  edit(e.target.value)
                  agree(false)
                }}
                maxLength={64000}
              />
            </label>
          )}
          <button className="link-button" onClick={() => toggle(!writing)}>
            <PenLine size={14} />
            {writing ? '미리 보기' : '직접 수정하기'}
          </button>
          <label className="field">
            다시 맡길 때 전달할 의견
            <textarea
              rows={2}
              placeholder="어떤 부분을 바꿀까요?"
              value={notes}
              maxLength={4000}
              onChange={(e) => {
                request(e.target.value)
                agree(false)
              }}
            />
          </label>
          <p className="fine">
            다시 맡기면 직접 수정한 본문도 함께 보내요. 결과 문서에는 마지막으로 전달한 검토 의견이
            남아요. 승인할 때 입력란에 남은 의견은 보내거나 저장하지 않아요.
          </p>
          {(shareRevision || shareApproval) && (
            <>
              <p className="fine">
                {shareRevision ? '다시 맡기면 ' + s.name + '에게, ' : ''}
                {shareApproval ? '승인하면 ' + next.name + '에게, ' : ''}해당 모델을 통해 첨부와
                원고를 전달해요. 이전 원고는 앞부분부터 최대 16,000자까지 보내요.
              </p>
              <label className="consent">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => agree(e.target.checked)}
                />
                해당 모델과 수정 내용 및 자료를 공유할게요.
              </label>
            </>
          )}
          {error && <div className="error-note">{error}</div>}
          <div className="row wrap">
            <button
              className="subtle"
              disabled={!text.trim() || !notes.trim() || busy || (shareRevision && !consent)}
              onClick={() => decide('revise')}
            >
              <RotateCcw size={15} />
              다시 맡기기
            </button>
            <button
              className="primary"
              disabled={!text.trim() || busy || (shareApproval && !consent)}
              onClick={() => decide('approve')}
            >
              <Check size={16} />
              {index + 1 === j.steps.length ? '승인하고 저장' : '승인하고 넘기기'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
function Details({ job: j, clear }: { job: Job; clear: () => void }) {
  const { state, now, open, activate, run, go } = useDesk()
  const zone = state.settings.timezone
  const canStop = j.state === 'running' || j.state === 'review'
  const hasChat = state.chats.some((c) => c.id === j.chatId)
  const owner = state.profiles.find((p) => p.id === j.owner)
  const startCopy = () =>
    run(async () => {
      if (hasChat && state.activeChat !== j.chatId)
        await activate(j.owner, j.chatId, { jobId: j.id }, 'team')
      open({ type: 'job', draft: { ...j, chatId: hasChat ? j.chatId : undefined, due: undefined } })
    })
  const publish = () =>
    run(async () => {
      await activate(j.owner, hasChat ? j.chatId : undefined)
      open({ type: 'publish', id: j.id, source: 'job', markdown: jobMarkdown(j) })
    })
  if (state.active !== j.owner)
    return (
      <div className="job-details">
        <h2>{owner?.name ?? '이전 캐릭터'}의 작업</h2>
        <p>자료와 결과를 확인하려면 담당 캐릭터로 전환하세요.</p>
        {owner && !owner.archived ? (
          <button
            className="primary"
            onClick={() =>
              run(() => activate(j.owner, hasChat ? j.chatId : undefined, { jobId: j.id }, 'team'))
            }
          >
            담당 캐릭터로 전환
          </button>
        ) : (
          <button className="subtle" onClick={() => go('studio')}>
            제작소에서 복원
          </button>
        )}
      </div>
    )
  const remaining = j.steps.filter((s) => s.state !== 'done')
  const external =
    !remaining.some((s) => s.state === 'review') &&
    (j.mode === 'review' ? remaining.slice(0, 1) : remaining).some((s) => s.providerId !== 'local')
  const retry = () =>
    open({
      type: 'confirm',
      title: '중단된 작업부터 다시 시작할까요?',
      accept: '이어가기',
      body:
        '완료한 단계의 결과는 유지해요.' +
        (external ? '\n선택한 모델과 다음 단계에 필요한 자료를 다시 공유해요.' : ''),
      onConfirm: () => ipc('team:retry', { id: j.id, run: j.run, consent: true })
    })
  return (
    <div className="job-details">
      <div className="between wrap">
        <div className="row wrap">
          <JobState value={j.state} />
          <span className="fine">
            {workflowNames[j.mode]} · {prettyDay(dayOf(j.created, zone))} {clock(j.created, zone)}
          </span>
        </div>
        <div className="row">
          {hasChat && (
            <button className="light" onClick={() => run(() => activate(j.owner, j.chatId))}>
              <MessageCircle size={16} />
              대화로
            </button>
          )}
          {canStop ? (
            <button
              className="subtle"
              onClick={() =>
                open({
                  type: 'confirm',
                  title: '작업을 중단할까요?',
                  body: '완료한 단계는 남고 대기 중인 작업은 취소돼요.',
                  accept: '작업 중단',
                  danger: true,
                  onConfirm: () => ipc('team:cancel', { id: j.id, run: j.run })
                })
              }
            >
              <Square size={13} />
              중단
            </button>
          ) : (
            <>
              <button
                className="icon-button"
                title="새 요청으로 복사"
                aria-label="새 요청으로 복사"
                onClick={startCopy}
              >
                <RotateCcw size={16} />
              </button>
              <button
                className="icon-button"
                aria-label="작업 기록 삭제"
                onClick={() =>
                  open({
                    type: 'confirm',
                    danger: true,
                    title: '작업 기록을 삭제할까요?',
                    body: '보관함에 저장된 결과물은 남아요.',
                    accept: '삭제',
                    onConfirm: async () => {
                      await ipc('team:remove', { id: j.id, run: j.run })
                      clear()
                    }
                  })
                }
              >
                <Trash2 size={16} />
              </button>
            </>
          )}
        </div>
      </div>
      <h2>{j.brief}</h2>
      {j.due && (
        <p className={'row fine ' + (j.due < now && j.state !== 'done' ? 'danger' : '')}>
          <CalendarClock size={14} />
          {prettyDay(dayOf(j.due, zone), true)} · {clock(j.due, zone)}까지
        </p>
      )}
      {!!j.files.length && (
        <div className="fine">
          참고 자료 · {j.files.map((f) => f.name + ' v' + f.revision).join(', ')}
        </div>
      )}
      {(j.state === 'failed' || j.state === 'cancelled') && (
        <div className="job-banner wrap">
          <p className="grow">
            {j.state === 'cancelled' ? '중단한 작업이에요.' : '확인이 필요한 단계가 있어요.'}{' '}
            {j.files.length ? '자료가 바뀌었다면 새 요청으로 복사해 교체하세요.' : ''}
          </p>
          {j.files.length > 0 && (
            <button className="light" onClick={startCopy}>
              새 요청으로 복사
            </button>
          )}
          <button className="subtle" onClick={retry}>
            이어서 실행
          </button>
        </div>
      )}
      {j.state === 'done' && (
        <div className="job-banner wrap">
          <div className="grow">
            <strong>{j.artifact ? '결과를 보관했어요.' : '작업실에 결과가 남아 있어요.'}</strong>
            <p className="fine">{j.artifact?.name ?? j.saveError}</p>
          </div>
          {j.artifact ? (
            <button className="subtle" onClick={() => go('files')}>
              <Folder size={15} />
              보관함
            </button>
          ) : owner?.tools.includes('files') ? (
            <button
              className="subtle"
              onClick={() => run(() => ipc('team:save', { id: j.id, run: j.run }))}
            >
              보관함에 저장
            </button>
          ) : (
            <button className="subtle" onClick={() => go('studio', { studioId: j.owner })}>
              보관함 도구 설정
            </button>
          )}
          <button className="primary" onClick={publish}>
            <Download size={15} />
            내보내기
          </button>
          <p className="fine" style={{ flexBasis: '100%' }}>
            담당 캐릭터의 대화에서 내보내요. 문서에는 요청, 참고 파일명과 버전, 각 단계의 본문과
            마지막으로 전달한 검토 의견이 들어가요. Excel은 표만 담아요. 보관함에서 따로 편집한
            내용은 포함되지 않아요.
          </p>
        </div>
      )}
      <div className="job-steps">
        {j.steps.map((s, i) => (
          <Step key={s.id + '-' + s.state + '-' + j.run} index={i} job={j} step={s} />
        ))}
      </div>
    </div>
  )
}
export default function Team() {
  const { state, route, open } = useDesk()
  const [selected, set] = useState(route.jobId)
  const [query, search] = useState('')
  const [filter, choose] = useState<'all' | 'review' | 'done'>('all')
  const jobs = state.jobs.filter(
    (j) =>
      (filter === 'all' || j.state === filter) &&
      [j.brief, ...j.steps.map((s) => s.name)].join(' ').toLowerCase().includes(query.toLowerCase())
  )
  const job = jobs.find((j) => j.id === selected) ?? jobs[0]
  return (
    <div className="team-outer">
      <div className="team-bar">
        <div>
          <h1>협업 작업실</h1>
          <p className="hint">대화를 이어 가는 동안 각자 맡은 일을 진행해요.</p>
        </div>
        <button className="primary" onClick={() => open({ type: 'job' })}>
          <Plus size={16} />새 작업
        </button>
      </div>
      {!state.jobs.length ? (
        <div className="team-fresh">
          <div className="team-cast">
            {state.profiles
              .filter((p) => !p.archived)
              .slice(0, 5)
              .map((p) => (
                <div className="column" key={p.id}>
                  <Badge who={p} size={70} />
                  <b>{p.name}</b>
                  <small>{p.role}</small>
                </div>
              ))}
          </div>
          <h2>누구와 어떤 일을 해볼까요?</h2>
          <p className="explain">
            같은 자료에 서로 다른 의견을 받거나, 초안을 함께 다듬을 수 있어요.
          </p>
          <div className="team-presets">
            {(['relay', 'parallel', 'review'] as const).map((k) => (
              <button key={k} onClick={() => open({ type: 'job', draft: { mode: k } })}>
                <b>{workflowNames[k]}</b>
                <span>{workflowInfo[k]}</span>
                <ChevronRight size={17} />
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="team-content">
          <aside className="team-index">
            <input
              type="search"
              value={query}
              placeholder="작업이나 참여자 찾기"
              maxLength={100}
              onChange={(e) => search(e.target.value)}
            />
            <div className="segment">
              {(['all', 'review', 'done'] as const).map((v) => (
                <button key={v} aria-pressed={filter === v} onClick={() => choose(v)}>
                  {{ all: '전체', review: '검토', done: '완료' }[v]}
                </button>
              ))}
            </div>
            <div className="team-list">
              {jobs.map((j) => (
                <button key={j.id} aria-pressed={j.id === job?.id} onClick={() => set(j.id)}>
                  <b>{j.brief.slice(0, 64)}</b>
                  <span className="between">
                    <JobState value={j.state} />
                    <span className="fine">
                      {state.profiles.find((p) => p.id === j.owner)?.name} · {j.steps.length}명
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </aside>
          {job ? (
            <Details job={job} key={job.id} clear={() => set(undefined)} />
          ) : (
            <div className="empty">조건에 맞는 작업이 없어요.</div>
          )}
        </div>
      )}
    </div>
  )
}
