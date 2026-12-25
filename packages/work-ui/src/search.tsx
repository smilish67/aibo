import { useEffect, useState, useRef } from 'react'
import { Search, Hash, CircleDot, LayoutGrid } from 'lucide-react'
import { tr } from '@aibo/words'
import { type Props, root, useWork, useData, Empty } from './shared.tsx'
type Hit = {
  id: string
  kind: 'issue' | 'board' | 'thread'
  title: string
  summary: string
  issueKey?: string
  projectId?: string
}
export function SearchView(p: Props & { query?: string }) {
  const w = useWork(p)
  const [value, set] = useState(p.query ?? '')
  const [query, search] = useState(value.trim())
  const input = useRef<HTMLInputElement>(null)
  useEffect(
    () =>
      p.client.subscribe((event) => {
        if (event.type === 'auth:notice' || event.type === 'ws:ready') w.reload()
      }),
    [p.client, w.reload]
  )
  useEffect(() => set(p.query ?? ''), [p.query])
  useEffect(() => {
    const id = setTimeout(() => search(value.trim()), 140)
    return () => clearTimeout(id)
  }, [value])
  const { data, error } = useData<Hit[]>(
    p.client,
    query
      ? w.path + '/search?q=' + encodeURIComponent(query) + (w.scope ? '&projectId=' + w.scope : '')
      : undefined,
    w.version
  )
  return (
    <section
      className={root(p)}
      aria-label={tr('Search everything')}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
          e.preventDefault()
          input.current?.select()
        }
      }}
    >
      <header className="aw-bar">
        <Search />
        <input
          ref={input}
          autoFocus
          aria-label={tr('Search everything')}
          maxLength={200}
          placeholder={tr('Search issues, channels and threads')}
          value={value}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && query === value.trim() && data?.[0])
              p.onOpen?.(data[0].kind, data[0].id, data[0].projectId ?? undefined)
          }}
        />
        {w.toggle}
      </header>
      <div className="aw-scroll">
        {!query ? (
          <Empty>{tr('Type something to look for.')}</Empty>
        ) : !data?.length ? (
          <Empty error={error} loading={!data}>
            {tr('Nothing found.')}
          </Empty>
        ) : (
          data.map((hit) => (
            <button
              className="aw-hit"
              key={hit.kind + hit.id}
              onClick={() => p.onOpen?.(hit.kind, hit.id, hit.projectId ?? undefined)}
            >
              {hit.kind === 'issue' ? <CircleDot /> : hit.kind === 'board' ? <LayoutGrid /> : <Hash />}
              <span>
                {hit.issueKey} {hit.title}
                <small>{hit.summary}</small>
              </span>
            </button>
          ))
        )}
      </div>
    </section>
  )
}
