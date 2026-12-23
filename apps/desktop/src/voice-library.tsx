import { useEffect, useState } from 'react'
import { FolderOpen, RefreshCw, Download } from 'lucide-react'
import { post } from '@aibo/client'
import type { FolderSelection } from '@aibo/protocol'
import { failure, Group, useHost } from './shared'

type Model = { file: string; size: number; language: string; speakers: number }
type Status = {
  python: string | null
  ready: boolean
  installing: boolean
  installed: (Model & { id: string })[]
}
type Found = { directory: FolderSelection; found: Model[]; skipped: number }
const changed = () => window.dispatchEvent(new Event('aibo-voices-changed'))
const describe = (m: Model) =>
  [m.language, '화자 ' + m.speakers + '명', (m.size / 1048576).toFixed(1) + ' MB'].join(' · ')

export function VoiceLibrary() {
  const { client, root } = useHost()
  const [state, show] = useState<Status>()
  const [voices, list] = useState<string[]>()
  const [scan, details] = useState<Found>()
  const [job, work] = useState('')
  const [message, report] = useState('')
  const [rev, refresh] = useState(0)
  const [loadError, loadFailed] = useState('')
  const [voiceError, voicesFailed] = useState(false)
  const url = root + '/desktop/voices'
  useEffect(() => {
    const ctrl = new AbortController()
    const { signal } = ctrl
    loadFailed('')
    voicesFailed(false)
    const load = async () => {
      const value = await client.request<Status>(url, { signal })
      if (!signal.aborted) show(value)
    }
    void load().catch((e) => {
      if (signal.aborted) return
      show(undefined)
      details(undefined)
      loadFailed(failure(e))
    })
    void client.request<{ voices: string[] }>(root + '/voice/health', { signal }).then(
      (v) => {
        if (!signal.aborted)
          list(
            v.voices
              .filter((name) => name.startsWith('Windows · '))
              .map((name) => name.slice('Windows · '.length))
          )
      },
      () => {
        if (signal.aborted) return
        list(undefined)
        voicesFailed(true)
      }
    )
    return () => ctrl.abort()
  }, [client, url, rev])
  useEffect(() => {
    if (!state?.installing || job) return
    const timer = setTimeout(() => refresh((n) => n + 1), 3000)
    return () => clearTimeout(timer)
  }, [state, job])
  async function run(label: string, action: () => Promise<string>) {
    if (job) return
    work(label)
    report('')
    try {
      report(await action())
    } catch (e) {
      report(failure(e))
    } finally {
      work('')
    }
  }
  function setup() {
    void run('Piper 엔진을 내려받고 있어요…', async () => {
      const status = await client.request<Status>(url + '/setup', post())
      show(status)
      if (!status.ready) return 'Piper를 시작할 수 없어요. 설치 목록을 새로고침하세요.'
      changed()
      if (scan?.found.length) return 'Piper를 설치했어요. 확인한 모델을 설치하세요.'
      return 'Piper를 설치했어요. 음성 파일이 있는 폴더를 선택하세요.'
    })
  }
  async function pick() {
    const directory = await window.aiboPC?.pickDirectory('voice')
    if (!directory) return ''
    details(undefined)
    const data = await client.request<Omit<Found, 'directory'>>(url + '/inspect', post(directory))
    details({ ...data, directory })
    return data.found.length
      ? ''
      : '이 폴더에서 호환되는 모델을 찾지 못했어요. .onnx와 .onnx.json 파일을 확인하세요.'
  }
  function install(directory: FolderSelection, name: string) {
    void run('음성 모델을 복사하고 확인하는 중…', async () => {
      const { installed } = await client.request<{ installed: boolean }>(
        url + '/import',
        post({ name, directory })
      )
      changed()
      refresh((n) => n + 1)
      details((old) => (old ? { ...old, found: old.found.filter((m) => m.file !== name) } : undefined))
      return installed
        ? '설치했어요. 캐릭터 제작소에서 화자를 골라 미리 들어 보세요.'
        : '이미 설치된 모델이에요.'
    })
  }
  return (
    <div className="pc-voices" style={{ overflowWrap: 'anywhere' }}>
      <Group title="설치된 음성">
        {voices?.map((name) => (
          <div className="pc-voice" key={name}>
            <span>{name}</span>
            <small>Windows</small>
          </div>
        ))}
        {state?.installed.map((model) => (
          <div className="pc-voice" key={model.id}>
            <span>
              {model.file}
              <small>{describe(model)}</small>
            </span>
            <small>Piper · {model.id}</small>
          </div>
        ))}
        {loadError && (
          <p className="pc-none" role="alert">
            {loadError}
          </p>
        )}
        {voiceError && (
          <p className="pc-none" role="alert">
            Windows 화자를 확인하지 못했어요. 목록을 새로고침하세요.
          </p>
        )}
        {(!voices || !state) && !loadError && !voiceError && (
          <p className="pc-none">이 PC의 음성을 찾고 있어요…</p>
        )}
        {state && voices && !state.installed.length && !voices.length && (
          <p className="pc-none">이 PC에 설치된 음성이 없어요.</p>
        )}
        <button
          type="button"
          title="설치 목록 새로고침"
          disabled={!!job}
          onClick={() => {
            report('')
            refresh((n) => n + 1)
            changed()
          }}
        >
          <RefreshCw />
          다시 찾기
        </button>
      </Group>
      {state && (
        <Group>
          <details open={!!scan || !!state.installing || !!job || undefined}>
            <summary>내 음성 모델 가져오기</summary>
            <div className="d-stack">
              <small>
                사용 권한이 있는 Piper 모델의 .onnx 파일과 같은 이름의 .onnx.json 설정 파일을 한 폴더에
                준비하세요. 설치한 모델은 이 PC에서만 사용해요.
              </small>
              {!state.ready && !state.python && (
                <p>Windows용 Python 3.10~3.13(64비트)을 기본 경로에 설치한 뒤 목록을 새로고침하세요.</p>
              )}
              {!state.ready && state.python && (
                <>
                  <small>
                    Python {state.python}을 찾았어요. PyPI에서 약 70MB를 받아 아이보 전용 폴더에
                    설치해요.
                  </small>
                  <button type="button" disabled={!!job || state.installing} onClick={setup}>
                    <Download />
                    {state.installing ? 'Piper 설치 중…' : 'Piper 엔진 설치'}
                  </button>
                </>
              )}
              {window.aiboPC && (
                <button disabled={!!job} type="button" onClick={() => void run('모델 확인 중…', pick)}>
                  <FolderOpen />
                  모델 폴더 선택
                </button>
              )}
              {scan && (
                <>
                  <small title={scan.directory.path} className="d-truncate">
                    {scan.directory.path}
                  </small>
                  {!!scan.found.length && !state.ready && (
                    <small>
                      파일과 설정을 확인했어요. 모델을 설치하고 재생하려면 Piper 엔진이 필요해요.
                    </small>
                  )}
                  {scan.found.map((model) => (
                    <div className="pc-voice" key={model.file}>
                      <span>
                        {model.file}
                        <small>{describe(model)}</small>
                      </span>
                      <button
                        type="button"
                        disabled={!!job || !state.ready}
                        onClick={() => install(scan.directory, model.file)}
                      >
                        설치
                      </button>
                    </div>
                  ))}
                  {!!scan.skipped && (
                    <small>
                      지원하지 않는 형식이거나 설정을 읽을 수 없는 파일 {scan.skipped}개를 제외했어요.
                    </small>
                  )}
                </>
              )}
            </div>
          </details>
        </Group>
      )}
      {(job || message) && <small role="status">{job || message}</small>}
    </div>
  )
}
