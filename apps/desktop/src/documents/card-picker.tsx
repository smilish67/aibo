import { useState } from 'react'
import { FilePlus2, FileText } from 'lucide-react'
import type { Link } from './sync'

export function CardPicker({ items, insert }: { items: Link[]; insert: (id: string) => void }) {
  const [term, setTerm] = useState<string>()
  const [limit, more] = useState(8)
  if (!items.length) return null
  if (term === undefined)
    return (
      <button onClick={() => setTerm('')}>
        <FilePlus2 />
        문서 카드 넣기
      </button>
    )
  const results = items.filter((item) =>
    (item.title || '제목 없음').toLocaleLowerCase().includes(term.trim().toLocaleLowerCase())
  )
  return (
    <>
      <input
        autoFocus
        type="search"
        aria-label="연결할 문서 찾기"
        placeholder="연결할 문서 찾기"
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
          {item.title || '제목 없음'}
        </button>
      ))}
      {results.length > limit && <button onClick={() => more(limit + 12)}>문서 더 보기</button>}
      {!results.length && <small role="status">제목이 일치하는 문서가 없습니다.</small>}
      <hr />
    </>
  )
}
