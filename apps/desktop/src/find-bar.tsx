import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { useEffect, useRef } from 'react'

/** Ctrl+F inside a terminal or a web page. */
export function FindBar({
  query,
  count,
  find,
  close
}: {
  query: string
  count?: { at: number; of: number }
  find: (query: string, back?: boolean) => void
  close: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.select(), [])
  return (
    <div className="d-find" role="search">
      <input
        ref={input}
        autoFocus
        aria-label="찾을 말"
        placeholder="찾기"
        value={query}
        onChange={(e) => find(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') find(query, e.shiftKey)
          else if (e.key === 'Escape') close()
          else return
          e.preventDefault()
          e.stopPropagation()
        }}
      />
      <small>{query && count ? (count.of ? count.at + '/' + count.of : '없음') : ''}</small>
      <button title="이전" onClick={() => find(query, true)}>
        <ChevronUp />
      </button>
      <button title="다음" onClick={() => find(query)}>
        <ChevronDown />
      </button>
      <button title="닫기" onClick={close}>
        <X />
      </button>
    </div>
  )
}
