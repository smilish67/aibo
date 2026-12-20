import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties
} from 'react'
import { scopeKey, useAreas } from './areas'
import { maxRefs, useCompanionFiles } from './companion-files'
import { usePC, brainLabel } from './machine'
import { useGaze } from './guidance'
import { questionTargets } from './subject'
import type { AssistantLink, AssistantSubject, Emotion } from '@aibo/protocol'
import {
  Portrait,
  ReplyReceipts,
  enableAudio,
  instructionLabel,
  transcribe,
  useSpeech,
  type ShellProps
} from '@aibo/client'
import {
  ArrowUp,
  ArrowUpRight,
  Eye,
  Image,
  History,
  Mic,
  Sparkles,
  Square,
  Volume2,
  X
} from 'lucide-react'
import { failure, localReview, useHost, type Section, type RefChip, type Attempt } from './shared'

type Line = {
  id: string
  text: string
  mine?: boolean
  anchorId?: string
  error?: boolean
  retry?: { id: string; project: string; text: string; ids: string[]; subject?: AssistantSubject }
  recovery?: { reason: string; online: boolean; retry: () => void; dismiss: () => void }
  links?: AssistantLink[]
}
export function useConversation(
  { client, network, projectId }: ShellProps,
  notify: (s: string) => void,
  selected: (project: string) => string,
  begin: (id: string) => void,
  follow: (id: string, link: AssistantLink) => void
) {
  const [lines, set] = useState<Record<string, Line[]>>({})
  const [pending, mark] = useState<Record<string, number>>({})
  // Workspace-only turns must keep their original route when retried. Show them
  // above the first project's main conversation without copying them to its model.
  const [first, setFirst] = useState(projectId)
  useEffect(() => {
    setFirst((prior) => (projectId ? (prior ?? projectId) : null))
  }, [projectId])
  const failed = useSyncExternalStore(client.watch, () => client.failed)
  // A reply can precede its HTTP acknowledgement. Match opposite transports once,
  // preserving identical replies to independent requests in the same project.
  const recent = useRef(new ReplyReceipts())
  function append(p: string, item: Line) {
    set((all) => ({ ...all, [p]: [...(all[p] || []).slice(-199), item] }))
  }
  function removeFailure(p: string, id: string) {
    set((all) => ({ ...all, [p]: (all[p] ?? []).filter((l) => l.retry?.id !== id) }))
  }
  function reply(
    p: string,
    text: string,
    source: 'http' | 'ws',
    anchorId?: string,
    links?: AssistantLink[],
    requestId?: string
  ) {
    const { line, duplicate } = recent.current.receive(p, source, { requestId, text, anchorId })
    if (duplicate) {
      if (links?.length)
        set((all) => ({
          ...all,
          [p]: (all[p] ?? []).map((item) =>
            item.id === line && !item.links?.length ? { ...item, links } : item
          )
        }))
      return
    }
    if (requestId) removeFailure(p, requestId)
    append(p, { text, anchorId, links, id: line })
  }
  useEffect(
    () =>
      client.subscribe((e) => {
        if (e.type === 'aibo:reply')
          reply(
            scopeKey(e.projectId, e.areaId ?? 'main'),
            e.text,
            'ws',
            e.anchorId,
            e.links,
            e.requestId
          )
      }),
    [client]
  )
  async function ask(project: string, text: string, ids: string[] = [], attempt?: Attempt) {
    if (/^\s*\d{6}\s*$/.test(text)) {
      notify('인증번호는 받은 편지함에서 입력하세요.')
      return true
    }
    const requestId = attempt?.id ?? crypto.randomUUID()
    const retryId = attempt?.retry ? requestId : undefined
    const subject = attempt?.subject
    const area = project ? selected(project) : 'main',
      p = scopeKey(project, area)
    const recovery = retryId && failed.find((item) => item.id === retryId)
    if (recovery && (recovery.projectId !== project || (recovery.areaId ?? 'main') !== area))
      return false
    begin(requestId)
    const adjust = (n: number) => mark((prev) => ({ ...prev, [p]: (prev[p] || 0) + n }))
    adjust(1)
    if (!retryId || (recovery && !lines[p]?.some((line) => line.id === retryId)))
      append(p, { id: requestId, mine: true, text: instructionLabel(text) })
    else if (!recovery) removeFailure(p, retryId)
    try {
      const r = recovery
        ? await client.retryFailed(requestId)
        : await client.instruct(
            project,
            text,
            ids,
            area === 'main' ? undefined : area,
            requestId,
            subject
          )
      if (r.queued) notify('연결되면 자동으로 전송합니다.')
      else {
        reply(p, r.text, 'http', r.anchorId, r.links, r.id)
        if (r.reveal && r.links?.[0]) follow(requestId, r.links[0])
      }
      return true
    } catch (e) {
      // A socket echo is already an acknowledgement even if HTTP was lost.
      if (recent.current.has(p, requestId)) return true
      if (recovery) return false // The local record remains available for another explicit attempt.
      append(p, {
        id: crypto.randomUUID(),
        error: true,
        text: failure(e),
        retry: { id: requestId, project, text, ids, subject }
      })
      return false
    } finally {
      adjust(-1)
    }
  }
  // Annotate the original question, or restore it if this tab reloaded before the rejection.
  // Keep recovery independent of both the live draft and the online retry-by-text path.
  const conversation = { ...lines }
  for (const { id, projectId, areaId, prompt, blockIds, status } of failed.toReversed()) {
    const p = scopeKey(projectId, areaId ?? 'main')
    const history = conversation[p] ?? []
    const reason =
      status === 409
        ? '기존 요청과 충돌했어요. 처리 결과를 확인하세요.'
        : status === 403
          ? '이 프로젝트에 요청할 권한을 확인하세요.'
          : '전송하지 못했어요. 연결과 프로젝트를 확인하세요.'
    const item: Line = {
      id: 'failed/' + id,
      text: instructionLabel(prompt),
      error: true,
      recovery: {
        reason,
        online: network === 'online',
        retry: () => void ask(projectId, prompt, blockIds, { id, retry: true }),
        dismiss: () => {
          client.dismissFailed(id)
          set((all) => ({ ...all, [p]: (all[p] ?? []).filter((l) => l.id !== id) }))
        }
      }
    }
    conversation[p] = history.some((l) => l.id === id)
      ? history.map((l) => (l.id === id ? item : l))
      : [item, ...history]
  }
  if (first && conversation['']?.length) {
    conversation[first] = [...conversation[''], ...(conversation[first] ?? [])].slice(-200)
  }
  return {
    lines: conversation,
    first,
    ask,
    pending:
      first && pending[''] ? { ...pending, [first]: (pending[first] ?? 0) + pending[''] } : pending
  }
}

