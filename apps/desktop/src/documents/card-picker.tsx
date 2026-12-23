import { useState } from 'react'
import { FilePlus2, FileText } from 'lucide-react'
import { tr } from '@aibo/words'
import type { Link } from './sync'

export function CardPicker({ items, insert }: { items: Link[]; insert: (id: string) => void }) {
  const [term, setTerm] = useState<string>()
  const [limit, more] = useState(8)
  if (!items.length) return null
  if (term === undefined)
    return (
      <button onClick={() => setTerm('')}>
        <FilePlus2 />
        {tr('Insert a document card')}
      </button>
    )
  const results = items.filter((item) =>
    (item.title || tr('Untitled')).toLocaleLowerCase().includes(term.trim().toLocaleLowerCase())
  )
  return (
    <>
      <input
        autoFocus
        type="search"
        aria-label={tr('Find a document to link')}
        placeholder={tr('Find a document to link')}
        value={term}
        onChange={(e) => {
          setTerm(e.currentTarget.value)
          more(8)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || !results.length) return
          if (e.key === 'Enter') {
            e.preventDefault()
            insert(results[0].id)
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            const next = e.currentTarget.nextElementSibling
            if (next instanceof HTMLButtonElement) next.focus()
          }
        }}
      />
      {results.slice(0, limit).map((item) => (
        <button key={item.id} onClick={() => insert(item.id)}>
          <FileText aria-hidden />
          {item.title || tr('Untitled')}
        </button>
      ))}
      {results.length > limit && (
        <button onClick={() => more(limit + 12)}>{tr('More documents')}</button>
      )}
      {!results.length && <small role="status">{tr('No document has a matching title.')}</small>}
      <hr />
    </>
  )
}
