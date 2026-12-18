import { useEffect, useRef, useState } from 'react'
import {
  enableAudio,
  workspacePath,
  projectPath,
  post,
  Portrait,
  transcribe,
  useSpeech
} from '@aibo/client'
import { ArrowUp, AudioLines, ChevronUp, MessageCircle, Mic, Paperclip, Square, X } from 'lucide-react'
import { useData, useMobile, usePull, message, safeLink } from './common'

export type Draft = { text: string; blocks?: string[]; projectId: string | null }
export type Reply = { text: string; anchorId?: string; projectId: string }
export type Line = { from: 'me' | 'aibo'; text: string }
type Props = {
  lines: Line[]
  line: (from: Line['from'], text: string) => void
  draft?: Draft
  clearDraft: () => void
  hold: (project: string) => () => void
  receive: (r: Reply) => void
}
function Orbit() {
  return (
    <div className="orbit" aria-hidden="true">
      <i />
      <i />
      <i />
      <svg viewBox="0 0 120 120" fill="none">
        <defs>
          <linearGradient id="glow" x1="0" x2="0.8" y1="0" y2="1">
            <stop stopColor="#e1faff" />
            <stop offset=".55" stopColor="#a3b7ff" />
            <stop offset="1" stopColor="#8e7dff" />
          </linearGradient>
        </defs>
        <path
          d="M54 13C58 45 66 56 98 61C66 65 58 76 54 109C50 76 42 65 10 61C42 56 50 45 54 13Z"
          fill="url(#glow)"
        />
        <path d="M94 7Q96 26 112 27Q96 29 94 47Q92 29 76 27Q92 26 94 7Z" fill="#90f4f0" />
      </svg>
    </div>
  )
}

