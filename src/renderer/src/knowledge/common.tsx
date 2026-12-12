import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  BookOpenText,
  Bookmark,
  Brain,
  FileText,
  GitFork,
  LibraryBig,
  ScrollText
} from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  noteKinds,
  noteStates,
  type NoteKind,
  type NoteDraft,
  type LocalNote
} from '../../../shared/knowledge'
import { errorText, ipc } from '../app'

export const call = <T,>(action: string, args?: unknown) =>
  ipc<T>('knowledge:' + action, args ?? {})
export const noteRef = ({ id, revision }: LocalNote) => ({ id, revision })
export function contents(note: NoteDraft): NoteDraft {
  const { title, body, kind, state, reason, source, project, pinned, private: inside } = note
  return { title, body, kind, state, reason, source, project, pinned, private: inside }
}
const icons = {
  note: FileText,
  decision: GitFork,
  evidence: ScrollText,
  memory: Brain,
  bookmark: Bookmark
}
export function Kind({ value }: { value: NoteKind }) {
  const Icon = icons[value]
  return (
    <span className={'ks-kind ks-kind-' + value}>
      <Icon size={14} />
      {noteKinds[value]}
    </span>
  )
}
export function State({ state }: { state: NoteDraft['state'] }) {
  return (
    <span className="ks-state" data-state={state}>
      {noteStates[state]}
    </span>
  )
}
const formatter = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
})
export function stamp(value: number | string) {
  const time = new Date(value)
  return Number.isFinite(time.getTime()) ? formatter.format(time) : '시각 정보 없음'
}
export function useRequest() {
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState('')
  const mounted = useRef(true)
  const running = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const run = async (work: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setIssue('')
    try {
      await work()
    } catch (error) {
      if (mounted.current) setIssue(errorText(error))
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }
  return { busy, issue, run, mounted }
}
export function Failure({ text }: { text: string }) {
  return text ? (
    <p className="error-note" role="alert">
      {text}
    </p>
  ) : null
}
export function Reading({ body, title }: { body: string; title?: string }) {
  const [raw, showRaw] = useState(false)
  const heading = /^\s*#{1,6}[ \t]+([^\n]+)\n/.exec(body)
  const prose =
    heading && title && heading[1].trim() === title ? body.slice(heading[0].length) : body
  return (
    <div className="ks-reading">
      {body.length <= 60000 && (
        <button className="link-button" aria-pressed={raw} onClick={() => showRaw(!raw)}>
          {raw ? '서식 보기' : '원문 보기'}
        </button>
      )}
      {raw || body.length > 60000 ? (
        <pre>{body}</pre>
      ) : (
        <Markdown
          remarkPlugins={[remarkGfm]}
          skipHtml
          components={{
            a: ({ children }) => <span className="ks-reference">{children}</span>,
            img: ({ alt }) => (
              <span className="fine">{alt ? '[이미지 · ' + alt + ']' : '[이미지]'}</span>
            ),
            input: ({ checked }) => <input type="checkbox" checked={!!checked} readOnly disabled />,
            table: ({ children }) => (
              <div className="ks-table">
                <table>{children}</table>
              </div>
            )
          }}
        >
          {prose}
        </Markdown>
      )}
    </div>
  )
}
export function Aside({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="ks-aside">
      <h4>{title}</h4>
      <div>{children}</div>
    </section>
  )
}

export function Bookplate({ small = false }: { small?: boolean }) {
  if (small)
    return (
      <span className="ks-badge">
        <BookOpenText size={19} />
      </span>
    )
  return (
    <svg className="ks-plate" aria-hidden viewBox="0 0 230 126" fill="none">
      <ellipse cx="114" cy="110" rx="87" ry="7" fill="currentColor" opacity=".065" />
      <path
        d="M35 53Q76 43 113 68Q154 42 196 54L205 102Q162 89 115 111Q69 91 26 101Z"
        fill="#a53b24"
        stroke="#88392b"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path
        d="M39 43Q81 38 114 65Q151 39 190 44L197 94Q159 85 114 105Q71 86 31 95Z"
        fill="#f8d7ad"
        stroke="#ba653c"
        strokeWidth="1.5"
      />
      <path
        d="M43 33Q89 32 114 59L114 101Q81 78 36 85Z"
        fill="#fff7e5"
        stroke="#cd976f"
        strokeWidth="1.4"
      />
      <path
        d="M114 59Q144 31 182 33L192 85Q146 79 114 101Z"
        fill="#ffedcf"
        stroke="#cd976f"
        strokeWidth="1.4"
      />
      <path
        d="M56 46Q86 47 102 60M54 56Q83 56 101 69M51 66Q82 65 101 78M125 60Q144 46 170 47M125 70Q143 57 172 57M125 80Q143 67 174 67"
        stroke="#c7906a"
        strokeLinecap="round"
        strokeWidth="2.6"
        opacity=".56"
      />
      <path
        d="M150 40L155 91L162 81L171 87L164 34Q157 35 150 40Z"
        fill="#457968"
        stroke="#32624f"
        strokeWidth="1.2"
      />
      <path d="M115 10Q116 26 132 28Q116 30 115 47Q112 30 98 28Q112 27 115 10Z" fill="#e59343" />
      <path d="M80 12Q81 22 90 23Q81 25 80 34Q78 25 70 23Q78 22 80 12Z" fill="#d4603b" />
      <circle cx="146" cy="18" r="3" fill="#dda164" />
      <circle cx="54" cy="20" r="2.5" fill="#50806c" />
    </svg>
  )
}
export function Blank({ children }: { children: ReactNode }) {
  return (
    <div className="ks-blank">
      <LibraryBig size={30} strokeWidth={1.5} />
      {children}
    </div>
  )
}
