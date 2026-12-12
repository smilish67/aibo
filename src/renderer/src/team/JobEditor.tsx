import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Check, File, Plus, X } from 'lucide-react'
import { Badge } from '../character/Character'
import { errorText, ipc, fileRef, Modal, useAction, useDesk, type Sheet } from '../app'
import type { RoomFile, RoomPreview } from '../../../shared/workroom'
import type { FileRef, JobDraft } from '../../../shared/domain'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import { dayOf, clock, dayTime } from '../../../shared/schedule'
import './team.css'

export const workflowNames = { relay: '이어 쓰기', parallel: '의견 모으기', review: '단계별 검토' }
export const workflowInfo = {
  relay: '앞사람의 결과를 읽고 다음 사람이 이어서 작업해요.',
  parallel: '각자 독립적으로 작업한 결과를 한 문서로 모아요.',
  review: '매 단계에서 직접 검토하거나 수정을 요청한 후 다음 사람에게 넘겨요.'
}

type Check = {
  file: FileRef
  replacement?: RoomFile
  issue?: string
  text?: string
  warnings?: string[]
}

function useReferences(owner: string, revision: number, files: FileRef[], enabled: boolean) {
  const key = JSON.stringify([owner, revision, files, enabled])
  const [checked, finish] = useState<{
    key: string
    source: RoomFile[]
    checks: Check[]
    error?: string
  }>()
  useEffect(() => {
    let alive = true
    const load = async () => {
      const source = enabled ? await ipc<RoomFile[]>('files:list', { characterId: owner }) : []
      const checks: Check[] = []
      for (const file of files) {
        if (!alive) return
        const saved = source.find((item) => item.id === file.id)
        if (!saved) {
          checks.push({ file, issue: '자료를 찾을 수 없어요. 복구하거나 첨부에서 빼 주세요.' })
          continue
        }
        if (
          saved.revision !== file.revision ||
          saved.name !== file.name ||
          saved.kind !== file.kind
        ) {
          checks.push({ file, issue: '보관함에서 바뀐 자료예요.', replacement: saved })
          continue
        }
        if (file.kind === 'image') {
          checks.push({ file, warnings: ['이미지는 파일 이름만 전달해요.'] })
          continue
        }
        try {
          const p = await ipc<RoomPreview>('files:preview', {
            characterId: owner,
            id: file.id,
            revision: file.revision
          })
          if (!p.file.canAttach || !p.text.trim())
            checks.push({ file, issue: p.warnings[0] ?? '읽을 본문이 없어요.' })
          else checks.push({ file, text: p.text, warnings: p.warnings })
        } catch (error) {
          checks.push({ file, issue: errorText(error) })
        }
      }
      if (alive) finish({ key, source, checks })
    }
    void load().catch((error) => {
      if (alive) finish({ key, source: [], checks: [], error: errorText(error) })
    })
    return () => {
      alive = false
    }
  }, [key])
  return checked?.key === key ? checked : undefined
}

