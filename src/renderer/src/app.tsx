import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
  type ReactNode,
  type RefObject
} from 'react'
import { X, LoaderCircle } from 'lucide-react'
import type {
  Character,
  Snapshot,
  View,
  AppEvent,
  JobDraft,
  FileRef,
  Mood,
  Voice
} from '../../shared/domain'
import type { CalendarEvent, EventDraft } from '../../shared/schedule'
import type { RoomFile } from '../../shared/workroom'
import type {} from '../../shared/bridge'

export const ipc = window.aibo.invoke
export function fileRef({ id, revision, kind, name }: RoomFile): FileRef {
  return { id, revision, kind, name }
}
export const errorText = (e: unknown) =>
  e instanceof Error ? e.message : '문제가 생겼어요. 다시 시도해 주세요.'
export type Target = {
  day?: string
  jobId?: string
  url?: string
  task?: string
  toolName?: string
  message?: string
  studioId?: string
  tab?: string
}
export type Route = Target & { view: View; seq: number }
export type Sheet =
  | { type: 'find'; query?: string }
  | { type: 'search'; tab?: 'all' | 'stars' | 'archive' }
  | {
      type: 'event'
      day?: string
      time?: string
      event?: CalendarEvent
      single?: boolean
      draft?: EventDraft
      proposal?: string
    }
  | { type: 'job'; draft?: Partial<JobDraft>; proposal?: string }
  | { type: 'file'; file: FileRef }
  | { type: 'pick' }
  | { type: 'alerts' }
  | { type: 'focus' }
  | { type: 'publish'; source: 'message' | 'job'; id: string; markdown: string }
  | {
      type: 'confirm'
      title: string
      body: string
      accept: string
      danger?: boolean
      onConfirm: () => unknown
    }
  | { type: 'text'; title: string; initial: string; onSave: (input: string) => unknown }
