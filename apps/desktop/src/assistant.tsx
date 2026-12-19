import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { scopeKey, useAreas } from './areas'
import { usePC, agentLabel, modelLabel } from './machine'
import type { Emotion } from '@aibo/protocol'
import {
  Portrait,
  enableAudio,
  instructionLabel,
  transcribe,
  useSpeech,
  type ShellProps
} from '@aibo/client'
import { ArrowUp, Eye, Image, Mic, Sparkles, Square, Volume2, X } from 'lucide-react'
import { failure, localReview, useHost, type Section, type RefChip } from './shared'

type Line = { id: string; text: string; mine?: boolean; anchorId?: string; error?: boolean }
export function useConversation(
  { client }: ShellProps,
  notify: (s: string) => void,
  selected: (project: string) => string
) {
  const [lines, set] = useState<Record<string, Line[]>>({})
  const [pending, mark] = useState<Record<string, number>>({})
  // A reply can precede its HTTP acknowledgement. Match opposite transports once,
  // preserving identical replies to independent requests in the same project.
  const recent = useRef<{ key: string; source: string; at: number }[]>([])
  function append(p: string, item: Line) {
    set((all) => ({ ...all, [p]: [...(all[p] || []).slice(-199), item] }))
  }
  function reply(p: string, text: string, source: string, anchorId?: string) {
    const key = JSON.stringify([p, anchorId, text]),
      at = Date.now()
    const list = (recent.current = recent.current.filter((r) => at - r.at < 60000))
    const i = list.findIndex((r) => r.key === key && r.source !== source)
    if (i >= 0) {
      list.splice(i, 1)
      return
    }
    list.push({ key, source, at })
    append(p, { text, anchorId, id: crypto.randomUUID() })
  }
  useEffect(
    () =>
      client.subscribe((e) => {
        if (e.type === 'aibo:reply')
          reply(scopeKey(e.projectId, e.areaId ?? 'main'), e.text, 'ws', e.anchorId)
      }),
    [client]
  )
  async function ask(project: string, text: string, ids: string[] = []) {
    if (/^\s*\d{6}\s*$/.test(text)) {
      notify('인증번호는 받은 편지함에서 입력하세요.')
      return
    }
    const area = selected(project),
      p = scopeKey(project, area)
    const adjust = (n: number) => mark((prev) => ({ ...prev, [p]: (prev[p] || 0) + n }))
    adjust(1)
    append(p, { id: crypto.randomUUID(), mine: true, text: instructionLabel(text) })
    try {
      const r = await client.instruct(project, text, ids, area === 'main' ? undefined : area)
      if (r.queued) notify('연결되면 자동으로 전송합니다.')
      else reply(p, r.text, 'http', r.anchorId)
    } catch (e) {
      append(p, { id: crypto.randomUUID(), error: true, text: failure(e) })
    } finally {
      adjust(-1)
    }
  }
  return { lines, ask, pending }
}

