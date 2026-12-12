import { useEffect, useState } from 'react'
import { Check, ChevronRight, FileKey2, ShieldCheck, Unplug } from 'lucide-react'
import { MAKARA_PORT, scopeLabel, type WikiConnection } from '../../../shared/knowledge'
import { errorText, useDesk } from '../app'
import { call, Failure, useRequest } from './common'
import './knowledge.css'

interface Props {
  onChange?: (value: WikiConnection) => void
  inline?: boolean
}
export function KnowledgeSettings({ onChange, inline = false }: Props = {}) {
  const { go, notify } = useDesk()
  const [info, store] = useState<WikiConnection>()
  const [error, fail] = useState('')
  const [scope, choose] = useState('')
  const [allowEdit, permit] = useState(false)
  const { busy, issue, run, mounted } = useRequest()
  function apply(value: WikiConnection) {
    if (!mounted.current) return
    store(value)
    choose(value.connected ? value.scope : '')
    permit(value.connected && value.allowEdit)
    fail('')
  }
  useEffect(() => {
    let live = true
    call<WikiConnection>('status')
      .then((value) => {
        if (live) apply(value)
      })
      .catch((e) => {
        if (live) fail(errorText(e))
      })
    return () => {
      live = false
    }
  }, [])
  const action = (op: 'connect' | 'permissions' | 'disconnect') =>
    void run(async () => {
      const args =
        op === 'connect'
          ? { approved: true }
          : op === 'permissions'
            ? { approved: true, scope, allowEdit }
            : {}
      try {
        const value = await call<WikiConnection>(op, {
          ...args,
          ...(info?.connected ? { sessionId: info.sessionId } : {})
        })
        apply(value)
        if (op === 'connect' && !value.connected) return
        if (!mounted.current) return
        notify(
          op === 'disconnect'
            ? 'Makara 연결을 끊었어요.'
            : op === 'connect'
              ? '문서를 볼 범위를 선택해 주세요.'
              : 'Makara 범위를 적용했어요.'
        )
        if (op !== 'connect') onChange?.(value)
      } catch (e) {
        const latest = await call<WikiConnection>('status').catch(() => undefined)
        if (latest) apply(latest)
        throw e
      }
    })
  return (
    <section className="ks-settings" aria-label="Makara 연동">
      <div className="ks-settings-head">
        <div>
          <h2>Makara 위키</h2>
          <p className="hint">이 기기에서 실행 중인 Makara에 선택한 범위로 연결해요.</p>
        </div>
        {info && (
          <span className="ks-indicator" data-ready={info.connected}>
            {info.connected ? (info.scope ? '연결됨' : '범위 선택 필요') : '연결 안 됨'}
          </span>
        )}
      </div>
      {!info && !error && <p role="status">연결 상태를 확인하고 있어요…</p>}
      {info && !info.connected && (
        <>
          <p className="explain">
            개인 노트는 연결 없이 쓸 수 있어요. 기존 위키를 열려면 신뢰하는 로컬 서버가 실행 중인지
            확인하고 전용 인증 파일을 선택하세요.
          </p>
          <button className="primary" disabled={busy} onClick={() => action('connect')}>
            <FileKey2 size={16} />
            {busy ? '연결 확인 중…' : '인증 파일로 연결'}
          </button>
        </>
      )}
      {info && info.connected && (
        <>
          <div className="ks-session">
            <span>
              연결 이름 <b>{info.identity}</b>
            </span>
            <span>
              제공자 <b>{info.provider}</b>
            </span>
            <span>
              Honcho 기억 <b>{info.memoryEnabled ? '서비스에서 켜짐' : '꺼짐'}</b>
            </span>
          </div>
          <label className="field">
            조회할 범위
            <select
              value={scope}
              disabled={busy}
              onChange={(e) => {
                choose(e.target.value)
                permit(false)
              }}
            >
              <option value="">한 범위를 선택하세요</option>
              {info.scopes.map((item) => (
                <option key={item} value={item}>
                  {scopeLabel(item)} · {item}
                </option>
              ))}
            </select>
          </label>
          {!info.scopes.length && (
            <p className="hint">이 인증 파일에는 조회할 수 있는 범위가 없어요.</p>
          )}
          <label className="ks-check">
            <input
              type="checkbox"
              disabled={!scope || busy}
              checked={allowEdit}
              onChange={(e) => permit(e.target.checked)}
            />
            선택한 범위의 기존 위키 문서 수정 허용
          </label>
          <p className="hint">
            서버에 쓰기 권한이 있어야 하며 수정안은 매번 확인합니다. 출처와 공개 범위는 유지해요.
          </p>
          <div className="row wrap">
            <button
              className="primary"
              disabled={busy || !scope || (scope === info.scope && allowEdit === info.allowEdit)}
              onClick={() => action('permissions')}
            >
              <Check size={15} />
              범위 적용
            </button>
            {!inline && !!info.scope && (
              <button
                className="subtle"
                disabled={busy}
                onClick={() => go('knowledge', { tab: 'wiki' })}
              >
                위키 열기
                <ChevronRight size={14} />
              </button>
            )}
            <button className="light" disabled={busy} onClick={() => action('disconnect')}>
              <Unplug size={15} />
              연결 끊기
            </button>
          </div>
        </>
      )}
      <Failure text={error || issue} />
      <div className="ks-safe">
        <ShieldCheck size={18} />
        <p>
          인증값은 앱을 종료하거나 연결을 끊을 때까지 메모리에만 유지해요. 위키와 출처를 통합 검색에
          넣거나 모델에 전송하지 않아요. Honcho에는 요청을 보내지 않습니다.
        </p>
      </div>
      <details>
        <summary>연결 방법과 Windows·WSL 안내</summary>
        <ol>
          <li>
            Makara에서 조회할 프로젝트가 허용된 전용 계정을 준비하세요. 소유자 파일은 사용할 수
            없어요.
          </li>
          <li>
            이 기기의 <code>127.0.0.1:{MAKARA_PORT}</code>에서 본인의 Makara 서버가 실행되는지
            확인하세요.
          </li>
          <li>
            ‘인증 파일로 연결’을 누르고 Makara 서비스 폴더의 <code>.token</code> 파일을 선택하세요.
            Linux에서는 현재 사용자만 읽을 수 있는 파일을 사용하세요.
          </li>
          <li>
            Windows에서 WSL 서비스를 사용한다면 파일 선택 창의 주소에 <code>{'\\\\wsl$'}</code>를
            입력해 배포판을 고르세요. WSL의 로컬 연결이 Windows에서 허용돼 있어야 합니다.
          </li>
          <li>
            조회할 범위를 적용하고 ‘Makara 위키’에서 검색하세요. 이 설정은 앱을 끝내면 해제됩니다.
          </li>
        </ol>
      </details>
    </section>
  )
}
