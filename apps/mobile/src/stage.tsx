import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  enableAudio,
  instructionLabel,
  workspacePath,
  projectPath,
  post,
  Portrait,
  transcribe,
  useSpeech
} from '@aibo/client'
import { Outcome, type Destination } from './outcome'
import { ArrowUp, AudioLines, ChevronUp, MessageCircle, Mic, Paperclip, Square, X } from 'lucide-react'
import { useData, useMobile, usePull, message, safeLink } from './common'

type OpeningRequest = { id: string; prompt: string; body: string; reason: string }
export type Draft = {
  openingRequests?: OpeningRequest[]
  text?: string
  blocks?: string[]
  file?: File
  expanded?: boolean
  focus?: boolean
  busy?: boolean
  error?: string
}
export type Reply = {
  id?: string
  requestId?: string
  text: string
  anchorId?: string
  projectId: string
  links?: readonly Destination[]
}
export type Line = { receipt?: string; from: 'me' | 'aibo'; text: string; links?: Reply['links'] }
type Props = {
  covered: boolean
  lines: Line[]
  line: (from: Line['from'], text: string, links?: Line['links']) => (() => void) | undefined
  draft: Draft
  update: (patch: Partial<Draft>) => void
  begin: () => string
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

type VoiceHealth = { ready: boolean; workerReady?: boolean; workerSttReady?: boolean }
type VoiceAttempt = { controller: AbortController; finish?: () => void }

async function recordAudio(stream: MediaStream, attempt: VoiceAttempt, started: () => void) {
  const { signal } = attempt.controller
  const recorder = new MediaRecorder(stream)
  const chunks: Blob[] = []
  let timer: number | undefined
  let finished = false
  const listeners = new AbortController()
  const options = { signal: listeners.signal }
  try {
    return await new Promise<Blob>((resolve, reject) => {
      const interrupt = () => reject(Error('recording_interrupted'))
      signal.addEventListener('abort', interrupt, options)
      for (const track of stream.getTracks()) {
        track.addEventListener('ended', interrupt, options)
        track.addEventListener('mute', interrupt, options)
      }
      recorder.addEventListener('error', interrupt, options)
      recorder.addEventListener('pause', interrupt, options)
      recorder.addEventListener(
        'dataavailable',
        (e) => {
          if (e.data.size) chunks.push(e.data)
        },
        options
      )
      recorder.addEventListener(
        'stop',
        () => {
          // A device loss can stop the recorder with a perfectly valid partial clip.
          if (
            !finished ||
            !stream.active ||
            stream.getTracks().some((t) => t.muted || t.readyState === 'ended')
          )
            return interrupt()
          resolve(new Blob(chunks, { type: recorder.mimeType }))
        },
        options
      )
      recorder.start()
      attempt.finish = () => {
        if (finished) return
        if (recorder.state !== 'recording') return interrupt()
        finished = true
        recorder.stop()
      }
      timer = window.setTimeout(attempt.finish, 60000)
      started()
    })
  } finally {
    clearTimeout(timer)
    listeners.abort()
    attempt.finish = undefined
    if (recorder.state !== 'inactive') recorder.stop()
  }
}

export function Stage({ covered, lines, line, draft, update, begin, hold, receive }: Props) {
  const { workspace, projectId, character, choose, client, network, notify, openBrief } = useMobile()
  const health = useData<VoiceHealth>(workspacePath(workspace.id) + '/voice/health', [], 20000)
  const { playing, stop, speak, frame, caption } = useSpeech(workspace.id)
  const { text = '', blocks = [], file, expanded = false, error } = draft
  const expand = (expanded: boolean) => update({ expanded })
  const show = (error: string) => update({ error })
  const stage = useRef<HTMLDivElement>(null)
  // Opt-in field test. Only visible renderer samples, never sent to the server.
  const meter = useRef<HTMLOutputElement>(null)
  const samples = useRef<number[]>([])
  const diagnostics = new URLSearchParams(location.search).get('field') === '1'
  const [phase, setPhase] = useState<'idle' | 'waiting' | 'recording'>('idle')
  const busy = phase === 'waiting' || draft.busy
  const recording = phase === 'recording'
  const cancellable = phase === 'waiting' && !draft.busy
  const [voiceFailure, fail] = useState(false)
  const voiceAttempt = useRef<VoiceAttempt | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const history = useRef<HTMLDivElement>(null)
  const pull = usePull('up', openBrief)
  const guest = workspace.role === 'guest'
  const failures = useSyncExternalStore(client.watch, () => client.failed).filter(
    (item) => item.projectId === projectId && (!item.areaId || item.areaId === 'main')
  )
  const [retrying, retry] = useState<string>()
  async function resend(id: string) {
    if (retrying || !projectId) return
    retry(id)
    try {
      const result = await client.retryFailed(id)
      receive({ ...result, projectId })
    } catch (e) {
      notify(message(e))
    } finally {
      retry(undefined)
    }
  }
  // The server may have created our first project before its reply was lost.
  // Replay the exact workspace request, never a fresh project instruction.
  const openings = draft.openingRequests ?? []
  const problemCount = openings.length + failures.length
  const without = (item: OpeningRequest) => openings.filter((r) => r.id !== item.id)
  const resolveOpening = (item: OpeningRequest) =>
    update({
      openingRequests: without(item),
      ...(!file && !blocks.length && text.trim() === item.prompt ? { text: '' } : {})
    })
  async function retryOpening(item: OpeningRequest) {
    if (busy || retrying) return
    retry(item.id)
    update({ busy: true })
    try {
      const result = await client.instruct('', item.body, [], undefined, item.id)
      if (result.queued) return
      line('me', item.prompt)
      receive({ ...result, projectId: projectId ?? '' })
      resolveOpening(item)
    } catch (e) {
      update({
        openingRequests: openings.map((r) => (r.id === item.id ? { ...r, reason: message(e) } : r))
      })
    } finally {
      retry(undefined)
      update({ busy: false })
    }
  }
  const canRecord = typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
  const { workerSttReady, workerReady, ready } = health.data ?? {}
  const micReady = (workerSttReady ?? workerReady ?? ready) && network === 'online' && canRecord
  const playbackReady = useRef(false)
  const fallback =
    !!health.error || (!micReady && !!health.data) || network === 'offline' || voiceFailure
  const active = expanded || fallback

  useEffect(() => {
    if (!draft.focus) return
    update({ focus: false })
    field.current?.focus()
  }, [draft.focus])
  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight
  }, [lines, expanded, problemCount])
  function cancelRecording() {
    const attempt = voiceAttempt.current
    if (!attempt) return
    voiceAttempt.current = null
    attempt.controller.abort()
    setPhase('idle')
  }
  // Edits take priority over a pending transcript, even if the text later changes back.
  useLayoutEffect(() => cancelRecording, [client, projectId, micReady, guest, text, file, draft.blocks])
  useLayoutEffect(() => {
    // Synthesis can become unavailable while we wait for an answer.
    playbackReady.current = !!ready && network === 'online'
    if (!playbackReady.current) stop()
  }, [ready, network, stop])
  useLayoutEffect(() => {
    if (covered) {
      // Never keep the microphone live behind a private approval or code field.
      cancelRecording()
      stop()
    }
  }, [covered, stop])
  useEffect(() => {
    function suspend() {
      cancelRecording()
      stop()
    }
    function hide() {
      if (document.hidden) suspend()
    }
    // Observe the disconnect itself, even if React batches it with the reconnect.
    const unwatch = client.watch(() => {
      if (client.state !== 'online') suspend()
    })
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', suspend)
    return () => {
      unwatch()
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', suspend)
    }
  }, [client, stop])
  async function mic() {
    if (playing) {
      stop()
      return
    }
    if (voiceAttempt.current) {
      if (cancellable) cancelRecording()
      else voiceAttempt.current.finish?.()
      return
    }
    if (covered || !micReady || busy || document.hidden || client.state !== 'online') return
    const attempt: VoiceAttempt = { controller: new AbortController() }
    voiceAttempt.current = attempt
    const { signal } = attempt.controller
    show('')
    setPhase('waiting')
    let failure = '마이크 권한과 음성 연결을 확인하세요.'
    try {
      if (playbackReady.current) await enableAudio()
      if (signal.aborted) return
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      let audio: Blob
      try {
        if (signal.aborted || document.hidden || client.state !== 'online') return
        failure = '녹음할 수 없어 텍스트로 전환했어요.'
        audio = await recordAudio(stream, attempt, () => {
          setPhase('recording')
          fail(false)
          expand(false)
        })
      } finally {
        // getUserMedia itself cannot be aborted and may resolve after a retry.
        stream.getTracks().forEach((track) => track.stop())
      }
      if (signal.aborted) return
      setPhase('waiting')
      failure = '음성을 인식할 수 없어요. 텍스트로 입력해 주세요.'
      const spoken = (await transcribe(workspace.id, audio, signal)).trim()
      if (signal.aborted || document.hidden || client.state !== 'online') return
      if (!spoken) throw Error()
      if (text.trim() || file) {
        const combined = text + (text && !/\s$/.test(text) ? ' ' : '') + spoken
        if (combined.length > 32768) {
          update({
            expanded: true,
            error: '입력 한도를 넘어 받아쓰기를 추가하지 못했어요. 문장을 줄여 주세요.'
          })
          return
        }
        update({ text: combined, expanded: true, focus: true, error: '' })
        return
      }
      await send(spoken, signal)
    } catch {
      if (signal.aborted) return
      fail(true)
      show(failure)
    } finally {
      if (voiceAttempt.current === attempt) {
        voiceAttempt.current = null
        setPhase('idle')
      }
    }
  }
  async function send(raw: string, voice?: AbortSignal) {
    const prompt = raw.trim()
    if (!projectId && file) {
      choose()
      return
    }
    if (!prompt && !file) return
    if (!voice) stop()
    const prior = !file && !blocks.length && openings.find((item) => item.prompt === prompt)
    if (prior) return retryOpening(prior)
    if (
      /(?:^|\D)\d{6}(?!\d)/.test(prompt) &&
      (/인증|코드|otp|2fa/i.test(prompt) || /^\d{6}$/.test(prompt))
    ) {
      update({ text: '' })
      show('인증 코드는 브리핑의 인증 요청에서만 입력하세요.')
      return
    }
    const root = projectId ? projectPath(workspace.id, projectId) : ''
    update({ busy: true, error: '' })
    const note = prompt.match(/^(?:메모|보드에 메모|노트)(?:\s*[:：]\s*|\s+)([\s\S]+)/)?.[1]
    const link = !/\s/.test(prompt) && safeLink(prompt)
    // Play the reply for this HTTP turn, not the next WS event (which could
    // belong to another device). Keep the stage mounted until playback ends.
    const release = voice ? hold(projectId ?? '') : undefined
    async function readAnswer(body: string) {
      if (!voice || !character || !playbackReady.current || voice.aborted) return
      try {
        await speak({ handle: character.manifest.handle, text: body, emotion: 'neutral' })
      } catch {
        fail(true)
        show('음성을 재생할 수 없어 텍스트로 전환했어요.')
      }
    }
    let opening: Omit<OpeningRequest, 'reason'> | undefined
    let undo: (() => void) | undefined
    try {
      if (projectId && (file || ((note || link) && client.state === 'online'))) {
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
        const saved = await client.request<{ id: string }>(
          root + '/board',
          post({ cardType: 'material', payload })
        )
        line('me', file?.name ?? prompt)
        line('aibo', '프로젝트 보드에 저장했어요.', [
          { kind: 'board', projectId, id: saved.id, label: '저장한 자료 보기' }
        ])
        notify('보드에 저장했어요.')
        await readAnswer('프로젝트 보드에 저장했어요.')
      } else {
        undo = line('me', prompt)
        const id = begin()
        const body = note ? '메모: ' + note : prompt
        if (!projectId) opening = { id, prompt, body }
        const result = await client.instruct(
          projectId ?? '',
          body,
          note || link ? [] : blocks,
          undefined,
          id
        )
        if (result.queued) {
          line('aibo', '연결되면 자동으로 보낼게요.')
        } else {
          receive({ ...result, projectId: projectId ?? '' })
          await readAnswer(result.text)
        }
      }
      update({ text: '', file: undefined, blocks: undefined })
    } catch (e) {
      undo?.()
      if (opening) {
        update({
          text: prompt,
          expanded: true,
          openingRequests: [...openings.slice(-39), { ...opening, reason: message(e) }]
        })
      } else update({ error: message(e), text: prompt, expanded: true })
    } finally {
      release?.()
      update({ busy: false })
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
        if (e.key === 'Escape' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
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
        ) : !expanded && !guest && problemCount ? (
          <button className="caption" onClick={toggle}>
            보내지 못한 요청 {problemCount}개 보기
          </button>
        ) : !expanded && last?.from === 'aibo' ? (
          <button className="caption" onClick={toggle}>
            {last.text}
          </button>
        ) : null}
        {guest ? (
          <p className="quiet">게스트는 업무와 보드를 열람할 수 있어요.</p>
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
                  {!lines.length && !problemCount && (
                    <p>
                      {projectId
                        ? '지시를 입력하거나 사진, 링크 또는 ‘메모: 내용’을 보내 보드에 저장하세요.'
                        : '프로젝트나 채널 만들기를 부탁해 보세요.'}
                    </p>
                  )}
                  {lines.map((l, i) => (
                    <div key={i} className={l.from}>
                      <span>{l.text}</span>
                      {Array.isArray(l.links) &&
                        l.links.map((link, index) => <Outcome key={index} link={link} />)}
                    </div>
                  ))}
                  {openings.map((item) => (
                    <div className="failed-instruction" key={item.id}>
                      <strong>워크스페이스 요청 결과를 확인할 수 없어요.</strong>
                      <p>{instructionLabel(item.prompt)}</p>
                      <small>{item.reason}</small>
                      <button
                        type="button"
                        className="soft"
                        onClick={() => void retryOpening(item)}
                        disabled={network !== 'online' || !!retrying || !!busy}
                      >
                        {retrying === item.id ? '전송 중' : '다시 보내기'}
                      </button>
                      <button
                        type="button"
                        className="soft"
                        onClick={() => resolveOpening(item)}
                        disabled={!!retrying || !!busy}
                      >
                        목록에서 지우기
                      </button>
                    </div>
                  ))}
                  {failures.map((item) => (
                    <div className="failed-instruction" key={item.id}>
                      <strong>
                        {item.status === 403
                          ? '권한 확인 필요'
                          : item.status === 409
                            ? '기존 요청과 충돌했어요'
                            : '전송하지 못했어요'}
                      </strong>
                      <p>{instructionLabel(item.prompt)}</p>
                      <button
                        type="button"
                        className="soft"
                        onClick={() => void resend(item.id)}
                        disabled={network !== 'online' || !!retrying}
                      >
                        {retrying === item.id ? '전송 중' : '다시 보내기'}
                      </button>
                      <button
                        type="button"
                        className="soft"
                        onClick={() => client.dismissFailed(item.id)}
                        disabled={!!retrying}
                      >
                        목록에서 지우기
                      </button>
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
                  <button
                    type="button"
                    className="file"
                    disabled={draft.busy}
                    onClick={() => update({ file: undefined })}
                  >
                    {file.name}
                    <X />
                  </button>
                )}
                {blocks.length > 0 && (
                  <button
                    type="button"
                    className="file"
                    disabled={draft.busy}
                    onClick={() => update({ blocks: undefined })}
                  >
                    보드 참조 {blocks.length}개<X />
                  </button>
                )}
                <div className="row">
                  {projectId && (
                    <label className="round file-select">
                      <Paperclip />
                      <input
                        type="file"
                        aria-label="사진 또는 파일 첨부"
                        disabled={draft.busy}
                        onChange={(e) => {
                          update({ file: e.target.files?.[0] })
                          e.target.value = ''
                          expand(true)
                        }}
                      />
                    </label>
                  )}
                  <textarea
                    aria-label="아이보에게 메시지"
                    placeholder={projectId ? '지시, 링크 또는 메모: 내용' : '아이보에게 메시지'}
                    rows={1}
                    maxLength={32768}
                    ref={field}
                    value={text}
                    disabled={draft.busy}
                    onChange={(e) => update({ text: e.target.value })}
                    onFocus={() => expand(true)}
                    onKeyDown={(e) => {
                      if (
                        e.key === 'Enter' &&
                        !e.shiftKey &&
                        !e.nativeEvent.isComposing &&
                        e.keyCode !== 229
                      ) {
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
                      : !micReady
                        ? '텍스트 모드'
                        : '대기 중'}
              </span>
              {micReady || playing ? (
                <button
                  className={'speak' + (recording ? ' hot' : '')}
                  disabled={!playing && !recording && !!draft.busy}
                  onClick={mic}
                >
                  {recording || playing ? <Square /> : cancellable ? <X /> : <Mic />}
                  {cancellable
                    ? '음성 입력 취소'
                    : recording
                      ? '녹음 끝내기'
                      : playing
                        ? '재생 중지'
                        : text.trim() || file
                          ? '이어서 받아쓰기'
                          : '음성 대화 시작'}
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
