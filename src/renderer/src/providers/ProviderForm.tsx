import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, Check, FolderOpen, LoaderCircle, Search, ShieldCheck } from 'lucide-react'
import {
  ACP_PROFILES,
  DEFAULT_OLLAMA,
  DEFAULT_OPENAI,
  type AcpProfile,
  type CliChoice,
  type ProviderDraft,
  type ProviderInfo,
  type ManualKind
} from '../../../shared/providers'
import { invoke, message } from './bridge'

type Props = {
  kind: ManualKind
  item?: ProviderInfo
  onCancel: () => void
  onSaved: (item: ProviderInfo) => void
}
const names = { acp: 'CLI · ACP', ollama: 'Ollama', openai: 'OpenAI 호환' }

function remote(address: string): boolean {
  try {
    return !['localhost', '127.0.0.1', '[::1]'].includes(new URL(address).hostname)
  } catch {
    return true
  }
}

export function ProviderForm({ kind, item, onCancel, onSaved }: Props) {
  const [cli, setCli] = useState<AcpProfile>(item?.cli ?? 'agy')
  const [choice, setChoice] = useState<CliChoice>()
  const [name, setName] = useState(item?.name ?? '')
  const [endpoint, setEndpoint] = useState(
    item?.endpoint ?? (kind === 'ollama' ? DEFAULT_OLLAMA : DEFAULT_OPENAI)
  )
  const [model, setModel] = useState(item?.model ?? '')
  const [models, setModels] = useState<string[]>([])
  const [approved, setApproved] = useState(false)
  const [secure, setSecure] = useState<boolean>()
  const [session, setSession] = useState(!!item?.sessionKey)
  const [newKey, setNewKey] = useState(false)
  const [clearKey, setClearKey] = useState(false)
  const [busy, setBusy] = useState('')
  const [warning, setWarning] = useState('')
  const [note, setNote] = useState('')
  const keyInput = useRef<HTMLInputElement>(null)
  const first = useRef<HTMLInputElement>(null)

  useEffect(() => {
    first.current?.focus({ preventScroll: true })
    if (kind !== 'openai') return
    let live = true
    invoke<{ available: boolean }>('storage')
      .then((v) => {
        if (live) setSecure(v.available)
      })
      .catch(() => {
        if (live) setSecure(false)
      })
    return () => {
      live = false
    }
  }, [kind])

  const isCli = kind === 'acp'
  const isApi = kind === 'openai'
  const external = isApi && remote(endpoint)
  const changingKey = !!item && (newKey || clearKey)
  const consent = isCli || external || changingKey
  const executable = choice?.executable ?? item?.executable
  const suggested = isCli
    ? ACP_PROFILES[cli].title
    : [names[kind], model.trim()].filter(Boolean).join(' · ').slice(0, 64)
  const needKey = item?.needsKey && !clearKey && !newKey
  const pendingKey = isApi && newKey && secure === undefined

  function draft(): ProviderDraft {
    const basic = { kind, id: item?.id, name: name.trim() || suggested, approved }
    if (isCli) return { ...basic, cli, ticket: choice?.ticket }
    const http = { ...basic, endpoint, model }
    return isApi
      ? {
          ...http,
          apiKey: clearKey ? '' : keyInput.current?.value.trim(),
          clearKey,
          sessionKey: !secure || session
        }
      : http
  }

  async function run(action: 'browse' | 'find' | 'models' | 'save') {
    if (busy) return
    setWarning('')
    setNote('')
    setBusy(action)
    try {
      if (action === 'save') {
        const saved = await invoke<ProviderInfo>('save', draft())
        if (keyInput.current) keyInput.current.value = ''
        onSaved(saved)
      } else if (action === 'models') {
        const list = await invoke<string[]>('models', draft())
        setModels(list)
        if (!list.length)
          setNote(
            kind === 'ollama'
              ? '설치된 로컬 모델이 없어요. Ollama에서 먼저 모델을 준비해 주세요.'
              : '목록이 비어 있어요. 모델 ID를 직접 입력해 주세요.'
          )
        else if (list.length === 1 && !model.trim()) setModel(list[0])
        else
          setNote(
            '모델 ' + list.length + '개를 찾았어요. 목록에서 선택하거나 ID를 직접 입력하세요.'
          )
      } else {
        const found = await invoke<CliChoice | null>('choose-cli', { cli, source: action })
        if (found) {
          setChoice(found)
          setApproved(false)
        }
      }
    } catch (e) {
      setWarning(message(e))
    } finally {
      setBusy('')
    }
  }

  const canSubmit =
    (!consent || approved) &&
    !pendingKey &&
    !needKey &&
    (isCli ? !!executable : !!endpoint.trim() && !!model.trim())

  function submit(event: FormEvent) {
    event.preventDefault()
    if (canSubmit) void run('save')
  }

  return (
    <form className="ap-editor" onSubmit={submit} autoComplete="off">
      <button type="button" className="ap-back" disabled={!!busy} onClick={onCancel}>
        <ArrowLeft size={16} /> 연결 목록
      </button>
      <header className="ap-heading">
        <h2>
          {names[kind]} 연결 {item ? '수정' : '추가'}
        </h2>
        <p>
          {item
            ? '기존 대화를 보호하기 위해 다른 모델이나 실행 위치는 새 연결로 추가하세요.'
            : isCli
              ? '사용 중인 CLI와 계정으로 대화해요. 터미널에서 먼저 설치하고 로그인하세요.'
              : isApi
                ? 'Chat Completions API를 제공하는 서버를 연결해요.'
                : '이 컴퓨터에서 실행 중인 Ollama와 연결해요.'}
        </p>
      </header>
      <fieldset disabled={!!busy}>
        <label className="ap-field">
          연결 이름
          <input
            ref={first}
            maxLength={64}
            placeholder={suggested}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {isCli ? (
          <>
            <label className="ap-field">
              사용할 CLI
              <select
                value={cli}
                disabled={!!item}
                onChange={(e) => {
                  setCli(e.target.value as AcpProfile)
                  setChoice(undefined)
                  setApproved(false)
                  setWarning('')
                }}
              >
                {(Object.keys(ACP_PROFILES) as AcpProfile[]).map((id) => (
                  <option key={id} value={id}>
                    {ACP_PROFILES[id].title}
                  </option>
                ))}
              </select>
            </label>
            <div className="ap-command">
              <code>{ACP_PROFILES[cli].command}</code>
              <small>{executable ?? '설치된 실행 파일을 선택하세요.'}</small>
              {!item && (
                <div className="ap-actions">
                  <button type="button" className="subtle" onClick={() => run('find')}>
                    {busy === 'find' ? (
                      <LoaderCircle className="ap-spin" size={15} />
                    ) : (
                      <Search size={15} />
                    )}
                    자동 찾기
                  </button>
                  <button type="button" className="subtle" onClick={() => run('browse')}>
                    <FolderOpen size={15} />
                    파일 선택
                  </button>
                </div>
              )}
            </div>
            <p className="ap-help">
              {cli.endsWith('-acp') ? '해당 ACP 어댑터가 별도로 설치되어 있어야 해요. ' : ''}
              CLI에 설정된 모델과 계정을 사용해요. 계정을 바꾸면 기존 대화도 새 계정으로 전달될 수
              있어요.
            </p>
            <div className="ap-protection">
              <ShieldCheck size={18} />
              <div>
                <strong>실행 파일과 권한을 확인하세요</strong>
                <p>
                  아이보는 CLI가 요청한 파일·터미널 권한을 거절해요. CLI 자체는 사용자 권한으로
                  파일을 읽거나 명령을 실행하고, 대화를 외부에 보내거나 저장할 수 있어요.
                </p>
              </div>
            </div>
          </>
        ) : (
          <>
            <label className="ap-field">
              서버 주소
              <input
                required
                type="url"
                maxLength={512}
                spellCheck={false}
                readOnly={!!item}
                value={endpoint}
                onChange={(e) => {
                  setEndpoint(e.target.value)
                  setModels([])
                  setApproved(false)
                  setWarning('')
                  setNote('')
                }}
              />
              <small>
                {isApi
                  ? '기본 주소를 경로까지 입력하세요. 외부 서버는 HTTPS만 허용해요.'
                  : 'localhost, 127.0.0.1 또는 [::1] 주소만 사용할 수 있어요.'}
              </small>
            </label>
            {isApi && (
              <div className="ap-key">
                <label className="ap-field">
                  API 키
                  <input
                    ref={keyInput}
                    type="password"
                    autoComplete="new-password"
                    spellCheck={false}
                    maxLength={4096}
                    disabled={clearKey}
                    placeholder={
                      item?.hasKey
                        ? '비워 두면 기존 키를 유지해요'
                        : item?.needsKey
                          ? '이번 실행에 사용할 키를 입력하세요'
                          : '인증이 필요한 서버만 입력하세요'
                    }
                    onChange={(e) => {
                      setNewKey(!!e.target.value.trim())
                      setApproved(false)
                      setModels([])
                      setNote('')
                    }}
                  />
                </label>
                {(item?.hasKey || item?.needsKey) && (
                  <label className="ap-checkbox">
                    <input
                      type="checkbox"
                      checked={clearKey}
                      onChange={(e) => {
                        setClearKey(e.target.checked)
                        setNewKey(false)
                        setApproved(false)
                        setModels([])
                        if (keyInput.current) keyInput.current.value = ''
                      }}
                    />
                    기존 키 삭제
                  </label>
                )}
                {!clearKey && (!item?.hasKey || newKey) && (
                  <>
                    <label className="ap-checkbox">
                      <input
                        type="checkbox"
                        checked={secure === false || session}
                        disabled={!secure}
                        onChange={(e) => setSession(e.target.checked)}
                      />
                      이번 실행 동안만 키 보관
                    </label>
                    <small>
                      {secure === undefined
                        ? '운영체제 보안 저장소 확인 중…'
                        : !secure
                          ? '보안 저장소를 사용할 수 없어 키는 앱을 닫을 때 지워져요.'
                          : session
                            ? '앱을 닫으면 키가 지워져요.'
                            : '키는 운영체제 보안 저장소로 암호화해요.'}
                    </small>
                  </>
                )}
              </div>
            )}
          </>
        )}
        {consent && (
          <label className="ap-checkbox ap-consent">
            <input
              type="checkbox"
              checked={approved}
              disabled={isCli && !executable}
              onChange={(e) => setApproved(e.target.checked)}
            />
            <span>
              {isCli
                ? '이 실행 파일을 신뢰하며 대화와 작업에 사용하는 데 동의해요.'
                : changingKey
                  ? '키 변경 후 기존 대화가 새 계정으로 전달될 수 있음을 확인했어요.'
                  : '이 서버를 신뢰하며 API 키와 대화가 전송되고 비용이 발생할 수 있음을 확인했어요.'}
            </span>
          </label>
        )}
        {!isCli && (
          <div className="ap-model">
            <label className="ap-field" htmlFor="ap-model-id">
              모델 ID
            </label>
            <div className="ap-line">
              <input
                id="ap-model-id"
                required
                maxLength={256}
                spellCheck={false}
                readOnly={!!item}
                value={model}
                placeholder="모델 ID 직접 입력"
                onChange={(e) => setModel(e.target.value)}
              />
              {!item && (
                <button
                  type="button"
                  className="subtle"
                  onClick={() => run('models')}
                  disabled={!endpoint.trim() || (external && !approved) || pendingKey}
                >
                  {busy === 'models' ? (
                    <LoaderCircle className="ap-spin" size={15} />
                  ) : (
                    <Search size={15} />
                  )}
                  모델 조회
                </button>
              )}
            </div>
            {!!models.length && (
              <select
                aria-label="조회한 모델 선택"
                value={models.includes(model) ? model : ''}
                onChange={(e) => setModel(e.target.value)}
              >
                <option value="" disabled>
                  조회한 모델 선택
                </option>
                {models.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            )}
            {note && <small role="status">{note}</small>}
            {kind === 'ollama' && (
              <small>
                로컬 모델을 선택하세요. 클라우드 모델과 별도 프록시는 외부로 데이터를 보낼 수
                있어요.
              </small>
            )}
          </div>
        )}
        {warning && (
          <p role="alert" className="ap-warning">
            {warning}
          </p>
        )}
        <div className="ap-footer">
          <button type="button" className="subtle" onClick={onCancel}>
            취소
          </button>
          <button type="submit" className="primary" disabled={!canSubmit}>
            {busy === 'save' ? <LoaderCircle className="ap-spin" size={16} /> : <Check size={16} />}
            {item ? '변경 저장' : '연결 추가'}
          </button>
        </div>
      </fieldset>
    </form>
  )
}