export type Insertion = {
  id: string
  chatId: string
  text?: string
  files?: FileRef[]
  send?: boolean
}
export type Notify = (text: string, action?: { label: string; do: () => void }) => void
export type VoiceInfo = { id: string; label: string; lang: string; engine: Voice['engine'] }
export interface AppController {
  panel: boolean
  togglePanel: () => void
  composerVersion: number
  state: Snapshot
  who: Character
  route: Route
  motion: boolean
  now: number
  go: (view: View, target?: Target) => void
  open: (sheet: Sheet) => void
  close: () => void
  activeSheet: Sheet | null
  notify: Notify
  refresh: () => Promise<void>
  run: (job: () => unknown) => void
  insert: (input: Omit<Insertion, 'id' | 'chatId'>) => void
  insertion: RefObject<Insertion | null>
  activate: (id: string, chat?: string, target?: Target, view?: View) => Promise<void>
  newChat: (id?: string) => Promise<void>
  mood: Mood
  react: (m: Mood, ms?: number, text?: string) => void
  gestureKey: number
  reaction: string
  speak: (text: string, voice?: Voice) => void
  stop: () => void
  speaking: boolean
  level: RefObject<number>
  listen: (yes: boolean) => void
  call: (yes: boolean) => void
  listening: boolean
  chooser: () => Promise<void>
}
export const Context = createContext<AppController | null>(null)
export function useDesk() {
  const c = useContext(Context)
  if (!c) throw Error('작업실을 불러오지 못했어요.')
  return c
}
export function useClock(step = 15000) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const ticker = setInterval(() => setNow(Date.now()), step)
    const check = () => setNow(Date.now())
    window.addEventListener('focus', check)
    return () => {
      clearInterval(ticker)
      window.removeEventListener('focus', check)
    }
  }, [step])
  return now
}
export function useEvents(f: (event: AppEvent) => void) {
  const ref = useRef(f)
  ref.current = f
  useEffect(() => window.aibo.on((e) => ref.current(e)), [])
}
export function useEscape(action: () => void, active = true) {
  const ref = useRef(action)
  ref.current = action
  useEffect(() => {
    if (!active) return
    const handle = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]'))
        ref.current()
    }
    document.addEventListener('keydown', handle)
    return () => document.removeEventListener('keydown', handle)
  }, [active])
}
export function useOutside(ref: RefObject<HTMLElement | null>, close: () => void, active: boolean) {
  useEscape(close, active)
  const action = useRef(close)
  action.current = close
  useEffect(() => {
    if (!active) return
    const handle = (e: PointerEvent) => {
      if (e.target instanceof Node && !ref.current?.contains(e.target)) action.current()
    }
    document.addEventListener('pointerdown', handle)
    return () => document.removeEventListener('pointerdown', handle)
  }, [active, ref])
}
export function useAction() {
  const { notify } = useDesk()
  const [busy, set] = useState(false)
  const hold = useRef(false)
  function act(job: () => unknown) {
    if (hold.current) return
    hold.current = true
    set(true)
    void Promise.resolve()
      .then(job)
      .catch((e) => notify(errorText(e)))
      .finally(() => {
        set(false)
        hold.current = false
      })
  }
  return { busy, act }
}
export function Modal({
  title,
  children,
  wide = false,
  actions,
  onClose,
  className = ''
}: PropsWithChildren<{
  title: string
  wide?: boolean
  actions?: ReactNode
  className?: string
  onClose?: () => void
}>) {
  const { close } = useDesk()
  const ref = useRef<HTMLDialogElement>(null)
  const dismiss = onClose ?? close
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    const focus = dialog.querySelector<HTMLElement>('[data-focus]')
    focus?.focus()
    if (focus instanceof HTMLInputElement) focus.select()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      className={'modal ' + (wide ? 'wide ' : '') + className}
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        dismiss()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const r = e.currentTarget.getBoundingClientRect()
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            dismiss()
        }
      }}
    >
      <header>
        <h2>{title}</h2>
        <button type="button" className="icon-button" aria-label="닫기" onClick={dismiss}>
          <X size={19} />
        </button>
      </header>
      <div className="modal-body">{children}</div>
      {actions && <footer>{actions}</footer>}
    </dialog>
  )
}
export function SimpleModal({ sheet }: { sheet: Extract<Sheet, { type: 'confirm' | 'text' }> }) {
  const { close } = useDesk(),
    { busy, act } = useAction()
  const [value, setValue] = useState(sheet.type === 'text' ? sheet.initial : '')
  const [error, setError] = useState('')
  const accept = () =>
    act(async () => {
      try {
        if (sheet.type === 'text') await sheet.onSave(value.trim())
        else await sheet.onConfirm()
        close()
      } catch (e) {
        setError(errorText(e))
      }
    })
  return (
    <Modal
      title={sheet.title}
      actions={
        <>
          <button className="subtle" onClick={close}>
            취소
          </button>
          <button
            className={'primary ' + (sheet.type === 'confirm' && sheet.danger ? 'danger' : '')}
            onClick={accept}
            disabled={busy || (sheet.type === 'text' && !value.trim())}
          >
            {sheet.type === 'confirm' ? sheet.accept : '저장'}
          </button>
        </>
      }
    >
      {sheet.type === 'text' ? (
        <input
          aria-label={sheet.title}
          data-focus
          maxLength={100}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && value.trim()) accept()
          }}
        />
      ) : (
        <p className="explain">{sheet.body}</p>
      )}
      {error && (
        <div role="alert" className="error-note">
          {error}
        </div>
      )}
    </Modal>
  )
}
export function Loading() {
  return (
    <div className="loading" role="status">
      <LoaderCircle className="spin" size={21} />
      불러오는 중
    </div>
  )
}
export function Hint({ children }: { children: ReactNode }) {
  return <p className="hint">{children}</p>
}
export function secondsLabel(until: number, now: number, remaining?: number) {
  const secs = Math.max(0, Math.ceil((remaining ?? until - now) / 1000))
  return String(Math.floor(secs / 60)).padStart(2, '0') + ':' + String(secs % 60).padStart(2, '0')
}
export const labels: Record<View, string> = {
  today: '오늘',
  tasks: '할 일',
  activity: '활동 기록',
  knowledge: '지식 서재',
  connectors: '외부 도구',
  chat: '대화',
  calendar: '일정',
  files: '보관함',
  team: '협업 작업실',
  browser: '브라우저와 PC',
  project: '프로젝트',
  settings: '설정',
  studio: '캐릭터 제작소',
  focus: '집중 시간',
  library: '대화 찾기'
}