export function JobEditor({ sheet }: { sheet: Extract<Sheet, { type: 'job' }> }) {
  const { state, who, close, go, notify } = useDesk()
  const previous = sheet.draft
  const [origin] = useState(() => ({
    owner: previous?.owner ?? who.id,
    chatId: previous?.chatId ?? state.activeChat
  }))
  const owner = state.profiles.find((p) => p.id === origin.owner && !p.archived) ?? who
  const people = state.profiles.filter((p) => !p.archived && p.tools.includes('team'))
  const [brief, setBrief] = useState(previous?.brief ?? '')
  const [members, setMembers] = useState(
    previous?.members ?? [
      owner.id,
      ...people
        .filter((p) => p.id !== owner.id)
        .slice(0, 1)
        .map((p) => p.id)
    ]
  )
  const [mode, setMode] = useState<JobDraft['mode']>(previous?.mode ?? 'relay')
  const [checked, consent] = useState(false)
  const [files, attach] = useState(previous?.files ?? [])
  const wrongRoom = origin.owner !== who.id || origin.chatId !== state.activeChat
  const references = useReferences(
    owner.id,
    state.filesRevision,
    files,
    !wrongRoom && owner.tools.includes('files')
  )
  const source = references?.source ?? []
  const fileProblem =
    files.length > 0 &&
    (!references || !!references.error || references.checks.some((check) => check.issue))
  const [error, fail] = useState('')
  const zone = state.settings.timezone
  const [due, setDue] = useState(
    previous?.due ? dayOf(previous.due, zone) + 'T' + clock(previous.due, zone) : ''
  )
  const { busy, act } = useAction()
  const team = members.map((id) => people.find((p) => p.id === id)).filter((p) => !!p)
  const noFiles = files.length
    ? Array.from(
        new Set([owner, ...team].filter((p) => !p.tools.includes('files')).map((p) => p.name))
      )
    : []
  const external = team.some((p) => p.providerId !== 'local')
  function reorder(i: number, d: number) {
    const copy = [...members]
    ;[copy[i], copy[i + d]] = [copy[i + d], copy[i]]
    setMembers(copy)
    consent(false)
  }
  const recipients = JSON.stringify(
    team.map((p) => [
      p.id,
      p.rev,
      p.providerId,
      state.providers.find((provider) => provider.id === p.providerId)
    ])
  )
  useEffect(() => {
    consent(false)
  }, [recipients, state.filesRevision])
  const submit = () =>
    act(async () => {
      try {
        const deadline = due ? dayTime(due.slice(0, 10), due.slice(11, 16), zone) : undefined
        const draft: JobDraft = {
          ...origin,
          brief,
          members,
          files,
          mode,
          due: deadline,
          consent: checked
        }
        const result = sheet.proposal
          ? await ipc('chat:decide', { id: sheet.proposal, accept: true, draft })
          : await ipc('team:start', draft)
        close()
        if (sheet.proposal)
          notify('대화를 계속하는 동안 작업실에서 진행해요.', {
            label: '작업실',
            do: () => go('team')
          })
        else go('team', { jobId: result.id })
      } catch (e) {
        fail(errorText(e))
      }
    })
  return (
    <Modal
      title="새 작업 맡기기"
      wide
      actions={
        <>
          <button className="subtle" onClick={close}>
            취소
          </button>
          <button
            className="primary"
            onClick={submit}
            disabled={
              busy ||
              wrongRoom ||
              fileProblem ||
              !!noFiles.length ||
              !brief.trim() ||
              brief.length > 12000 ||
              members.length === 0 ||
              members.length > 8 ||
              members.length !== team.length ||
              (external && !checked)
            }
          >
            작업 시작
          </button>
        </>
      }
    >
      {wrongRoom && (
        <p role="alert" className="error-note">
          대화가 바뀌었어요. 원래 대화에서 다시 열어 주세요.
        </p>
      )}
      <label className="field">
        부탁할 일
        <textarea
          data-focus
          rows={3}
          placeholder="누구를 위한 결과가 필요한지, 어떤 형태로 만들지 알려 주세요."
          value={brief}
          maxLength={12000}
          onChange={(e) => {
            setBrief(e.target.value)
            consent(false)
          }}
        />
      </label>
      {brief.length > 12000 && <p className="error-note">요청을 12,000자 이내로 줄여 주세요.</p>}
      <div className="workflow-select">
        <div className="segment">
          {Object.entries(workflowNames).map(([k, n]) => (
            <button
              key={k}
              aria-pressed={mode === k}
              onClick={() => {
                setMode(k as JobDraft['mode'])
                consent(false)
              }}
            >
              {n}
            </button>
          ))}
        </div>
        <p className="hint">{workflowInfo[mode]}</p>
      </div>
      <div className="field">
        <div className="between">
          <span>참여자 · {team.length}명</span>
          <span className="fine">최대 8명</span>
        </div>
        <div className="participants">
          {members.map((key, i) => {
            const p = people.find((x) => x.id === key)
            return (
              <div className="row" key={key}>
                <span className="fine">{i + 1}</span>
                {p && <Badge size={28} who={p} />}
                <div className="grow">
                  {p?.name ?? '사용할 수 없는 캐릭터'} <span className="fine">{p?.role}</span>
                </div>
                <span className="fine clip">
                  {p?.providerId === 'local'
                    ? '기본 도우미'
                    : (state.providers.find((m) => m.id === p?.providerId)?.name ?? '연결 확인')}
                </span>
                {mode !== 'parallel' && (
                  <>
                    <button
                      className="icon-button"
                      disabled={!i}
                      onClick={() => reorder(i, -1)}
                      aria-label="순서 올리기"
                    >
                      <ArrowUp size={15} />
                    </button>
                    <button
                      className="icon-button"
                      disabled={i === members.length - 1}
                      onClick={() => reorder(i, 1)}
                      aria-label="순서 내리기"
                    >
                      <ArrowDown size={15} />
                    </button>
                  </>
                )}
                <button
                  className="icon-button"
                  aria-label={(p?.name ?? '참여자') + ' 제외'}
                  onClick={() => {
                    setMembers(members.filter((k) => k !== key))
                    consent(false)
                  }}
                >
                  <X size={16} />
                </button>
              </div>
            )
          })}
        </div>
        <div className="invite-row">
          {people
            .filter((p) => !members.includes(p.id))
            .map((p) => (
              <button
                key={p.id}
                className="subtle"
                disabled={members.length >= 8}
                onClick={() => {
                  setMembers([...members, p.id])
                  consent(false)
                }}
              >
                <Plus size={13} />
                <Badge who={p} size={21} />
                {p.name}
              </button>
            ))}
        </div>
        {!external && (
          <p className="hint">
            기본 도우미는 자료 발췌, 체크리스트, 중복 문장 검토를 맡아요. 새 글을 쓰려면 제작소에서
            모델을 연결해 주세요.
          </p>
        )}
      </div>
      <div className="fields">
        <label>
          참고 자료
          <select
            disabled={files.length >= 12 || !owner.tools.includes('files')}
            value=""
            onChange={(e) => {
              const f = source.find((f) => f.id === e.target.value)
              if (f) {
                attach([...files, fileRef(f)])
                consent(false)
              }
            }}
          >
            <option value="">
              {!owner.tools.includes('files')
                ? '보관함 도구가 꺼져 있어요'
                : source.length
                  ? owner.name + '의 보관함에서 추가'
                  : '보관함이 비어 있어요'}
            </option>
            {source
              .filter((f) => !files.some((x) => x.id === f.id) && f.canAttach)
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {f.group} / {f.name} · v{f.revision}
                </option>
              ))}
          </select>
        </label>
        <label>
          기한 · {zone}
          <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
      </div>
      {!!files.length && (
        <div className="row wrap">
          {files.map((f) => (
            <button
              key={f.id}
              className="subtle"
              onClick={() => {
                attach(files.filter((x) => x.id !== f.id))
                consent(false)
              }}
            >
              <File size={15} />
              {f.name} · v{f.revision}
              <X size={13} />
            </button>
          ))}
        </div>
      )}
      {!!noFiles.length && (
        <p role="alert" className="error-note">
          {noFiles.join(', ')}의 보관함 도구가 꺼져 있어요. 도구를 켜거나 첨부를 빼 주세요.
        </p>
      )}
      {references?.error && (
        <p role="alert" className="error-note">
          {references.error}
        </p>
      )}
      {files.length > 0 && !references && (
        <p role="status">첨부한 버전과 본문을 확인하고 있어요…</p>
      )}
      {references?.checks.map(({ file, issue, replacement, text, warnings }) => {
        const shown =
          external && text ? sliceAtCodeUnitLimit(text, Math.floor(24000 / files.length)) : text
        return (
          <div key={file.id} className="job-attachment">
            {issue && (
              <p role="alert" className="error-note">
                {file.name} · {issue}
              </p>
            )}
            {replacement && (
              <button
                className="subtle"
                onClick={() => {
                  attach(files.map((f) => (f.id === file.id ? fileRef(replacement) : f)))
                  consent(false)
                }}
              >
                {replacement.group} / {replacement.name} v{replacement.revision}로 교체
              </button>
            )}
            {warnings?.map((warning, i) => (
              <p key={i} className="fine">
                {file.name} · {warning}
              </p>
            ))}
            {shown && (
              <details>
                <summary>
                  {file.name} · v{file.revision}{' '}
                  {shown === text ? '본문 보기' : '모델에 보낼 앞부분 보기'} (
                  {shown.length.toLocaleString('ko-KR')}자)
                </summary>
                <pre>{shown}</pre>
              </details>
            )}
          </div>
        )
      })}
      {external && mode !== 'parallel' && (
        <p className="fine">앞 단계의 결과가 길면 모델에 최대 16,000자까지 전달해요.</p>
      )}
      {external && (
        <label className="consent">
          <input type="checkbox" checked={checked} onChange={(e) => consent(e.target.checked)} />
          선택한 모델에서 요청, 첨부 본문과 각 캐릭터의 승인된 기억
          {mode !== 'parallel' ? ' 및 앞 단계의 결과' : ''}을 사용하는 데 동의합니다.
        </label>
      )}
      {error && <p className="error-note">{error}</p>}
    </Modal>
  )
}