export function Assistant({
  section,
  sight,
  lines,
  refs,
  pending
}: {
  section?: Section
  sight: string
  lines: Line[]
  refs: RefChip[]
  pending: boolean
}) {
  const {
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
  const { current, selected } = useAreas()
  const slot = p ? scopeKey(p, selected(p)) : ''
  const prefs = pc.status?.settings
  const brain = prefs?.brain
  const [fallbackVisible, show] = useState(true)
  const visible = prefs?.portraitVisible ?? fallbackVisible
  const micReady = !localReview || !!prefs?.voicePort
  const voiceReady = micReady || /^(Windows|Piper) · /.test(character?.manifest.voice.voiceId ?? '')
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
  const [drafts, write] = useState<Record<string, string>>({})
  const text = slot ? drafts[slot] || '' : ''
  const edit = (value: string) => {
    if (slot) write((prev) => ({ ...prev, [slot]: value }))
  }
  const input = useRef<HTMLTextAreaElement>(null)
  const history = useRef<HTMLDivElement>(null)
  const name = character?.manifest.displayName || '아이보'
  const audio = useSpeech(workspace.id)
  const recorder = useRef<MediaRecorder | null>(null)
  const [voice, mode] = useState<'listening' | 'waiting' | 'off'>('off')
  const disabled = !p || !writable
  const prompt = !p
    ? '먼저 프로젝트를 선택하세요.'
    : !writable
      ? '게스트는 대화를 요청할 수 없습니다.'
      : refs.length
        ? '선택한 자료로 어떤 일을 할까요?'
        : section === 'channels'
          ? '대화를 맡기려면 메시지 메뉴에서 ‘아이보에게 위임’을 선택하세요.'
          : section === 'issues'
            ? '이슈를 열고 ‘아이보에게 위임’을 누르면 그 일을 맡길 수 있어요.'
            : section
              ? '프로젝트에 관해 궁금한 점을 물어보세요.'
              : sight === '보드'
                ? '보드의 자료를 선택하거나 바로 질문하세요.'
                : '지금 작업 중인 프로젝트에 관해 물어보세요.'
  const session = useRef(0)
  useEffect(() => {
    mode('off')
    audio.stop()
    return () => {
      session.current++
      const r = recorder.current
      recorder.current = null
      if (r) {
        r.onstop = null
        if (r.state !== 'inactive') r.stop()
        r.stream.getTracks().forEach((t) => t.stop())
      }
    }
  }, [slot, character?.id])
  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight
  }, [slot, lines.length, lines.at(-1)?.id, pending])
  const fallback = () => {
    notify('음성을 사용할 수 없어 텍스트로 전환했습니다.')
    mode('off')
    input.current?.focus()
  }
  function speak(text: string) {
    if (!character) {
      go('studio')
      return
    }
    void audio.speak({ handle: character.manifest.handle, text, emotion: 'neutral' }).catch(fallback)
  }
  async function mic() {
    if (voice === 'listening') {
      recorder.current?.stop()
      return
    }
    const version = ++session.current
    mode('waiting')
    let stream: MediaStream | undefined
    try {
      audio.stop()
      await enableAudio()
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (version !== session.current) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      const r = (recorder.current = new MediaRecorder(stream))
      const chunks: Blob[] = []
      r.ondataavailable = (e) => chunks.push(e.data)
      r.onstop = async () => {
        r.stream.getTracks().forEach((t) => t.stop())
        recorder.current = null
        mode('waiting')
        try {
          const result = await transcribe(workspace.id, new Blob(chunks, { type: r.mimeType }))
          if (version === session.current) {
            edit([input.current?.value, result].filter(Boolean).join(' '))
            mode('off')
            input.current?.focus()
          }
        } catch {
          if (version === session.current) fallback()
        }
      }
      r.start()
      mode('listening')
      window.setTimeout(() => {
        if (r.state === 'recording') r.stop()
      }, 60000)
    } catch {
      stream?.getTracks().forEach((t) => t.stop())
      if (version === session.current) fallback()
    }
  }
  function submit() {
    if (!p || !text.trim() || disabled) return
    void ask(
      p,
      text.trim(),
      refs.map((r) => r.id)
    )
    edit('')
  }
  return (
    <aside
      className="d-assistant"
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
              ? [agentLabel(brain.agent), modelLabel(brain.model)].filter(Boolean).join(' · ')
              : pc.pending
                ? '연결 확인 중…'
                : '브레인 설정'}
          </button>
        ) : (
          <small>내 아이보</small>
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
            ? projects.find((x) => x.id === p)?.name +
              (current.id === 'main' ? '' : ' · ' + current.name) +
              ' · '
            : ''}
          {sight}
        </b>
      </div>
      <div className="d-discussion" role="log" ref={history}>
        {!lines.length && <div className="d-empty">{prompt}</div>}
        {lines.map((l) => (
          <div key={l.id} className={'d-message' + (l.mine ? ' d-mine' : '')}>
            <small>{l.mine ? '나' : l.error ? '전송 실패' : name}</small>
            {l.text}
            {!l.mine && !l.error && (
              <div className="d-row">
                {l.anchorId && p && <button onClick={() => focus(p, l.anchorId)}>세션 보기</button>}
                {character && (
                  <button
                    className="d-end"
                    title="답변 듣기"
                    onClick={() => (voiceReady ? speak(l.text) : pc.open('voice'))}
                  >
                    <Volume2 />
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
        {pending && <small>답변을 기다리는 중…</small>}
      </div>
      {audio.playing && (
        <button onClick={audio.stop}>
          <Square />
          재생 정지
        </button>
      )}
      {refs.length > 0 && (
        <div className="d-context">
          <small>참조된 보드 오브젝트 · {refs.length}</small>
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
        <textarea
          ref={input}
          aria-label="아이보에게 질문"
          maxLength={32768}
          disabled={disabled}
          value={text}
          onChange={(e) => edit(e.target.value)}
          placeholder={
            voice === 'listening'
              ? '듣고 있어요…'
              : voice === 'waiting'
                ? '음성 처리 중…'
                : name + '에게 질문하기'
          }
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <div className="d-row">
          {
            <button
              title={!micReady ? '음성 설정' : voice === 'listening' ? '녹음 종료' : '음성 입력'}
              disabled={disabled || voice === 'waiting'}
              onClick={micReady ? mic : () => pc.open('voice')}
            >
              {voice === 'listening' ? <Square /> : <Mic />}
            </button>
          }
          <small>Shift + Enter 줄바꿈</small>
          <button
            className="d-end d-primary"
            disabled={!text.trim() || disabled}
            title="질문 전송"
            onClick={submit}
          >
            <ArrowUp />
          </button>
        </div>
      </div>
    </aside>
  )
}
