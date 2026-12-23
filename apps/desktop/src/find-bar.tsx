import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { tr } from '@aibo/words'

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
        aria-label={tr('Words to find')}
        placeholder={tr('Find')}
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
      <small>{query && count ? (count.of ? count.at + '/' + count.of : tr('None')) : ''}</small>
      <button title={tr('Previous')} onClick={() => find(query, true)}>
        <ChevronUp />
      </button>
      <button title={tr('Next')} onClick={() => find(query)}>
        <ChevronDown />
      </button>
      <button title={tr('Close')} onClick={close}>
        <X />
      </button>
    </div>
  )
}
