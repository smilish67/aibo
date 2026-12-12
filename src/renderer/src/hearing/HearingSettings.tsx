import { useEffect, useRef, useState } from 'react'
import { Check, Download, FolderOpen, LoaderCircle, Mic, RefreshCw } from 'lucide-react'
import type {} from '../../../shared/bridge'
import {
  DEFAULT_ASR_SERVER,
  WHISPER_ZIP,
  modelName,
  HEARING_LANGUAGES,
  type HearingStatus,
  type HearingSettingsInput,
  type HearingFile,
  type HearingLanguage,
  type Kit,
  type Installation
} from '../../../shared/hearing'
import { microphones, micError } from './microphone'

type Props = { notify: (text: string) => void; deviceId?: string; onDevice?: (id: string) => void }
type Source = 'install' | 'cli' | 'server' | 'amadeus'
const sourceNames = {
  amadeus: 'Amadeus · 이 PC',
  install: 'Windows 간편 설치',
  cli: '내 실행 파일',
  server: '로컬 서버'
}

function progressLabel(status: Installation): string {
  const label =
    status.phase === 'verify'
      ? '파일 확인 중'
      : status.cache
        ? '설치 파일 복사 중'
        : status.phase === 'engine'
          ? '음성 인식기 받는 중'
          : '다국어 모델 받는 중'
  return label + ' · ' + Math.floor((status.received * 100) / status.total) + '%'
}

