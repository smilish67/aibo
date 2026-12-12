import '@fontsource-variable/manrope'
import '@fontsource-variable/noto-sans-kr'
import './base.css'
import { speechLine } from '../../shared/speech'
import {
  Component,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { createRoot } from 'react-dom/client'
import { FolderInput, LoaderCircle, X } from 'lucide-react'
import type { Snapshot, View, Mood, FileRef } from '../../shared/domain'
import type { RoomFile } from '../../shared/workroom'
import {
  Context,
  ipc,
  useClock,
  useEvents,
  fileRef,
  errorText,
  type Target,
  type Notify,
  type Route,
  type Sheet,
  type Insertion,
  type AppController
} from './app'
import { useCompanionVoice, useSpeaker } from './voice'
import { Companion, Desktop } from './Desktop'
import { Modals } from './Modals'
import { hasNativeFileDragTypes } from '../../shared/file-import/native-file-drop'

const small = window.aibo.mode === 'companion'
document.documentElement.dataset.mode = window.aibo.mode
document.documentElement.dataset.platform = window.aibo.platform
type Toast = { text: string; action?: Parameters<Notify>[1] }
function usePreference(query: string) {
  const [active, set] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const m = matchMedia(query)
    const handler = () => set(m.matches)
    m.addEventListener('change', handler)
    return () => m.removeEventListener('change', handler)
  }, [query])
  return active
}
function App() {
  const [state, setState] = useState<Snapshot>()
  const [error, setError] = useState('')
  const [panel, showPanel] = useState(false)
  const [composerVersion, updateComposer] = useState(0)
  const togglePanel = useCallback(() => showPanel((v) => !v), [])
  const [route, setRoute] = useState<Route>({ view: 'chat', seq: 0 })
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [toast, setToast] = useState<Toast>()
  const [dragging, setDragging] = useState(false)
  const [listening, listen] = useState(false)
  const [gesture, setGesture] = useState<{ mood: Mood; note: string; key: number }>()
  const insertion = useRef<Insertion | null>(null)
  const request = useRef(0),
    feedback = useRef(0),
    hide = useRef(0)
  const now = useClock(10000)
  const osDark = usePreference('(prefers-color-scheme:dark)'),
    osReduced = usePreference('(prefers-reduced-motion: reduce)')
  const dark = state?.settings.theme === 'system' ? osDark : state?.settings.theme === 'dark'
  const motion =
    state?.settings.motion === 'system' ? !osReduced : state?.settings.motion === 'full'
  const who = state?.profiles.find((p) => p.id === state.active)
  const active = state?.chats.find((c) => c.id === state.activeChat)
  const notify = useCallback<Notify>((text, action) => {
    setToast({ text, action })
    window.clearTimeout(hide.current)
    hide.current = window.setTimeout(() => setToast(undefined), action ? 8000 : 4800)
  }, [])
  const { speak, stop, speaking: playing, level } = useSpeaker(who?.voice, notify)
  const speaking = useCompanionVoice(!!state?.companion, who?.id, active?.id, playing, level)
  const voiceChat = useRef<string | null>(null)
  const silentReply = useRef<string | null>(null)
  const started = useRef(false)
  const refresh = useCallback(async () => {
    const seq = ++request.current
    try {
      const s = await ipc<Snapshot>('app:state')
      if (seq === request.current) {
        if (!started.current) {
          started.current = true
          setRoute((old) =>
            old.seq ? old : { view: s.settings.workspace?.start ?? 'chat', seq: 0 }
          )
        }
        setState(s)
        setError('')
      }
    } catch (e) {
      if (seq === request.current) setError(errorText(e))
    }
  }, [])
  const react = useCallback((mood: Mood, ms = 2700, text = '') => {
    clearTimeout(feedback.current)
    setGesture({ mood, note: text, key: Date.now() })
    feedback.current = window.setTimeout(() => setGesture(undefined), ms)
  }, [])
  const go = useCallback((view: View, target?: Target) => {
    setSheet(null)
    if (view === 'chat') showPanel(false)
    setRoute((old) => ({ view, seq: old.seq + 1, ...target }))
  }, [])
  const run = useCallback(
    (job: () => unknown) => {
      void Promise.resolve()
        .then(job)
        .catch((e) => notify(errorText(e)))
    },
    [notify]
  )
  const call = useCallback(
    (yes: boolean) => {
      const chatId = active?.id
      if (!chatId) return
      if (yes) {
        if (voiceChat.current === chatId) return
        voiceChat.current = chatId
        silentReply.current = null
      } else {
        if (voiceChat.current !== chatId) return
        voiceChat.current = null
        if (active.running) silentReply.current = chatId
        stop()
      }
      run(() => ipc('app:call', { chatId, active: yes }))
    },
    [active?.id, active?.running, stop, run]
  )
  const activate = useCallback(
    async (id: string, chat?: string, target?: Target, view: View = 'chat') => {
      await ipc(chat ? 'chat:select' : 'character:select', { id: chat ?? id })
      await refresh()
      go(view, target)
    },
    [go, refresh]
  )
  const newChat = useCallback(
    async (id?: string) => {
      await ipc('chat:new', { owner: id ?? who?.id })
      await refresh()
      go('chat')
      react('wave')
    },
    [refresh, go, who?.id, react]
  )
  const activeThread = useRef(state?.activeChat)
  activeThread.current = state?.activeChat
  const insert = useCallback(
    (input: Omit<Insertion, 'id' | 'chatId'>) => {
      const chatId = state?.activeChat
      if (!chatId || activeThread.current !== chatId) {
        notify('대화가 바뀌어 첨부하지 않았어요. 원래 캐릭터의 보관함에서 다시 선택해 주세요.')
        return
      }
      const queued = insertion.current
      const files =
        queued?.chatId === chatId && queued.files && input.files
          ? [...queued.files, ...input.files]
          : input.files
      insertion.current = { ...input, files, chatId, id: crypto.randomUUID() }
      if (panel) {
        setSheet(null)
        updateComposer((v) => v + 1)
      } else go('chat')
    },
    [go, state?.activeChat, notify, panel]
  )
  const receive = useCallback(
    (files: FileRef[], chatId = state?.activeChat) => {
      if (!files.length) return
      if (!chatId || chatId !== activeThread.current || chatId !== state?.activeChat) {
        notify('대화가 바뀌어 원래 캐릭터의 보관함에만 복사했어요.')
        return
      }
      insert({ files: files.slice(0, 12) })
      react('happy', 3000, files.length + '개를 받았어요!')
      notify(
        files.length > 12
          ? '모두 저장하고 앞의 12개를 첨부했어요.'
          : files.length + '개를 보관함에 복사했어요.'
      )
    },
    [insert, notify, react, state?.activeChat]
  )
  const chooser = useCallback(async () => {
    if (!who) return
    const files = await ipc<RoomFile[]>('files:pick', { characterId: who.id })
    receive(files.map(fileRef))
  }, [who?.id, receive])
  useEffect(() => {
    void refresh()
  }, [refresh])
  useEffect(() => {
    document.documentElement.dataset.accent = state?.settings.workspace?.accent ?? 'orange'
    document.documentElement.dataset.density = state?.settings.workspace?.density ?? 'cozy'
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.documentElement.dataset.motion = motion ? 'full' : 'reduced'
  }, [dark, motion, state?.settings.workspace])
  useEffect(() => {
    if (who) react('wave', 1600)
  }, [who?.id, react])
  useLayoutEffect(() => {
    stop()
    if (voiceChat.current !== active?.id) voiceChat.current = null
  }, [active?.id, who?.id, route.view, stop])
  // A completion snapshot can arrive before its reply event. Do not unmute that reply on refresh.
  useLayoutEffect(() => {
    if (active?.running) {
      silentReply.current = null
      stop()
    }
  }, [active?.running, active?.id, stop])
  useEvents((e) => {
    if (e.kind === 'capture' && e.type === 'stop' && !small) {
      if (e.stopPlayback) stop()
      call(false)
      listen(false)
    }
    if (e.kind === 'refresh') void refresh()
    if (e.kind === 'draft-error' && !small)
      notify('초안을 저장하지 못했어요. 디스크 공간을 확인해 주세요.')
    if (e.kind === 'go' && !small) {
      if (e.files) {
        receive(e.files, e.chatId)
        return
      }
      const { kind, view, chatId, owner, ...other } = e
      if ((owner && owner !== state?.active) || chatId)
        run(() => activate(owner ?? state!.active, chatId, other, view))
      else go(view, other)
    }
    if (e.kind === 'gesture' && e.owner === who?.id) react(e.mood, 2700, e.text)
    if (e.kind === 'mini-alert' && small) {
      react('surprise', 5000)
      notify('새 알림이 있어요.', { label: '확인', do: () => run(() => ipc('window:alerts')) })
    }
    if (e.kind === 'open-alerts' && !small) setSheet({ type: 'alerts' })
    if (e.kind === 'alert' && !small) {
      const a = e.alert
      react('surprise', 5000, a.title)
      notify(a.title, { label: '확인', do: () => setSheet({ type: 'alerts' }) })
    }
    if (e.kind === 'reply' && e.message.chatId === state?.activeChat && who) {
      const m = e.message
      react(m.mood ?? 'happy', 3300)
      if (
        !small &&
        m.state === 'ready' &&
        route.view === 'chat' &&
        (!document.hidden || state.companion) &&
        silentReply.current !== m.chatId &&
        (who.voice.enabled || (who.voice.engine !== 'amadeus' && voiceChat.current === m.chatId))
      ) {
        const line = speechLine(m, who.voice)
        if (line) speak(line)
      }
      if (silentReply.current === m.chatId) silentReply.current = null
    }
  })
  useEffect(() => {
    let depth = 0
    const skip = (ev: DragEvent) =>
      ev.target instanceof Element && !!ev.target.closest('[data-workroom-drop]')
    const enter = (e: DragEvent) => {
      if (!skip(e) && hasNativeFileDragTypes([...(e.dataTransfer?.types ?? [])])) {
        e.preventDefault()
        depth++
        setDragging(true)
      }
    }
    const over = (e: DragEvent) => {
      if (!skip(e) && e.dataTransfer && hasNativeFileDragTypes([...e.dataTransfer.types])) {
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      }
    }
    const leave = (e: DragEvent) => {
      if (!skip(e) && --depth <= 0) {
        depth = 0
        setDragging(false)
      }
    }
    const reset = () => {
      setDragging(false)
      depth = 0
    }
    const drop = (e: DragEvent) => {
      reset()
      if (skip(e)) return
      e.preventDefault()
      const files = Array.from(e.dataTransfer?.files ?? [])
      if (who && files.length)
        run(async () => {
          const saved = await window.aibo.drop(who.id, files)
          if (!small) receive(saved.map(fileRef))
        })
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    window.addEventListener('dragend', reset)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
      window.removeEventListener('dragend', reset)
      window.removeEventListener('blur', reset)
    }
  }, [who?.id, receive, run])
  useEffect(() => {
    if (small) return
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || !(e.metaKey || e.ctrlKey) || document.querySelector('dialog[open]'))
        return
      if (e.key.toLowerCase() === 'j' && route.view !== 'chat') {
        e.preventDefault()
        togglePanel()
      }
      if (e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSheet(e.shiftKey ? { type: 'search' } : { type: 'find' })
      }
      if (e.key.toLowerCase() === 'n') {
        e.preventDefault()
        run(() => newChat())
      }
      if (e.key === ',') {
        e.preventDefault()
        go('settings')
      }
      if (e.key.toLowerCase() === 'o') {
        e.preventDefault()
        run(chooser)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [newChat, go, chooser, run, route.view, togglePanel])
  if (!state || !who || !active)
    return (
      <div className="boot">
        {error ? (
          <>
            <p>{error}</p>
            <button className="primary" onClick={refresh}>
              다시 열기
            </button>
          </>
        ) : (
          <>
            <LoaderCircle size={20} className="spin" />
            아이보
          </>
        )}
      </div>
    )
  const focus = state.focus?.owner === who.id && state.focus.remaining === undefined
  const mood: Mood = speaking
    ? 'speak'
    : listening
      ? 'listen'
      : active.running
        ? 'think'
        : (gesture?.mood ?? (focus ? 'focus' : 'idle'))
  const ctx: AppController = {
    panel,
    togglePanel,
    composerVersion,
    state,
    who,
    route,
    go,
    motion,
    now,
    open: setSheet,
    close: () => setSheet(null),
    activeSheet: sheet,
    notify,
    refresh,
    run,
    insert,
    insertion,
    activate,
    newChat,
    mood,
    react,
    gestureKey: gesture?.key ?? 0,
    reaction: gesture?.note ?? '',
    speak,
    stop,
    speaking,
    level,
    listen,
    call,
    listening,
    chooser
  }
  return (
    <Context.Provider value={ctx}>
      {small ? <Companion /> : <Desktop />}
      {sheet && !small && <Modals sheet={sheet} key={sheet.type} />}
      {dragging && (
        <div className="drag-shade">
          <FolderInput size={40} />
          <b>{who.name}에게 파일 건네기</b>
          <span>원본은 그대로 두고 사본을 보관해요.</span>
        </div>
      )}
      {toast && !sheet && (
        <div role="status" className="toast">
          <span>{toast.text}</span>
          {toast.action && (
            <button
              onClick={() => {
                toast.action?.do()
                setToast(undefined)
              }}
            >
              {toast.action.label}
            </button>
          )}
          <button aria-label="안내 닫기" onClick={() => setToast(undefined)}>
            <X size={15} />
          </button>
        </div>
      )}
    </Context.Provider>
  )
}
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <div className="boot">
        <p>화면을 불러오지 못했어요.</p>
        <button className="primary" onClick={() => location.reload()}>
          다시 열기
        </button>
      </div>
    ) : (
      this.props.children
    )
  }
}
createRoot(document.getElementById('root')!).render(
  <Boundary>
    <App />
  </Boundary>
)
