import { useEffect, useState } from 'react'
import { ArrowRight, Check, Cloud, LockKeyhole, Trash2 } from 'lucide-react'
import type { PlaneConnection, PlaneInfo, TaskWorkspace } from '../../../shared/tasks'
import { errorText, ipc, useAction, useDesk } from '../app'

const defaults: PlaneConnection = {
  origin: 'https://api.plane.so',
  workspace: '',
  api: 'v2',
  allowCreate: false,
  allowEdit: false
}

export function TasksSettings() {
  const { go, notify } = useDesk()
  const [space, show] = useState<TaskWorkspace>()
  const [info, set] = useState<PlaneInfo>()
  const [form, update] = useState(defaults)
  const [key, changeKey] = useState('')
  const [remember, persist] = useState(false)
  const [remove, confirm] = useState(false)
  const [error, fail] = useState('')
  const [saved, message] = useState('')
  const { act, busy } = useAction()
  function init(next: PlaneInfo) {
    set(next)
    update(next.config ?? defaults)
    persist(next.remembered)
    changeKey('')
    confirm(false)
  }
  useEffect(() => {
    let alive = true
    void Promise.all([ipc<TaskWorkspace>('tasks:get', {}), ipc<PlaneInfo>('tasks:planeInfo')]).then(
      ([w, p]) => {
        if (alive) {
          show(w)
          init(p)
        }
      },
      (e) => {
        if (alive) fail(errorText(e))
      }
    )
    return () => {
      alive = false
    }
  }, [])
  function choose(board: string, layout: TaskWorkspace['layout']) {
    act(async () => {
      show(await ipc<TaskWorkspace>('tasks:choose', { board, layout }))
      notify('할 일의 시작 프로젝트와 보기를 저장했어요.')
    })
  }
  const c = info?.config
  const reuse = !!(
    info?.ready &&
    c &&
    form.origin === c.origin &&
    form.workspace === c.workspace &&
    form.api === c.api
  )
  const changed =
    JSON.stringify(form) !== JSON.stringify(c ?? defaults) ||
    key !== '' ||
    remember !== info?.remembered
  function change(fields: Partial<PlaneConnection>) {
    update((f) => ({ ...f, ...fields }))
    if ('origin' in fields || 'workspace' in fields || 'api' in fields) changeKey('')
    confirm(false)
    message('')
    fail('')
  }
  const canSave =
    !!info &&
    !busy &&
    !!form.origin.trim() &&
    !!form.workspace.trim() &&
    (reuse || !!key.trim()) &&
    changed
  function submit(forget = false) {
    act(async () => {
      fail('')
      message('')
      try {
        const next = forget
          ? await ipc<PlaneInfo>('tasks:planeForget', { id: c?.id })
          : await ipc<PlaneInfo>('tasks:planeSave', {
              ...form,
              id: c?.id,
              key: key.trim() || undefined,
              remember
            })
        init(next)
        message(
          forget
            ? '아이보에서 연결과 키를 지웠어요. Plane의 원본은 그대로예요.'
            : '설정을 저장했어요. 할 일에서 프로젝트 목록을 직접 불러오세요.'
        )
      } catch (e) {
        fail(errorText(e))
      }
    })
  }
  return (
    <div className="tk-settings">
      <h2>할 일과 Plane</h2>
      <p className="explain">
        기본 프로젝트와 보기 방식을 정해 보세요. 대화에서 승인한 할 일은 마지막으로 선택한 로컬
        프로젝트에 들어가요.
      </p>
      {space && (
        <div className="fields">
          <label>
            시작 프로젝트
            <select
              value={space.board}
              disabled={busy}
              onChange={(e) => choose(e.target.value, space.layout)}
            >
              {space.boards.map((b) => (
                <option value={b.id} key={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            기본 보기
            <select
              value={space.layout}
              disabled={busy}
              onChange={(e) => choose(space.board, e.target.value as TaskWorkspace['layout'])}
            >
              <option value="board">보드</option>
              <option value="list">목록</option>
            </select>
          </label>
        </div>
      )}
      <div className="between wrap">
        <h3>
          <Cloud size={18} /> Plane 연결
        </h3>
        <span className="fine">
          {info?.ready ? '키 설정됨 · 직접 조회' : info?.config ? '키 필요' : '선택 사항'}
        </span>
      </div>
      <p className="hint">
        프로젝트를 직접 불러올 때만 서버에 연결해요. 이 기기의 메모, 대화, 체크리스트는 자동으로
        보내지 않아요.
      </p>
      <fieldset disabled={!info || busy} className="tk-edit">
        <div className="fields">
          <label className="full">
            API 주소
            <input
              type="url"
              autoComplete="off"
              spellCheck={false}
              maxLength={384}
              placeholder="https://api.plane.so"
              value={form.origin}
              onChange={(e) => change({ origin: e.target.value })}
            />
          </label>
          <label>
            워크스페이스 슬러그
            <input
              autoComplete="off"
              spellCheck={false}
              maxLength={120}
              placeholder="my-team"
              value={form.workspace}
              onChange={(e) => change({ workspace: e.target.value })}
            />
          </label>
          <label>
            API 버전
            <select
              value={form.api}
              onChange={(e) => change({ api: e.target.value as PlaneConnection['api'] })}
            >
              <option value="v2">v2 · 현재 버전</option>
              <option value="v1">v1 · 이전 서버 호환</option>
            </select>
          </label>
        </div>
        <p className="hint">
          Plane Cloud 주소는 https://api.plane.so입니다. 자체 서버는 경로 없이 HTTPS 주소를 넣어
          주세요. 이 기기에서 실행하는 서버만 HTTP를 허용해요.
        </p>
        <label className="field">
          개인 API 키
          <input
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            maxLength={4096}
            value={key}
            placeholder={reuse ? '비워 두면 기존 키 사용' : 'Plane에서 발급받은 키'}
            onChange={(e) => {
              changeKey(e.target.value)
              message('')
              fail('')
              confirm(false)
            }}
          />
        </label>
        <p className="hint">
          Plane의 Profile Settings → Personal Access Tokens에서 필요한 권한만 부여해 발급하세요.
          주소, 워크스페이스, 버전을 바꾸면 키를 다시 입력해야 해요.
        </p>
        <label className="tk-permit">
          <input
            type="checkbox"
            checked={remember}
            disabled={!info?.canRemember && !remember}
            onChange={(e) => {
              persist(e.target.checked)
              message('')
            }}
          />
          <span>
            운영체제 보안 저장소로 키 보호하기
            <small>
              {info?.canRemember
                ? '끄면 이번 실행 동안에만 키를 보관해요.'
                : '보안 저장소를 쓸 수 없어요. 이번 실행에만 키를 사용할 수 있습니다.'}
            </small>
          </span>
        </label>
        <div className="tk-grants">
          <b>
            <LockKeyhole size={15} /> 아이보에 허용할 범위
          </b>
          <p className="hint">
            기본은 읽기 전용입니다. 변경할 때마다 보낼 내용을 확인하며, Plane이 부여한 권한 안에서만
            작동해요.
          </p>
          <label className="tk-permit">
            <input
              type="checkbox"
              checked={form.allowCreate}
              onChange={(e) => change({ allowCreate: e.target.checked })}
            />
            새 항목 만들기
          </label>
          <label className="tk-permit">
            <input
              type="checkbox"
              checked={form.allowEdit}
              onChange={(e) => change({ allowEdit: e.target.checked })}
            />
            상태, 제목, 우선순위, 마감일 수정
          </label>
        </div>
      </fieldset>
      {error && (
        <div role="alert" className="error-note">
          {error}
        </div>
      )}
      {saved && (
        <p role="status" className="hint">
          {saved}
        </p>
      )}
      {remove && (
        <p className="error-note">
          아이보에서 이 연결과 저장한 키를 지울까요? Plane에서 발급한 키는 직접 폐기해야 합니다.
        </p>
      )}
      <div className="row wrap">
        {c && (
          <button className="light danger" disabled={busy} onClick={() => confirm((v) => !v)}>
            <Trash2 size={14} />
            {remove ? '취소' : '연결 지우기'}
          </button>
        )}
        <span className="grow" />
        {!remove && info?.ready && !changed && (
          <button className="subtle" onClick={() => go('tasks', { tab: 'plane' })}>
            Plane 보기
            <ArrowRight size={15} />
          </button>
        )}
        <button
          className={'primary' + (remove ? ' danger' : '')}
          disabled={remove ? busy : !canSave}
          onClick={() => submit(remove)}
        >
          <Check size={15} />
          {remove ? '연결 삭제 확인' : '연결 설정 저장'}
        </button>
      </div>
    </div>
  )
}
