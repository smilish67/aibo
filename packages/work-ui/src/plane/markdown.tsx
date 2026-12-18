import { useRef, type KeyboardEvent } from 'react'
import { Bold, Italic, Strikethrough, Code } from 'lucide-react'

const marks = [
  { label: '굵게', icon: Bold, token: '**', shortcut: 'b' },
  { label: '기울임', icon: Italic, token: '_', shortcut: 'i' },
  { label: '취소선', icon: Strikethrough, token: '~~' },
  { label: '코드', icon: Code, token: '`' }
]
type Props = {
  value: string
  change: (v: string) => void
  autoFocus?: boolean
  blur?: () => void
  keyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void
  composing?: (active: boolean) => void
}
export function BodyInput({ value, change, autoFocus, blur, keyDown, composing }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null)
  function format(token: string) {
    const el = ref.current!
    const from = el.selectionStart,
      to = el.selectionEnd
    const left = value.slice(0, from),
      right = value.slice(to)
    const remove = left.endsWith(token) && right.startsWith(token)
    const next = remove
      ? left.slice(0, -token.length) + value.slice(from, to) + right.slice(token.length)
      : left + token + value.slice(from, to) + token + right
    if (next.length > el.maxLength) return
    change(next)
    const delta = remove ? -token.length : token.length
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(from + delta, to + delta)
    })
  }
  return (
    <div
      className="pl-markdown"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) blur?.()
      }}
    >
      <textarea
        ref={ref}
        autoFocus={autoFocus}
        rows={autoFocus ? 6 : 5}
        name="descriptionMd"
        aria-label={autoFocus ? '이슈 설명' : '설명'}
        maxLength={100000}
        placeholder="설명 추가…"
        value={value}
        onChange={(e) => change(e.target.value)}
        onCompositionStart={() => composing?.(true)}
        onCompositionEnd={() => composing?.(false)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          const mark = marks.find((m) => m.shortcut === e.key.toLowerCase())
          if (mark && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            format(mark.token)
          } else keyDown?.(e)
        }}
      />
      <div className="pl-line">
        {marks.map(({ icon: Icon, token, label, shortcut }) => (
          <button
            key={label}
            type="button"
            aria-label={label}
            title={label + (shortcut ? ' (Ctrl / ⌘ ' + shortcut.toUpperCase() + ')' : '')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => format(token)}
          >
            <Icon />
          </button>
        ))}
        <small>Markdown</small>
      </div>
    </div>
  )
}
export function Markdown({ value }: { value: string }) {
  // Text nodes only. Never inject HTML or fetch embedded resources.
  const tokens = value.split(
    /(\*\*[^*\n]+\*\*|`[^`\n]+`|~~[^~\n]+~~|(?<![\p{L}\p{N}])_[^_\n]+_(?![\p{L}\p{N}]))/u
  )
  return (
    <p>
      {tokens.map((v, i) =>
        i % 2 === 0 ? (
          v
        ) : v.startsWith('**') ? (
          <strong key={i}>{v.slice(2, -2)}</strong>
        ) : v.startsWith('~~') ? (
          <s key={i}>{v.slice(2, -2)}</s>
        ) : v.startsWith('_') ? (
          <em key={i}>{v.slice(1, -1)}</em>
        ) : (
          <code key={i}>{v.slice(1, -1)}</code>
        )
      )}
    </p>
  )
}