export function HearingSettings({ notify, deviceId = '', onDevice }: Props) {
  const [status, setStatus] = useState<HearingStatus>()
  const [source, setSource] = useState<Source>('cli')
  const [language, setLanguage] = useState<HearingLanguage>('ko')
  const [endpoint, setEndpoint] = useState(DEFAULT_ASR_SERVER)
  const [modelId, setModelId] = useState('whisper-1')
  const [kit, setKit] = useState<Kit>('small')
  const [program, setProgram] = useState<HearingFile>()
  const [model, setModel] = useState<HearingFile>()
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const live = useRef<AbortController | null>(null)

  function apply(next: HearingStatus) {
    setStatus(next)
    setLanguage(next.language)
    setSource(
      next.mode === 'server'
        ? 'server'
        : next.mode === 'cli'
          ? 'cli'
          : next.amadeus
            ? 'amadeus'
            : next.windowsInstaller
              ? 'install'
              : 'cli'
    )
    setEndpoint(next.endpoint || DEFAULT_ASR_SERVER)
    setModelId(next.mode === 'server' ? next.model || 'whisper-1' : 'whisper-1')
    setKit(next.kit || next.progress?.kit || 'small')
    setApproved(false)
    setProgram(undefined)
    setModel(undefined)
    setError(next.warning ?? '')
  }

  useEffect(() => {
    const signal = (live.current = new AbortController()).signal
    window.aibo
      .invoke<HearingStatus>('hearing:status')
      .then((value) => {
        if (!signal.aborted) apply(value)
      })
      .catch((e) => {
        if (!signal.aborted) setError(micError(e))
      })
    return () => {
      signal.aborted || live.current?.abort()
    }
  }, [])

  const polling = busy === 'install' || !!status?.progress
  useEffect(() => {
    if (!polling) return
    let ended = false
    let timer: ReturnType<typeof setTimeout>
    const read = async () => {
      try {
        const next = await window.aibo.invoke<HearingStatus>('hearing:status')
        if (ended) return
        if (!next.progress && busy !== 'install') apply(next)
        else setStatus(next)
      } catch {
        /* a transient IPC read must not abort an installation */
      }
      if (!ended) timer = setTimeout(read, 450)
    }
    timer = setTimeout(read, 150)
    return () => {
      ended = true
      clearTimeout(timer)
    }
  }, [polling, busy])

  async function run(
    action: 'devices' | 'program' | 'model' | 'install' | 'save' | 'off',
    cache = false
  ) {
    if (!status || busy || polling) return
    setBusy(action)
    setError('')
    const signal = live.current!.signal
    try {
      if (action === 'devices') {
        const found = await microphones(signal)
        if (!signal.aborted) {
          setDevices(found)
          notify('사용할 마이크를 선택하세요.')
        }
      } else if (action === 'program' || action === 'model') {
        const file = await window.aibo.invoke<HearingFile | null>('hearing:choose', {
          part: action
        })
        if (!file || signal.aborted) return
        if (action === 'model') setModel(file)
        else setProgram(file)
        setApproved(false)
      } else {
        let result: HearingStatus
        if (action === 'install') {
          result = await window.aibo.invoke<HearingStatus>('hearing:install', {
            kit,
            language,
            ...(cache && { cache: true }),
            approved: true
          })
        } else {
          const input: HearingSettingsInput =
            action === 'off'
              ? { mode: 'off' }
              : source === 'amadeus'
                ? { mode: 'amadeus', language, approved: true }
                : source === 'server'
                  ? {
                      mode: 'server',
                      endpoint,
                      language,
                      model: endpoint.includes('/transcriptions') ? modelId : '',
                      approved: true
                    }
                  : {
                      mode: 'cli',
                      program: program?.ticket,
                      model: model?.ticket,
                      language,
                      approved: true
                    }
          result = await window.aibo.invoke<HearingStatus>('hearing:save', input)
        }
        if (!signal.aborted) {
          apply(result)
          notify(
            result.mode === 'off'
              ? '음성 인식 연결을 해제했어요.'
              : '음성 인식을 연결했어요. 대화에서 마이크를 눌러 보세요.'
          )
        }
      }
    } catch (e) {
      if (!signal.aborted) {
        setError(micError(e))
        if (action === 'install') setStatus((old) => old && { ...old, progress: undefined })
      }
    } finally {
      if (!signal.aborted) setBusy('')
    }
  }

  const ready =
    source === 'install' ||
    (approved &&
      (source === 'amadeus'
        ? !!status?.amadeus
        : source === 'server'
          ? !!endpoint.trim()
          : !!(program || status?.program) && !!(model || status?.mode === 'cli')))
  const summary = !status
    ? '확인 중'
    : status.mode === 'off'
      ? '연결 안 됨'
      : (status.mode === 'amadeus'
          ? status.amadeus
            ? 'Amadeus'
            : '연결 확인 필요'
          : status.mode === 'server'
            ? '로컬 서버'
            : status.kit
              ? 'Whisper ' + (status.kit === 'small' ? 'Small' : 'Base')
              : 'whisper.cpp') +
        ' · ' +
        HEARING_LANGUAGES[status.language]

  return (
    <section className="ah-settings" aria-label="마이크 입력 설정">
      <div className="ah-title">
        <Mic size={17} />
        <strong>음성 입력</strong>
        <small>{summary}</small>
      </div>
      <p>마이크 버튼을 누르면 듣기를 시작해요. 잠시 말을 멈추면 입력한 문장을 확인할 수 있어요.</p>
      {status && (
        <fieldset disabled={!!busy || polling}>
          {onDevice && (
            <>
              <div className="ah-line">
                <label>
                  마이크
                  <select value={deviceId} onChange={(e) => onDevice(e.target.value)}>
                    <option value="">시스템 기본 장치</option>
                    {deviceId && !devices.some((d) => d.deviceId === deviceId) && (
                      <option value={deviceId}>선택한 장치</option>
                    )}
                    {devices.map((d, i) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || '마이크 ' + (i + 1)}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" className="subtle" onClick={() => run('devices')}>
                  <RefreshCw size={14} />
                  장치 찾기
                </button>
              </div>
              <small>장치를 찾을 때만 마이크를 잠시 열고 바로 꺼요.</small>
            </>
          )}
          <div className="ah-line">
            <label>
              인식 방식
              <select
                value={source}
                onChange={(e) => {
                  setSource(e.target.value as Source)
                  setApproved(false)
                  setError('')
                }}
              >
                {(Object.keys(sourceNames) as Source[])
                  .filter((s) => s !== 'install' || status.windowsInstaller)
                  .filter((s) => s !== 'amadeus' || status.amadeus)
                  .map((s) => (
                    <option key={s} value={s}>
                      {sourceNames[s]}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              말하는 언어
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as HearingLanguage)}
              >
                {Object.entries(HEARING_LANGUAGES).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {source === 'amadeus' ? (
            <>
              <small>
                이미 설치한 Amadeus의 음성 인식기를 이 PC의 CPU로 실행해요. 마이크를 누른 뒤에만
                음성이 전달되며 첫 문장은 준비에 시간이 걸릴 수 있어요.
              </small>
              <label className="ah-approve">
                <input
                  type="checkbox"
                  checked={approved}
                  onChange={(e) => setApproved(e.target.checked)}
                />
                연결한 Amadeus의 로컬 음성 인식기로 마이크 입력을 처리할게요.
              </label>
            </>
          ) : source === 'install' ? (
            <>
              <label>
                다국어 모델
                <select value={kit} onChange={(e) => setKit(e.target.value as Kit)}>
                  <option value="small">Small · 한국어 권장 · 약 199MB</option>
                  <option value="base">Base · 경량 · 약 69MB</option>
                </select>
              </label>
              <small>
                설치할 때만 GitHub의 whisper.cpp와 Hugging Face의 모델을 받아요. 파일을 검증하고 이
                PC의 CPU로 인식해요.
              </small>
              <details className="ah-cache">
                <summary>받아 둔 설치 파일 사용</summary>
                <small>
                  두 원본을 한 폴더에 넣어 주세요. 인터넷 연결 없이 SHA-256을 확인하고 설치해요.
                </small>
                <ul>
                  <li>{WHISPER_ZIP}</li>
                  <li>{modelName(kit)}</li>
                </ul>
                <button type="button" className="subtle" onClick={() => run('install', true)}>
                  <FolderOpen size={14} />
                  폴더 선택 및 설치
                </button>
              </details>
            </>
          ) : source === 'cli' ? (
            <>
              <div className="ah-path">
                <button type="button" className="subtle" onClick={() => run('program')}>
                  <FolderOpen size={14} />
                  실행 파일
                </button>
                <small>
                  {program?.name || status.program || 'whisper-cli 또는 whisper-cli.exe'}
                </small>
              </div>
              <div className="ah-path">
                <button type="button" className="subtle" onClick={() => run('model')}>
                  <FolderOpen size={14} />
                  모델 파일
                </button>
                <small>
                  {model?.name ||
                    (status.mode === 'cli' && status.model) ||
                    '예시 · ggml-small-q5_1.bin'}
                </small>
              </div>
              <small>
                whisper.cpp b5907처럼 표준 입력과 JSON 표준 출력을 지원하는 버전을 사용하세요. .en
                모델은 영어 전용이에요.
              </small>
              <label className="ah-approve">
                <input
                  type="checkbox"
                  checked={approved}
                  onChange={(e) => setApproved(e.target.checked)}
                />
                이 프로그램과 모델을 신뢰해요. 프로그램은 내 계정 권한으로 실행되고 마이크 소리를
                받아요.
              </label>
            </>
          ) : (
            <>
              <label>
                로컬 서버 주소
                <input
                  type="url"
                  value={endpoint}
                  spellCheck={false}
                  maxLength={128}
                  onChange={(e) => {
                    setEndpoint(e.target.value)
                    setApproved(false)
                  }}
                />
              </label>
              {endpoint.includes('/transcriptions') && (
                <label>
                  모델 ID
                  <input
                    value={modelId}
                    spellCheck={false}
                    maxLength={128}
                    onChange={(e) => {
                      setModelId(e.target.value)
                      setApproved(false)
                    }}
                  />
                </label>
              )}
              <small>이 PC의 /inference 또는 /v1/audio/transcriptions 경로만 지원해요.</small>
              <label className="ah-approve">
                <input
                  type="checkbox"
                  checked={approved}
                  onChange={(e) => setApproved(e.target.checked)}
                />
                음성을 받을 서버를 신뢰해요. 서버 설정에 따라 음성이 저장되거나 외부로 전달될 수
                있어요.
              </label>
            </>
          )}
          <div className="ah-line ah-actions">
            {status.mode !== 'off' && (
              <button type="button" className="subtle" onClick={() => run('off')}>
                연결 해제
              </button>
            )}
            <button
              type="button"
              className="primary"
              disabled={!ready}
              onClick={() => run(source === 'install' ? 'install' : 'save')}
            >
              {busy ? (
                <LoaderCircle size={15} className="ah-spin" />
              ) : source === 'install' ? (
                <Download size={15} />
              ) : (
                <Check size={15} />
              )}
              {source === 'install' ? '다운로드 및 설치' : '음성 입력 저장'}
            </button>
          </div>
        </fieldset>
      )}
      {polling && (
        <div role="status" className="ah-transfer">
          <span>{status?.progress ? progressLabel(status.progress) : '설치 준비 중…'}</span>
          <progress max={status?.progress?.total ?? 1} value={status?.progress?.received} />
          <button
            type="button"
            className="subtle"
            onClick={() =>
              window.aibo.invoke('hearing:cancel-install').catch((e) => setError(micError(e)))
            }
          >
            설치 취소
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="ah-error">
          {error}
        </p>
      )}
    </section>
  )
}