// The text and its references move together. Only an untouched, empty slot
// can receive a failed send back. Other failures remain in the conversation.
type Draft = {
  text: string
  refs: RefChip[]
  sending?: { id: string; refs: RefChip[] }
  retryId?: string
}
type Drafts = Record<string, Draft>

// The canvas and the composer write to the same per-workspace store. Only
// the composer subscribes, so typing never re-renders the editor or tabs.
export function createDraftStore() {
  let drafts: Drafts = {}
  const listeners = new Set<() => void>()
  return {
    snapshot: () => drafts,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    write(update: (current: Drafts) => Drafts) {
      const next = update(drafts)
      if (next === drafts) return
      drafts = next
      for (const listener of listeners) listener()
    }
  }
}

// Permission prompts cannot be aborted. Even a stream returned after cancellation
// belongs to this attempt and must be released without starting a recorder.
async function recordVoice(signal: AbortSignal, started: (stop: () => void) => void) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  try {
    signal.throwIfAborted()
    const recorder = new MediaRecorder(stream)
    const chunks: Blob[] = []
    let timer: number | undefined
    let finished = false
    const listeners = new AbortController()
    const options = { signal: listeners.signal }
    try {
      return await new Promise<Blob>((resolve, reject) => {
        const interrupt = () => reject(Error('recording_interrupted'))
        const finish = () => {
          if (finished) return
          if (recorder.state !== 'recording') return interrupt()
          finished = true
          recorder.stop()
        }
        signal.addEventListener('abort', interrupt, options)
        for (const track of stream.getTracks()) {
          track.addEventListener('mute', interrupt, options)
          track.addEventListener('ended', interrupt, options)
        }
        recorder.ondataavailable = (e) => chunks.push(e.data)
        recorder.onerror = recorder.onpause = interrupt
        recorder.onstop = () => {
          // A lost microphone can still supply a valid partial clip. Only the
          // user's explicit stop or the time limit may submit audio.
          if (
            !finished ||
            !stream.active ||
            stream.getTracks().some((t) => t.muted || t.readyState === 'ended')
          )
            return interrupt()
          resolve(new Blob(chunks, { type: recorder.mimeType }))
        }
        recorder.start()
        timer = window.setTimeout(finish, 60000)
        started(finish)
      })
    } finally {
      clearTimeout(timer)
      listeners.abort()
      recorder.ondataavailable = recorder.onerror = recorder.onpause = recorder.onstop = null
      if (recorder.state !== 'inactive') recorder.stop()
    }
  } finally {
    stream.getTracks().forEach((track) => track.stop())
  }
}

