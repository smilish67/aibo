import { useState } from 'react'
import { Check, Cloud, Database, LockKeyhole, Plug, ShieldCheck, Trash2 } from 'lucide-react'
import {
  connectionModes,
  type ConnectorServer,
  type ConnectionMode
} from '../../../shared/connectors'
import { Modal, ipc, errorText, useAction, useDesk } from '../app'
import { Badge } from '../character/Character'

export const serverRef = (s: ConnectorServer) => ({ id: s.id, rev: s.rev })
type Props = {
  server?: ConnectorServer
  canRemember: boolean
  done: (s?: ConnectorServer) => void
  close: () => void
}
export function ConnectionEditor({ server, canRemember, done, close }: Props) {
  const { who } = useDesk()
  const { busy, act } = useAction()
  const [label, name] = useState(server?.label ?? '')
  const [endpoint, url] = useState(server?.endpoint ?? '')
  const [mode, choose] = useState<ConnectionMode>(server?.mode ?? 'auto')
  const [credential, auth] = useState<ConnectorServer['credential']>(server?.credential ?? 'none')
  const [token, change] = useState('')
  const [remove, ask] = useState(false)
  const [error, fail] = useState('')
  const reuse = !!(
    server?.ready &&
    server.credential !== 'none' &&
    endpoint === server.endpoint &&
    mode === server.mode
  )
  const changed =
    !!server &&
    (server.label !== label ||
      server.endpoint !== endpoint ||
      server.mode !== mode ||
      server.credential !== credential ||
      !!token)
  const ready =
    !!endpoint.trim() &&
    !!label.trim() &&
    (credential === 'none' || reuse || !!token.trim()) &&
    (!server || changed)
  function save() {
    act(async () => {
      try {
        fail('')
        if (remove && server) {
          await ipc('connectors:remove', { ...serverRef(server), approved: true })
          done()
        } else {
          const next = await ipc<ConnectorServer>('connectors:save', {
            label,
            endpoint,
            mode,
            credential,
            token: credential === 'none' ? undefined : token.trim() || undefined,
            original: server && serverRef(server)
          })
          change('')
          done(next)
        }
      } catch (e) {
        fail(errorText(e))
      }
    })
  }
  const cancel = () => {
    if (!busy) remove ? ask(false) : close()
  }
  return (
    <Modal
      className="cx-dialog"
      onClose={cancel}
      title={remove ? '서버 연결 삭제' : server ? '서버 설정' : 'MCP 서버 추가'}
      actions={
        <>
          {server && !remove && (
            <button className="light danger" disabled={busy} onClick={() => ask(true)}>
              <Trash2 size={14} />
              삭제
            </button>
          )}
          <span className="grow" />
          <button className="subtle" disabled={busy} onClick={cancel}>
            취소
          </button>
          <button
            className={'primary' + (remove ? ' danger' : '')}
            disabled={busy || (!remove && !ready)}
            onClick={save}
          >
            {remove ? (
              '연결 삭제'
            ) : (
              <>
                <Check size={15} />이 기기에 저장
              </>
            )}
          </button>
        </>
      }
    >
      <div className="cx-person">
        <Badge who={who} size={36} />
        <span>
          <b>{who.name}</b> 전용 연결
        </span>
      </div>
      {remove ? (
        <p className="explain">
          이 기기에서 ‘{server?.label}’의 도구 목록, 허용 내역, 저장한 토큰을 지워요. 서버의
          데이터와 발급한 토큰은 남아요.
        </p>
      ) : (
        <fieldset className="cx-form" disabled={busy}>
          <label className="field">
            서버 이름
            <input
              value={label}
              maxLength={52}
              placeholder="예를 들면, 작업실 자료 찾기"
              data-focus
              autoComplete="off"
              onChange={(e) => name(e.target.value)}
            />
          </label>
          <label className="field">
            Streamable HTTP 주소
            <input
              value={endpoint}
              placeholder="https://example.org/mcp"
              autoCapitalize="none"
              dir="ltr"
              type="url"
              autoComplete="off"
              spellCheck={false}
              maxLength={1024}
              onChange={(e) => {
                url(e.target.value)
                change('')
              }}
            />
          </label>
          <p className="hint">
            신뢰하는 공개 HTTPS 서버만 연결하세요. 내 기기의 127.0.0.1 또는 localhost는 HTTP도
            허용해요. 주소에 토큰을 넣지 마세요.
          </p>
          <label className="field">
            연결 방식
            <select
              value={mode}
              aria-label="연결 방식"
              onChange={(e) => {
                choose(e.target.value as ConnectionMode)
                change('')
              }}
            >
              {Object.entries(connectionModes).map(([key, title]) => (
                <option key={key} value={key}>
                  {title}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            인증
            <select
              value={credential}
              aria-label="인증"
              onChange={(e) => {
                auth(e.target.value as ConnectorServer['credential'])
                change('')
              }}
            >
              <option value="none">인증 없음</option>
              <option value="session">Bearer · 이번 실행에만 사용</option>
              <option value="protected" disabled={!canRemember}>
                Bearer · 운영체제 보안 저장소 사용
              </option>
            </select>
          </label>
          {credential !== 'none' && (
            <>
              <label className="field">
                Bearer 토큰
                <input
                  type="password"
                  value={token}
                  spellCheck={false}
                  autoComplete="new-password"
                  placeholder={reuse ? '비워 두면 기존 토큰 사용' : '토큰 값만 입력'}
                  maxLength={4096}
                  onChange={(e) => change(e.target.value)}
                />
              </label>
              <p className="hint">
                이 주소를 위해 발급한 최소 권한의 토큰만 입력하세요. 조회와 실행 때 이 서버로
                보냅니다.
              </p>
            </>
          )}
          {server && (
            <p className="hint">
              주소, 연결 방식, 계정을 바꾸면 도구 목록과 허용 설정이 초기화돼요. 기기에서 연결을
              먼저 종료하면 서버 세션도 닫을 수 있어요.
            </p>
          )}
          <div className="cx-note">
            <LockKeyhole size={15} />
            저장할 때는 서버에 접속하지 않아요.
          </div>
        </fieldset>
      )}
      {error && (
        <p role="alert" className="error-note">
          {error}
        </p>
      )}
    </Modal>
  )
}

export function Endpoint({ server, local = false }: { server: ConnectorServer; local?: boolean }) {
  return (
    <div className="cx-endpoint">
      <b>
        <Cloud size={16} />
        {server.label}
      </b>
      <code dir="ltr">{server.endpoint}</code>
      <p>
        {local
          ? '기기에서만 입력 준비'
          : server.credential === 'none'
            ? '인증 없음'
            : '저장한 Bearer 토큰 전송'}{' '}
        · {server.version ?? connectionModes[server.mode]}
      </p>
    </div>
  )
}

export function ReadDialog({
  server,
  disconnect,
  close,
  done
}: {
  server: ConnectorServer
  disconnect: boolean
  close: () => void
  done: (s?: ConnectorServer) => void
}) {
  const { who } = useDesk()
  const [error, fail] = useState('')
  const { busy, act } = useAction()
  const send = () =>
    act(async () => {
      try {
        fail('')
        const op = disconnect ? 'disconnect' : server.at ? 'refresh' : 'discover'
        done(
          await ipc<ConnectorServer>('connectors:' + op, { ...serverRef(server), approved: true })
        )
      } catch (e) {
        fail(errorText(e))
      }
    })
  function cancel() {
    if (busy) {
      void ipc('connectors:cancel').catch(() => {})
      return
    }
    if (error) done()
    else close()
  }
  return (
    <Modal
      title={disconnect ? '연결을 종료할까요?' : '도구 목록을 읽을까요?'}
      className="cx-dialog"
      onClose={cancel}
      actions={
        <>
          <button className="subtle" onClick={cancel}>
            {busy ? '요청 중단' : error ? '닫기' : '취소'}
          </button>
          {!error && (
            <button className="primary" disabled={busy} onClick={send}>
              {disconnect ? <Plug size={15} /> : <Database size={15} />}
              {busy ? '연결 중' : disconnect ? '확인하고 종료' : '확인하고 읽기'}
            </button>
          )}
        </>
      }
    >
      <Endpoint server={server} />
      <p className="explain">
        {disconnect
          ? '기기에서 연결을 닫아요. 2025 방식의 세션이 있다면 이 주소에 세션 종료도 요청합니다. 저장한 토큰과 도구 허용 내역은 유지해요.'
          : who.name +
            '의 도구 목록을 위해 지원 버전을 확인하고 도구 이름, 설명과 입력 규칙을 읽어요. 캐릭터 정보와 대화 내용은 보내지 않아요.'}
      </p>
      {!disconnect && (
        <div className="cx-note">
          <ShieldCheck size={16} />
          목록만 이 기기에 저장합니다. 도구 실행은 직접 승인해야 해요.
        </div>
      )}
      {error && (
        <div role="alert" className="error-note">
          {error}
        </div>
      )}
    </Modal>
  )
}
