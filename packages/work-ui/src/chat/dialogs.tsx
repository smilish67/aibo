import { useState } from 'react'
import type { Channel } from '@aibo/protocol'
import { Bell, Check, Link, Plus, UserMinus } from 'lucide-react'
import { Overlay, useData, write, stamp } from '../shared.tsx'
import { roomMutation, type Room, type Chat } from '../feed.ts'
import { useBuzz } from './context.ts'
import { kindOf } from './conversation.tsx'
import { MoveToSubmenu } from './sidebar.tsx'

type Close = { close: () => void }
export function CreateRoom({ initial, group, close }: { initial: string; group?: string } & Close) {
  const { p, w, select, prefs, update, nameOf, companionName } = useBuzz()
  const [kind, choose] = useState(initial)
  const [busy, lock] = useState(false)
  const [project, setProject] = useState(w.scope ?? w.current ?? '')
  const waitingForProject = !!project && !w.projects.some((item) => item.id === project)
  const [people, set] = useState<string[]>([])
  const solo = kind === 'solo',
    dm = kind.endsWith('dm')
  const recipients = w.people.filter((x) => x.id !== p.userId)
  // The default room name is saved and must survive active character changes.
  const auto = solo ? '아이보와 대화' : dm ? people.map(nameOf).join(', ').slice(0, 200) : ''
  return (
    <Overlay title="새 대화" close={close}>
      {w.notice}
      <form
        className="aw-pad aw-form"
        aria-busy={busy}
        inert={busy}
        onSubmit={(e) => {
          e.preventDefault()
          if (busy || waitingForProject) return
          const form = e.currentTarget
          const data = new FormData(form)
          const projectId = project || null
          lock(true)
          void w
            .run(async () => {
              const r = await write<Channel>(p.client, w.path + '/channels', {
                name: String(data.get('name')).trim() || auto,
                projectId,
                topic: data.get('topic'),
                kind: solo ? 'private' : kind,
                isSolo: solo,
                memberIds: people
              })
              // Closing the dialog and choosing another room supersedes this request.
              if (!form.isConnected) return
              if (w.scope && w.scope !== projectId) w.setScope(undefined)
              if (group) update({ placement: { ...prefs.placement, [r.id]: group } })
              select(r)
              w.reload()
              close()
            })
            .finally(() => lock(false))
        }}
      >
        <label>
          유형
          <select
            value={kind}
            onChange={(e) => {
              choose(e.target.value)
              set([])
            }}
          >
            <option value="public">공개 채널</option>
            <option value="private">비공개 채널</option>
            <option value="dm">다이렉트 메시지</option>
            <option value="group_dm">그룹 대화</option>
            <option value="solo">Solo · {companionName}</option>
          </select>
        </label>
        <label>
          프로젝트
          <select
            name="projectId"
            required={solo}
            value={project}
            onChange={(e) => setProject(e.target.value)}
          >
            {waitingForProject && (
              <option value={project} disabled>
                프로젝트 확인 중…
              </option>
            )}
            <option value="" disabled={solo}>
              {solo ? '프로젝트 선택' : '워크스페이스 공용'}
            </option>
            {w.projects.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </label>
        <label className="aw-wide">
          대화 이름
          <input
            name="name"
            required={!dm && !solo}
            pattern=".*\S.*"
            maxLength={200}
            placeholder={auto}
            data-autofocus
          />
        </label>
        <label className="aw-wide">
          주제
          <input name="topic" maxLength={1000} />
        </label>
        {solo ? (
          <small className="aw-wide">
            {w.projects.length
              ? companionName === '아이보'
                ? '나만 볼 수 있어요. 메시지를 보내면 아이보가 스레드에 답해요.'
                : '나만 볼 수 있어요. ' + companionName + ' 님의 답글은 스레드에 표시돼요.'
              : '먼저 프로젝트를 만드세요.'}
          </small>
        ) : (
          <fieldset className="aw-wide">
            <legend>
              {kind === 'dm' ? '대화 상대' : kind === 'group_dm' ? '참여자 2명 이상' : '참여자'}
            </legend>
            {recipients.length ? (
              recipients.map((x) => (
                <label className="aw-member" key={x.id}>
                  <input
                    type={kind === 'dm' ? 'radio' : 'checkbox'}
                    name="members"
                    value={x.id}
                    checked={people.includes(x.id)}
                    onChange={(e) =>
                      set(
                        kind === 'dm'
                          ? [x.id]
                          : e.target.checked
                            ? [...people, x.id]
                            : people.filter((id) => id !== x.id)
                      )
                    }
                  />
                  {x.name}
                </label>
              ))
            ) : (
              <small>다른 워크스페이스 멤버가 없어요.</small>
            )}
          </fieldset>
        )}
        <button
          className="aw-primary aw-wide"
          disabled={
            busy ||
            waitingForProject ||
            (dm && people.length < (kind === 'dm' ? 1 : 2)) ||
            (solo && !project)
          }
        >
          대화 만들기
        </button>
      </form>
    </Overlay>
  )
}

export function RoomOptions({ room, close }: { room: Room } & Close) {
  const { p, w, notify, guest } = useBuzz()
  const path = w.path + '/channels/' + room.id
  const members = useData<Chat['members']>(p.client, path + '/members', w.version)
  const candidates = w.people.filter((x) => !members.data?.some((m) => m.userId === x.id))
  const owner = !guest && room.createdBy === p.userId
  const manageable = owner && !room.kind.endsWith('dm') && !room.isSolo
  const [selection, pick] = useState('')
  const [busy, lock] = useState(false)
  const [copy, setCopy] = useState<'copied' | 'manual'>()
  const href =
    location.origin + '/?' + new URLSearchParams({ workspace: p.workspaceId, channel: room.id })
  const action = (fn: () => Promise<unknown>, exit = false) => {
    lock(true)
    void w
      .run(async () => {
        await fn()
        w.reload()
        if (exit) close()
      })
      .finally(() => lock(false))
  }
  return (
    <Overlay title={room.name} close={close}>
      <div className="aw-pad bz-options">
        {w.notice}
        <small>
          {kindOf(room)} · {stamp(room.createdAt)}
        </small>
        {!p.compact && (
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(href)
                setCopy('copied')
              } catch {
                setCopy('manual')
              }
            }}
          >
            <Link />
            {copy === 'copied' ? '대화 링크를 복사했어요.' : '대화 링크 복사'}
          </button>
        )}
        {copy === 'manual' && (
          <label>
            클립보드에 접근할 수 없어요. 링크를 직접 복사하세요.
            <input readOnly value={href} autoFocus onFocus={(e) => e.currentTarget.select()} />
          </label>
        )}
        {owner && room.canWrite ? (
          <form
            className="bz-fields"
            onSubmit={(e) => {
              e.preventDefault()
              action(
                () =>
                  roomMutation(
                    p,
                    room,
                    path,
                    'PATCH',
                    Object.fromEntries(new FormData(e.currentTarget))
                  ),
                true
              )
            }}
          >
            <label>
              대화 이름
              <input required maxLength={200} name="name" defaultValue={room.name} />
            </label>
            <label>
              주제
              <input name="topic" maxLength={1000} defaultValue={room.topic} />
            </label>
            <button disabled={busy}>
              <Check />
              정보 저장
            </button>
          </form>
        ) : (
          <p>{room.topic}</p>
        )}
        {room.canWrite && (
          <label>
            <Bell /> 대화 알림
            <select
              disabled={busy}
              value={room.notifyLevel ?? ''}
              onChange={(e) =>
                action(() =>
                  roomMutation(p, room, path + '/members/' + p.userId, 'PUT', {
                    notifyLevel: e.target.value
                  })
                )
              }
            >
              {!room.notifyLevel && (
                <option value="" disabled>
                  참여 후 알림 받기
                </option>
              )}
              <option value="all">모든 메시지</option>
              <option value="mentions">내 멘션과 스레드 답글</option>
              <option value="none">음소거 · 직접 멘션 제외</option>
            </select>
          </label>
        )}
        <MoveToSubmenu room={room} />
        <strong>멤버 {room.memberCount}명</strong>
        {members.error ? (
          <button onClick={w.reload}>다시 시도</button>
        ) : (
          <div className="bz-people">
            {members.data?.map((x) => (
              <div key={x.userId}>
                {x.name}
                {room.createdBy === x.userId ? ' · 개설자' : ''}
                {manageable && x.userId !== p.userId && (
                  <button
                    disabled={busy}
                    aria-label={x.name + ' 멤버 제외'}
                    onClick={() => {
                      action(async () => {
                        const url = path + '/members/' + x.userId
                        const { undo } = await roomMutation<{ undo?: string }>(p, room, url, 'DELETE')
                        if (undo)
                          notify('멤버를 제외했어요.', () => roomMutation(p, room, url, 'PUT', { undo }))
                        else notify('이미 대화에서 나간 멤버예요.')
                      }, true)
                    }}
                  >
                    <UserMinus />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {manageable && room.canWrite && members.data && candidates.length > 0 && (
          <>
            {room.kind === 'private' && <small>멤버를 초대하면 이전 기록도 볼 수 있어요.</small>}
            <div className="bz-filter">
              <select aria-label="초대할 멤버" value={selection} onChange={(e) => pick(e.target.value)}>
                <option value="">멤버 선택</option>
                {candidates.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
              <button
                disabled={!selection || busy}
                onClick={() =>
                  action(async () => {
                    await roomMutation(p, room, path + '/members/' + selection, 'PUT', {})
                    pick('')
                  })
                }
              >
                <Plus />
                초대
              </button>
            </div>
          </>
        )}
        {!owner && !room.kind.endsWith('dm') && room.canWrite && (
          <button
            disabled={busy}
            onClick={() => {
              if (!room.notifyLevel)
                action(() => roomMutation(p, room, path + '/members/' + p.userId, 'PUT', {}))
              else
                action(async () => {
                  const url = path + '/members/' + p.userId
                  await roomMutation(p, room, url, 'DELETE')
                  notify(
                    '대화에서 나왔어요.',
                    room.kind === 'public'
                      ? () => roomMutation(p, room, url, 'PUT', { notifyLevel: room.notifyLevel })
                      : undefined
                  )
                }, true)
            }}
          >
            {room.notifyLevel
              ? room.kind === 'private'
                ? '비공개 대화 나가기 · 재초대 필요'
                : '대화 나가기'
              : '채널 참여'}
          </button>
        )}
        {owner && (
          <button
            disabled={busy}
            onClick={() => {
              action(async () => {
                await roomMutation(p, room, path, 'PATCH', { archived: !room.archivedAt })
                notify(room.archivedAt ? '보관을 해제했어요.' : '대화를 보관했어요.', () =>
                  roomMutation(p, room, path, 'PATCH', { archived: !!room.archivedAt })
                )
              }, true)
            }}
          >
            {room.archivedAt ? '보관 해제' : '대화 보관'}
          </button>
        )}
      </div>
    </Overlay>
  )
}

export function Preferences({ close }: Close) {
  const { prefs, update, focusing } = useBuzz()
  const [minutes, set] = useState(30)
  return (
    <Overlay title="대화 환경설정" close={close}>
      <div className="aw-pad bz-options">
        <label>
          새 스레드 위치
          <select
            value={prefs.thread}
            onChange={(e) => update({ thread: e.target.value as typeof prefs.thread })}
          >
            <option value="right">오른쪽</option>
            <option value="sheet">대화 위</option>
            <option value="main">본문</option>
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={prefs.compact}
            onChange={(e) => update({ compact: e.target.checked })}
          />{' '}
          조밀하게 표시
        </label>
        {!prefs.compact && (
          <label>
            메시지 너비
            <select
              value={prefs.narrow ? 'narrow' : 'wide'}
              onChange={(e) => update({ narrow: e.target.value === 'narrow' })}
            >
              <option value="wide">넓게</option>
              <option value="narrow">좁게</option>
            </select>
          </label>
        )}
        <label>
          <input
            type="checkbox"
            checked={prefs.format}
            onChange={(e) => update({ format: e.target.checked })}
          />{' '}
          서식 도구와 목록 자동 완성
        </label>
        <label>
          <input
            type="checkbox"
            checked={prefs.modEnter}
            onChange={(e) => update({ modEnter: e.target.checked })}
          />{' '}
          ⌘/Ctrl + Enter로만 전송
        </label>
        <label>
          <input
            type="checkbox"
            checked={prefs.viewing}
            onChange={(e) => update({ viewing: e.target.checked })}
          />{' '}
          보고 있는 대화도 알림 받기
        </label>
        <strong>집중 모드</strong>
        <small>Solo만 목록에 남기고 다른 대화 알림을 잠시 꺼요. 검색과 미확인 기록은 유지돼요.</small>
        {focusing ? (
          <button onClick={() => update({ focusUntil: 0 })}>집중 종료</button>
        ) : (
          <div className="bz-filter">
            <select aria-label="집중 시간" value={minutes} onChange={(e) => set(Number(e.target.value))}>
              {[15, 30, 60, 120, 240].map((n) => (
                <option key={n} value={n}>
                  {n}분
                </option>
              ))}
            </select>
            <button
              onClick={() => {
                update({ focusUntil: Date.now() + minutes * 60000 })
                close()
              }}
            >
              집중 시작
            </button>
          </div>
        )}
        <small>
          ⌘/Ctrl + L 작성란 · ⌘/Ctrl + F 대화 검색 · 빈 작성란에서 ↑ 메시지 선택 · R 반응 · T 답글 · U
          미확인
        </small>
      </div>
    </Overlay>
  )
}