export function Stage({ lines, line, draft, clearDraft, hold, receive }: Props) {
  const { workspace, projectId, character, choose, client, network, notify, openBrief } = useMobile()
  const health = useData<{ ready: boolean }>(workspacePath(workspace.id) + '/voice/health', [], 20000)
  const { playing, stop, speak, frame, caption } = useSpeech(workspace.id)
  const [expanded, expand] = useState(false)
  const [text, setText] = useState('')
  const [file, attach] = useState<File>()
  const [blocks, setBlocks] = useState<string[]>([])
  const stage = useRef<HTMLDivElement>(null)
  // Opt-in field test. Only visible renderer samples, never sent to the server.
  const meter = useRef<HTMLOutputElement>(null)
  const samples = useRef<number[]>([])
  const diagnostics = new URLSearchParams(location.search).get('field') === '1'
  const [busy, working] = useState(false)
  const [recording, record] = useState(false)
  const [voiceFailure, fail] = useState(false)
  const [error, show] = useState('')
  const recorder = useRef<MediaRecorder | null>(null)
  const controller = useRef(new AbortController())
  const field = useRef<HTMLTextAreaElement>(null)
  const history = useRef<HTMLDivElement>(null)
  const pull = usePull('up', openBrief)
  const guest = workspace.role === 'guest'
  const canRecord = typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
  const ready = health.data?.ready && network === 'online' && canRecord
  const fallback = !!health.error || (!ready && !!health.data) || network === 'offline' || voiceFailure
  const active = expanded || fallback

  useEffect(() => {
    if (!draft) return
    setText(draft.text)
    setBlocks(draft.blocks ?? [])
    expand(true)
    clearDraft()
    requestAnimationFrame(() => field.current?.focus())
  }, [draft])
  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight
  }, [lines, expanded])
  useEffect(
    () => () => {
      controller.current.abort()
      cancelRecording()
    },
    []
  )
  useEffect(() => {
    if (!ready) {
      cancelRecording()
      record(false)
      stop()
    }
  }, [ready, stop])
  useEffect(() => {
    function hide() {
      if (document.hidden) {
        cancelRecording()
        record(false)
      }
    }
    document.addEventListener('visibilitychange', hide)
    return () => document.removeEventListener('visibilitychange', hide)
  }, [])
  function cancelRecording() {
    const r = recorder.current
    recorder.current = null
    if (!r) return
    r.onstop = null
    r.stream.getTracks().forEach((t) => t.stop())
    if (r.state !== 'inactive') r.stop()
  }
  async function mic() {
    if (playing) {
      stop()
      return
    }
    if (recording) {
      if (recorder.current?.state === 'recording') recorder.current.stop()
      return
    }
    if (!projectId) {
      choose()
      return
    }
    show('')
    working(true)
    let stream: MediaStream | undefined
    try {
      await enableAudio()
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (controller.current.signal.aborted || document.hidden || client.state !== 'online') {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      const r = (recorder.current = new MediaRecorder(stream))
      const chunks: Blob[] = []
      r.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data)
      }
      r.onerror = () => {
        cancelRecording()
        record(false)
        fail(true)
        show('녹음할 수 없어 텍스트로 전환했어요.')
      }
      r.onstop = async () => {
        r.stream.getTracks().forEach((t) => t.stop())
        recorder.current = null
        record(false)
        working(true)
        try {
          const spoken = (
            await transcribe(
              workspace.id,
              new Blob(chunks, { type: r.mimeType }),
              controller.current.signal
            )
          ).trim()
          if (!spoken) throw Error()
          await send(spoken, true)
        } catch {
          fail(true)
          show('음성을 인식할 수 없어요. 텍스트로 입력해 주세요.')
        } finally {
          working(false)
        }
      }
      r.start()
      record(true)
      fail(false)
      expand(false)
    } catch {
      stream?.getTracks().forEach((t) => t.stop())
      fail(true)
      show('마이크 권한과 음성 연결을 확인하세요.')
    } finally {
      working(false)
    }
  }
  useEffect(() => {
    if (!recording) return
    const timer = setTimeout(() => {
      if (recorder.current?.state === 'recording') recorder.current.stop()
    }, 60000)
    return () => clearTimeout(timer)
  }, [recording])
  async function send(raw: string, voice = false) {
    const prompt = raw.trim()
    if (!projectId) {
      choose()
      return
    }
    if (!prompt && !file) return
    if (!voice) stop()
    if (
      /(?:^|\D)\d{6}(?!\d)/.test(prompt) &&
      (/인증|코드|otp|2fa/i.test(prompt) || /^\d{6}$/.test(prompt))
    ) {
      setText('')
      show('인증 코드는 브리핑의 인증 요청에서만 입력하세요.')
      return
    }
    const root = projectPath(workspace.id, projectId)
    working(true)
    show('')
    const note = prompt.match(/^(?:메모|보드에 메모|노트)(?:\s*[:：]\s*|\s+)([\s\S]+)/)?.[1]
    const link = !/\s/.test(prompt) && safeLink(prompt)
    // Play the reply for this HTTP turn, not the next WS event (which could
    // belong to another device). Keep the stage mounted until playback ends.
    const release = voice ? hold(projectId) : undefined
    async function readAnswer(body: string) {
      if (!voice || !character || !ready || controller.current.signal.aborted) return
      try {
        await speak({ handle: character.manifest.handle, text: body, emotion: 'neutral' })
      } catch {
        fail(true)
        show('음성을 재생할 수 없어 텍스트로 전환했어요.')
      }
    }
    try {
      if (file || ((note || link) && client.state === 'online')) {
        let payload: Record<string, unknown>
        if (file) {
          const data = new FormData()
          data.set('file', file)
          const upload = await client.request<{ id: string; filename: string }>(root + '/files', {
            method: 'POST',
            body: data
          })
          payload = { title: upload.filename, attachmentId: upload.id, summary: prompt || undefined }
        } else if (link) payload = { title: new URL(link).hostname, url: link }
        else payload = { title: '메모', text: note, summary: note!.slice(0, 240) }
        await client.request(root + '/board', post({ cardType: 'material', payload }))
        line('me', file?.name ?? prompt)
        line('aibo', '프로젝트 보드에 저장했어요.')
        notify('보드에 저장했어요.')
        await readAnswer('프로젝트 보드에 저장했어요.')
      } else {
        line('me', prompt)
        const result = await client.instruct(
          projectId,
          note ? '메모: ' + note : prompt,
          note || link ? [] : blocks
        )
        if (result.queued) {
          line('aibo', '연결되면 자동으로 보낼게요.')
        } else {
          receive({ ...result, projectId })
          await readAnswer(result.text)
        }
      }
      // A delayed acknowledgement must not discard a new attachment or a new draft.
      setText((current) => (current === text ? '' : current))
      attach((current) => (current === file ? undefined : current))
      setBlocks((current) => (current === blocks ? [] : current))
    } catch (e) {
      show(message(e))
      setText(prompt)
      expand(true)
    } finally {
      release?.()
      working(false)
    }
  }
  const last = lines.at(-1)
  const toggle = () => {
    expand(!expanded)
    if (!expanded) requestAnimationFrame(() => field.current?.focus())
  }
  return (
    <div
      className="stage"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          expand(false)
          field.current?.blur()
        }
      }}
    >
      <div className="model" ref={stage}>
        {!character && <Orbit />}
        <Portrait
          className={character ? 'portrait' : 'portrait vacant'}
          workspaceId={workspace.id}
          character={character}
          frame={frame}
          crop="bust"
          onStats={(metrics) => {
            if (!stage.current) return
            stage.current.dataset.fps = metrics.fps.toFixed(1)
            stage.current.dataset.mouth = metrics.mouth.toFixed(3)
            if (meter.current) {
              if (playing && frame && document.visibilityState === 'visible') {
                samples.current.push(metrics.fps)
                if (samples.current.length > 30) samples.current.shift()
              }
              const values = samples.current
              const average = values.reduce((a, b) => a + b, 0) / (values.length || 1)
              meter.current.textContent =
                '현재 ' +
                metrics.fps.toFixed(1) +
                ' fps' +
                (values.length
                  ? ' · 대화 중 평균 ' + average.toFixed(1) + ' (' + values.length + '회)'
                  : ' · 음성 응답 대기')
            }
          }}
        />
        {diagnostics && (
          <output ref={meter} className="field-meter" aria-live="off">
            렌더링 측정 대기
          </output>
        )}
      </div>
      <div className="controls">
        {playing && caption ? (
          <p className="caption" aria-live="polite">
            {caption.slice(-130)}
          </p>
        ) : !expanded && last?.from === 'aibo' ? (
          <button className="caption" onClick={toggle}>
            {last.text}
          </button>
        ) : null}
        {guest ? (
          <p className="quiet">게스트는 업무와 보드를 열람할 수 있어요.</p>
        ) : !projectId ? (
          <button className="primary" onClick={choose}>
            프로젝트를 선택해 대화 시작
          </button>
        ) : (
          <>
            {expanded && (
              <div className="conversation">
                <div className="row">
                  <b className="grow">텍스트 대화</b>
                  <button className="round" aria-label="대화 접기" onClick={toggle}>
                    <X />
                  </button>
                </div>
                <div className="history" ref={history} role="log">
                  {!lines.length && (
                    <p>지시를 입력하거나 사진, 링크 또는 ‘메모: 내용’을 보내 보드에 저장하세요.</p>
                  )}
                  {lines.map((l, i) => (
                    <div key={i} className={l.from}>
                      {l.text}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {error && <p role="alert">{error}</p>}
            {active && !recording && (
              <form
                className="compose"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!busy) void send(text)
                }}
              >
                {file && (
                  <button type="button" className="file" onClick={() => attach(undefined)}>
                    {file.name}
                    <X />
                  </button>
                )}
                {blocks.length > 0 && (
                  <button type="button" className="file" onClick={() => setBlocks([])}>
                    보드 참조 {blocks.length}개<X />
                  </button>
                )}
                <div className="row">
                  <label className="round file-select">
                    <Paperclip />
                    <input
                      type="file"
                      aria-label="사진 또는 파일 첨부"
                      disabled={busy}
                      onChange={(e) => {
                        attach(e.target.files?.[0])
                        e.target.value = ''
                        expand(true)
                      }}
                    />
                  </label>
                  <textarea
                    aria-label="아이보에게 메시지"
                    placeholder="지시, 링크 또는 메모: 내용"
                    rows={1}
                    maxLength={32768}
                    ref={field}
                    value={text}
                    disabled={busy}
                    onChange={(e) => setText(e.target.value)}
                    onFocus={() => expand(true)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault()
                        e.currentTarget.form?.requestSubmit()
                      }
                    }}
                  />
                  <button
                    className="round send"
                    aria-label="보내기"
                    disabled={busy || (!text.trim() && !file)}
                  >
                    <ArrowUp />
                  </button>
                </div>
              </form>
            )}
            <div className="voice">
              <span>
                <i />
                {recording
                  ? '듣는 중'
                  : playing
                    ? '말하는 중'
                    : busy
                      ? '처리 중'
                      : !ready
                        ? '텍스트 모드'
                        : '대기 중'}
              </span>
              {ready ? (
                <button
                  className={'speak' + (recording ? ' hot' : '')}
                  disabled={!playing && (busy || !!file || !!text)}
                  onClick={mic}
                >
                  {recording || playing ? <Square /> : <Mic />}
                  {recording ? '녹음 끝내기' : playing ? '재생 중지' : '음성 대화 시작'}
                </button>
              ) : canRecord && network === 'online' ? (
                <button
                  className="retry"
                  onClick={() => {
                    health.refresh()
                    notify('음성 서비스 연결을 확인하고 있어요.')
                  }}
                >
                  <AudioLines />
                  음성 재확인
                </button>
              ) : (
                <small>{canRecord ? '연결 대기' : '마이크 미지원'}</small>
              )}
              <button
                className="round"
                aria-pressed={expanded}
                aria-label="텍스트 대화"
                onClick={toggle}
                disabled={recording}
              >
                <MessageCircle />
              </button>
            </div>
          </>
        )}
        <button
          className="pull"
          {...pull}
          onClick={openBrief}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              openBrief()
            }
          }}
        >
          <i />
          <span>
            오늘 · 주간 브리핑 <ChevronUp />
          </span>
        </button>
      </div>
    </div>
  )
}
