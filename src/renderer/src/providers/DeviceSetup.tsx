import { useEffect, useRef, useState } from 'react'
import { Download, FolderOpen, Monitor, ShieldCheck, X } from 'lucide-react'
import {
  DEVICE_MODEL,
  DEVICE_ZIP,
  type DeviceStatus,
  type ProviderInfo
} from '../../../shared/providers'
import { invoke, message } from './bridge'

export function DeviceSetup({
  disabled,
  added
}: {
  disabled: boolean
  added: (item: ProviderInfo) => void
}) {
  const [status, setStatus] = useState<DeviceStatus>()
  const [busy, setBusy] = useState<'install' | 'cancel' | 'clear'>()
  const [warning, setWarning] = useState('')
  const [ask, setAsk] = useState(false)
  const mounted = useRef(false)
  const complete = useRef(added)
  complete.current = added

  useEffect(() => {
    mounted.current = true
    let gone = false
    invoke<DeviceStatus>('device-status')
      .then(async (next) => {
        if (next.remainingFiles && !next.progress && !gone) {
          const items = await invoke<ProviderInfo[]>('list')
          const installed = items.find((item) => item.kind === 'ondevice')
          if (installed && !gone) {
            complete.current(installed)
            return
          }
        }
        if (!gone) setStatus(next)
      })
      .catch(() => {})
    return () => {
      mounted.current = false
      gone = true
    }
  }, [])

  const progress = status?.progress
  const transferring = !!progress || busy === 'install' || busy === 'cancel'
  useEffect(() => {
    if (!transferring) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const next = await invoke<DeviceStatus>('device-status')
        if (cancelled) return
        if (!next.progress && !busy) {
          // The window reopened during an install started in a different render.
          const items = await invoke<ProviderInfo[]>('list')
          if (cancelled) return
          const installed = items.find((item) => item.kind === 'ondevice')
          if (installed) {
            complete.current(installed)
            return
          }
        }
        setStatus(next)
      } catch {
        /* allow progress polling to recover */
      }
      if (!cancelled) timer = setTimeout(poll, 500)
    }
    timer = setTimeout(poll, 150)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [transferring, busy])

  async function start(action: 'install' | 'cache' | 'clear' = 'install') {
    if (busy || transferring) return
    setBusy(action === 'clear' ? 'clear' : 'install')
    setWarning('')
    setAsk(false)
    try {
      if (action === 'clear') await invoke('clear-install', { approved: true })
      else {
        const item = await invoke<ProviderInfo>('install', {
          model: DEVICE_MODEL,
          approved: true,
          ...(action === 'cache' && { cache: true })
        })
        if (mounted.current) complete.current(item)
      }
    } catch (e) {
      if (mounted.current) setWarning(message(e))
    } finally {
      if (mounted.current) {
        try {
          setStatus(await invoke<DeviceStatus>('device-status'))
        } catch {
          setStatus((old) => old && { ...old, progress: undefined })
        }
        setBusy(undefined)
      }
    }
  }

  async function cancel() {
    setBusy('cancel')
    try {
      await invoke('cancel-install')
    } catch (error) {
      setWarning(message(error))
    } finally {
      setBusy(undefined)
    }
  }

  if (!status?.supported) return null
  const label =
    progress?.phase === 'verify'
      ? '파일 검증'
      : progress?.cache
        ? '설치 파일 복사'
        : progress?.phase === 'model'
          ? '모델 다운로드'
          : '실행기 준비'
  const percent = progress ? Math.floor((progress.received * 100) / progress.total) : 0
  return (
    <section className="ap-device" aria-labelledby="ap-device-title">
      <div className="ap-device-head">
        <span className="ap-glyph">
          <Monitor size={19} />
        </span>
        <div>
          <h3 id="ap-device-title">이 PC에서 바로 시작</h3>
          <small>Qwen3 1.7B · Windows x64 · CPU</small>
        </div>
      </div>
      <p>
        계정 없이 한국어로 대화해요. 설치 후 이 PC에서 답변을 만들어요. 작은 모델이라 날짜나 숫자를
        잘못 답할 수 있어요.
      </p>
      <details>
        <summary>제공처와 사용 조건</summary>
        <small>
          GitHub의 llama.cpp b13171(MIT)와 Hugging Face의 Unsloth Qwen3-1.7B Q4_K_M(Apache-2.0)을
          받아 SHA-256으로 검증해요. 사용자가 캐릭터에 연결해 대화할 때만 실행해요.
        </small>
      </details>
      {status.lowMemory && (
        <p className="ap-warning">현재 메모리가 부족할 수 있어요. 대화 전 다른 앱을 닫아 주세요.</p>
      )}
      {transferring ? (
        <div className="ap-transfer">
          <span role="status">
            {busy === 'cancel' ? '설치 취소 중…' : label + ' · ' + percent + '%'}
          </span>
          <progress max={progress?.total ?? 1} value={progress?.received} />
          <button type="button" className="subtle" onClick={cancel} disabled={busy === 'cancel'}>
            <X size={15} />
            설치 취소
          </button>
        </div>
      ) : (
        <>
          <div className="ap-transfer">
            <span>
              <strong>약 1.13GB 다운로드</strong>
              <small>메모리 여유 3GB 권장</small>
            </span>
            <button
              type="button"
              className="primary"
              disabled={!!busy || disabled}
              onClick={() => start()}
            >
              {status.remainingFiles ? <ShieldCheck size={16} /> : <Download size={16} />}
              {status.remainingFiles ? '설치 확인 및 다시 연결' : '다운로드 및 설치'}
            </button>
          </div>
          <details className="ap-cache">
            <summary>받아 둔 설치 파일 사용</summary>
            <small>
              아래 원본 4개를 한 폴더에 넣어 주세요. 인터넷 연결 없이 SHA-256을 확인하고 설치해요.
            </small>
            <ul>
              <li>{DEVICE_ZIP}</li>
              <li>{DEVICE_MODEL}.gguf</li>
              <li>LLAMA-LICENSE.txt</li>
              <li>QWEN-LICENSE.txt</li>
            </ul>
            <button
              type="button"
              className="subtle"
              disabled={!!busy || disabled}
              onClick={() => start('cache')}
            >
              <FolderOpen size={15} />
              폴더 선택 및 설치
            </button>
          </details>
          {status.remainingFiles && (
            <div className="ap-transfer">
              {ask ? (
                <>
                  <span>남은 모델과 실행 파일을 삭제할까요?</span>
                  <div className="ap-actions">
                    <button className="subtle" onClick={() => setAsk(false)}>
                      취소
                    </button>
                    <button className="subtle ap-warning" onClick={() => start('clear')}>
                      파일 삭제
                    </button>
                  </div>
                </>
              ) : (
                <button className="subtle" disabled={!!busy} onClick={() => setAsk(true)}>
                  남은 설치 파일 정리
                </button>
              )}
            </div>
          )}
        </>
      )}
      {warning && (
        <p className="ap-warning" role="alert">
          {warning}
        </p>
      )}
    </section>
  )
}