const voiceStatus = {
  off: '',
  checking: '음성 서버 연결 확인 중…',
  permission: '마이크 권한 확인 중…',
  listening: '듣고 있어요. 한 번 더 누르면 받아씁니다.',
  waiting: '받아쓰는 중…'
}

export function Assistant({
  section,
  sight,
  lines,
  draftStore,
  visit,
  settings,
  first,
  pending
}: {
  section?: Section
  sight: string
  lines: Line[]
  draftStore: ReturnType<typeof createDraftStore>
  visit: (link: AssistantLink) => void
  settings?: Extract<AssistantLink, { kind: 'settings' }>
  first: string | null
  pending: boolean
}) {
  const {
    client,
    root,
    workspace,
    character,
    projectId: p,
    projects,
    chooseRefs,
    focus,
    ask,
    writable,
    notify,
    go
  } = useHost()
  const pc = usePC()
  const lookAt = useGaze()
  const [expanded, expand] = useState(false)
  useEffect(() => {
    if (!settings) return
    if (localReview) pc.open(settings.page)
    else go('studio')
  }, [settings])
  const { list, selected } = useAreas()
  const area = p ? selected(p) : 'main'
  const areaName = p && area !== 'main' ? list(p).find((item) => item.id === area)?.name : undefined
  const slot = p ? scopeKey(p, area) : ''
  const prefs = pc.status?.settings
  const brain = prefs?.brain
  const [fallbackVisible, show] = useState(true)
  const visible = prefs?.portraitVisible ?? fallbackVisible
  const serverConfigured = !localReview || !!prefs?.voicePort
  const canPlay = serverConfigured || /^(Windows|Piper) · /.test(character?.manifest.voice.voiceId ?? '')
  const [emotion, express] = useState<Emotion>('neutral')
  const last = lines.at(-1)
  useEffect(() => {
    if (!last || last.mine) return
    express(last.error ? 'apologetic' : 'happy')
    const id = setTimeout(() => express('neutral'), 2500)
    return () => {
      clearTimeout(id)
      express('neutral')
    }
  }, [last?.id])
  const toggle = () => {
    if (prefs) void pc.save({ ...prefs, portraitVisible: !visible }).catch((e) => notify(failure(e)))
    else show(!visible)
  }
  const { write, subscribe, snapshot } = draftStore
  const drafts = useSyncExternalStore(subscribe, snapshot)
  const draft = drafts[slot]
  const text = draft?.text ?? ''
  const refs = draft?.refs ?? []
  const viewed = useRef<{ slot: string; anchor: string } | undefined>(undefined)
  const edit = (value: string) => {
    write((prev) => ({ ...prev, [slot]: { text: value, refs: prev[slot]?.refs ?? [] } }))
  }
  const input = useRef<HTMLTextAreaElement>(null)
  const files = useCompanionFiles(slot, refs, input, () => {
    // The upload may finish after a rejection. Reserve the next draft on drop.
    write((all) => {
      const before = all[slot]
      if (!before?.sending && !before?.retryId) return all
      return { ...all, [slot]: { text: before.text, refs: before.refs } }
    })
  })
  // A failed workspace request may arrive after the first project was created.
  const opening = drafts['']
  useEffect(() => {
    if (!first || !opening?.text) return
    write((prev) => {
      if (prev[''] !== opening) return prev
      return { ...prev, [first]: prev[first] ?? opening, '': { text: '', refs: [] } }
    })
  }, [first, opening, write])
  const history = useRef<HTMLDivElement>(null)
  const name = character?.manifest.displayName || '아이보'
  const audio = useSpeech(workspace.id)
  const capture = useRef<{ controller: AbortController; stop?: () => void } | null>(null)
  const [voice, mode] = useState<keyof typeof voiceStatus>('off')
  const [voiceError, warn] = useState('')
  const disabled = !writable
  const prompt = !writable
    ? '게스트는 대화를 요청할 수 없습니다.'
    : refs.length
      ? '이 자료에서 무엇을 살펴볼까요?'
      : !p
        ? '무슨 일을 시작할까요?'
        : section === 'channels'
          ? '이 대화에서 함께 볼 내용을 알려 주세요.'
          : section === 'issues'
            ? '어떤 일을 맡길까요?'
            : '무엇부터 같이 할까요?'
  const activity =
    voice === 'listening'
      ? 'listening'
      : audio.playing
        ? 'speaking'
        : lookAt
          ? 'guiding'
          : pending || voice !== 'off'
            ? 'thinking'
            : emotion === 'happy'
              ? 'reporting'
              : 'idle'
  const stage = visible && !!character && !expanded
  const conversation = stage && last ? [last] : lines
  useEffect(() => {
    expand(false)
  }, [slot])
  useLayoutEffect(() => audio.stop, [slot, workspace.id, character?.id, audio.stop])
  // An OS permission prompt can resolve long after the window was hidden.
  // Invalidate this attempt at the transition, even if the window is restored immediately.
  useLayoutEffect(() => {
    const suspend = () => {
      audio.stop()
      if (!capture.current) return
      capture.current.controller.abort()
      capture.current = null
      mode('off')
      warn('받아쓰기를 중단했어요. 다시 시작하려면 마이크를 누르세요.')
    }
    const onVisibility = () => {
      if (document.hidden) suspend()
    }
    const privateInput = (event: FocusEvent) => {
      if (event.target instanceof HTMLInputElement && event.target.type === 'password') suspend()
    }
    const unwatch = client.watch(() => {
      if (client.state !== 'online') suspend()
    })
    document.addEventListener('focusin', privateInput)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', suspend)
    window.addEventListener('offline', suspend)
    return () => {
      unwatch()
      document.removeEventListener('focusin', privateInput)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', suspend)
      window.removeEventListener('offline', suspend)
    }
  }, [client, audio.stop])
  // Draft identity also changes on send, undo and retyping the same text.
  useLayoutEffect(() => {
    mode('off')
    warn('')
    return () => {
      capture.current?.controller.abort()
      capture.current = null
    }
  }, [slot, workspace.id, character?.id, prefs?.voicePort, writable, draft])
  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight
  }, [slot, lines.length, lines.at(-1)?.id, pending, expanded])
  function speak(text: string) {
    if (!character) {
      go('studio')
      return
    }
    warn('')
    void audio.speak({ handle: character.manifest.handle, text, emotion: 'neutral' }).catch(() => {
      // useSpeech suppresses aborted playback. A playback error must never
      // reset dictation or move focus away from a newer draft.
      if (!capture.current && snapshot()[slot] === draft)
        warn('재생할 수 없어요. 목소리 설정과 연결을 확인하세요.')
    })
  }
  async function mic() {
    if (capture.current) {
      if (voice === 'listening') capture.current.stop?.()
      else {
        capture.current.controller.abort()
        capture.current = null
        mode('off')
        input.current?.focus()
      }
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    capture.current = { controller }
    audio.stop()
    // Unlock playback in the user gesture. Dictation only needs the offline decoder.
    void enableAudio().catch(() => {})
    warn('')
    mode('checking')
    const reconnect = localReview
      ? '아이보 설정에서 음성 서버 연결과 포트를 확인하세요.'
      : '음성 서버 연결을 확인한 뒤 다시 시도하세요.'
    let guidance = reconnect
    try {
      const health = await client.request<{ workerReady: boolean; workerSttReady?: boolean }>(
        root + '/voice/health',
        {
          signal: AbortSignal.any([signal, AbortSignal.timeout(6000)])
        }
      )
      signal.throwIfAborted()
      if ((health.workerSttReady ?? health.workerReady) !== true) throw Error('stt_unavailable')
      guidance = '마이크 연결과 녹음 권한을 확인한 뒤 다시 시도하세요.'
      mode('permission')
      const recording = await recordVoice(signal, (stop) => {
        capture.current = { controller, stop }
        mode('listening')
      })
      signal.throwIfAborted()
      mode('waiting')
      guidance = reconnect
      const result = (await transcribe(workspace.id, recording, signal)).trim()
      if (signal.aborted || snapshot()[slot] !== draft || !input.current) return
      const next = [text, result].filter(Boolean).join(' ')
      if (!result) warn('말소리를 인식하지 못했어요. 다시 말씀해 주세요.')
      else if (next.length > input.current.maxLength) warn('입력할 수 있는 글자 수를 초과했어요.')
      else edit(next)
      input.current?.focus()
    } catch {
      if (signal.aborted || snapshot()[slot] !== draft) return
      warn(guidance)
      input.current?.focus()
    } finally {
      if (!signal.aborted) {
        capture.current = null
        mode('off')
      }
    }
  }
  function submit(previous?: Line['retry']) {
    const retry =
      previous ??
      (draft?.retryId ? lines.findLast((l) => l.retry?.id === draft.retryId)?.retry : undefined)
    const body = retry?.text ?? text.trim()
    if (!body || disabled || (!previous && files.pending)) return
    const target = viewed.current
    const { subject, ids } =
      retry ??
      questionTargets(body, section, refs, target?.slot === slot ? target.anchor : undefined, !!p)
    if (ids.length > maxRefs) {
      notify(`열린 자료를 포함해 ${maxRefs}개까지 한 번에 보낼 수 있어요.`)
      return
    }
    const id = retry?.id ?? crypto.randomUUID()
    // Retrying an older turn must leave a later question untouched, even if
    // its wording or file names happen to be identical.
    const ownsDraft = !previous || draft?.retryId === previous.id
    if (!retry) viewed.current = undefined
    if (ownsDraft) {
      const attached = refs.filter((r) => ids.includes(r.id))
      write((all) => ({
        ...all,
        [slot]: {
          text: '',
          refs: refs.filter((r) => !attached.includes(r)),
          sending: { id, refs: attached }
        }
      }))
    }
    void ask(retry?.project ?? p ?? '', body, ids, { id, retry: !!retry, subject }).then((ok) => {
      if (!ownsDraft) return
      write((all) => {
        const live = all[slot]
        if (live?.sending?.id !== id) return all
        const next: Draft = ok
          ? { text: '', refs: live.refs }
          : { text: instructionLabel(body), refs, retryId: id }
        return { ...all, [slot]: next }
      })
    })
  }
  return (
    <aside
      {...files.panel}
      className="d-assistant"
      data-activity={activity}
      data-expanded={expanded}
      data-companion={stage}
      style={{ '--pc-portrait': (prefs?.portraitHeight ?? 340) + 'px' } as CSSProperties}
      aria-label="아이보 비서"
      data-testid="right-amadeus-panel"
    >
      <div className="d-row d-toolbar">
        <Sparkles />
        <strong>{name}</strong>
        {localReview ? (
          <button className="pc-model d-truncate" title="아이보의 브레인 설정" onClick={() => pc.open()}>
            {brain && brain.agent !== 'off'
              ? brainLabel(pc.status)
              : pc.pending
                ? '연결 확인 중…'
                : '브레인 설정'}
          </button>
        ) : (
          <small>내 아이보</small>
        )}
        {visible && character && lines.length > 0 && (
          <button
            className="d-transcript"
            aria-label={expanded ? '대화 접기' : '대화 기록 보기'}
            title={expanded ? '대화 접기' : '대화 기록 보기'}
            aria-pressed={expanded}
            onClick={() => expand(!expanded)}
          >
            <History />
          </button>
        )}
        <button title="포트레이트 전환" aria-pressed={visible} className="d-end" onClick={toggle}>
          <Image />
        </button>
      </div>
      {visible &&
        (character ? (
          <Portrait
            workspaceId={workspace.id}
            character={character}
            crop={prefs?.portraitCrop ?? 'bust'}
            frame={audio.frame}
            lookAt={lookAt}
            activity={activity}
            emotion={pending ? 'thinking' : voice === 'listening' ? 'alert' : emotion}
            className="d-portrait"
          />
        ) : (
          <div className="d-portrait">
            <Sparkles />
            <button onClick={() => go('studio')}>캐릭터 선택</button>
          </div>
        ))}
      <div className="d-sight">
        <Eye />
        함께 보는 화면{' '}
        <b className="d-truncate">
          {p
            ? (projects.find((x) => x.id === p)?.name ?? '프로젝트') +
              (areaName ? ' · ' + areaName : '') +
              ' · '
            : ''}
          {sight}
        </b>
      </div>
      <div className="d-discussion" role="log" ref={history}>
        {!lines.length && <div className="d-empty">{prompt}</div>}
        {conversation.map((l) => (
          <div key={l.id} className={'d-message' + (l.mine ? ' d-mine' : '')}>
            <small>{l.mine ? '나' : l.error ? '전송 실패' : name}</small>
            <div className="d-spoken">{l.text}</div>
            {l.recovery && (
              <>
                <div>{l.recovery.reason}</div>
                <button
                  type="button"
                  disabled={pending || disabled || !l.recovery.online}
                  onClick={l.recovery.retry}
                >
                  다시 보내기
                </button>
                <button type="button" disabled={pending} onClick={l.recovery.dismiss}>
                  닫기
                </button>
              </>
            )}
            {l.retry && (
              <button type="button" disabled={pending || disabled} onClick={() => submit(l.retry)}>
                다시 보내기
              </button>
            )}
            {!!l.links?.length && (
              <div className="d-assistant-results">
                {l.links.map((link, index) => (
                  <button
                    key={index}
                    title={link.label}
                    data-result={link.kind}
                    onClick={() => visit(link)}
                  >
                    <span className="d-truncate">{link.label}</span>
                    <ArrowUpRight aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
            {!l.mine && !l.error && (
              <div className="d-row">
                {l.anchorId && p && (
                  <button
                    onClick={() => {
                      viewed.current = { slot, anchor: l.anchorId! }
                      focus(p, l.anchorId)
                    }}
                  >
                    세션 보기
                  </button>
                )}
                {character && (
                  <button
                    className="d-end"
                    title="답변 듣기"
                    disabled={voice !== 'off'}
                    onClick={() => (canPlay ? speak(l.text) : pc.open('voice'))}
                  >
                    <Volume2 />
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
        {pending && <small role="status">확인하고 있어요…</small>}
      </div>
      {audio.playing && (
        <button onClick={audio.stop}>
          <Square />
          재생 정지
        </button>
      )}
      {(refs.length > 0 || files.pending) && (
        <div className="d-context" aria-live="polite">
          {files.rows}
          {refs.length > 0 && <small>참조된 보드 오브젝트 · {refs.length}</small>}
          {refs.map((r) => (
            <span key={r.id}>
              <button onClick={() => focus(p!, r.id)} className="d-truncate">
                {r.title}
              </button>
              <button
                aria-label={r.title + ' 참조 해제'}
                onClick={() =>
                  chooseRefs(
                    p!,
                    refs.filter((t) => t.id !== r.id)
                  )
                }
              >
                <X />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="d-compose">
        {(voiceError || voiceStatus[voice]) && (
          <div className="d-voice-status" role="status">
            {voiceError || voiceStatus[voice]}
          </div>
        )}
        <textarea
          ref={input}
          aria-label="아이보에게 질문"
          data-aibo-composer=""
          maxLength={32768}
          disabled={disabled}
          value={text}
          onChange={(e) => edit(e.target.value)}
          placeholder={name + '에게 질문하기'}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <div className="d-row">
          {files.button}
          <button
            title={
              !serverConfigured
                ? '음성 설정'
                : voice === 'listening'
                  ? '녹음 종료'
                  : voice === 'off'
                    ? '음성 입력'
                    : '음성 입력 취소'
            }
            disabled={disabled}
            onClick={serverConfigured ? mic : () => pc.open('voice')}
          >
            {voice === 'off' ? <Mic /> : voice === 'listening' ? <Square /> : <X />}
          </button>
          <small>Shift + Enter 줄바꿈</small>
          <button
            className="d-end d-primary"
            disabled={!text.trim() || disabled || files.pending}
            title="질문 전송"
            onClick={() => submit()}
          >
            <ArrowUp />
          </button>
        </div>
      </div>
    </aside>
  )
}
