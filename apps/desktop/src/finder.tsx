import { Fragment, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import { FileText, LayoutGrid, MessagesSquare, Search } from 'lucide-react'
import { projectPath } from '@aibo/client'
import { tr } from '@aibo/words'
import { symbols } from '@aibo/work-ui'
import { hue, labels, useHost, type Section } from './shared'
import './finder.css'

type Hit = {
  id: string
  kind: 'issue' | 'board' | 'thread'
  title: string
  summary: string
  issueKey?: string
  projectId?: string
  stateGroup?: keyof typeof symbols
}
type Page = { id: string; title: string; excerpt: string; projectId: string }
type Item = {
  id: string
  group: string
  sign: ReactNode
  title: string
  hint?: string
  /** An issue, something on the board or a conversation, not a place to go. */
  hit?: Hit['kind']
  open: () => void
}
type Found = { query: string; pages: Page[]; hits: Hit[]; failed: boolean }

/**
 * Finds a page, an issue, a conversation or a place by a few letters. It floats over what the person
 * was looking at, so leaving it brings them back to exactly that.
 */
export function Finder({
  signs,
  close
}: {
  signs: Partial<Record<Section, React.ComponentType>>
  close: () => void
}) {
  const { client, workspace, root, projects, projectId, go, open, writable } = useHost()
  const [value, type] = useState('')
  const [found, set] = useState<Found>()
  const [chosen, choose] = useState(0)
  const [again, look] = useReducer((n: number) => n + 1, 0)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const query = value.trim()
  useEffect(() => {
    const before = document.activeElement
    input.current?.focus()
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true })
    }
  }, [])
  // What someone may no longer see does not stay in the list either.
  useEffect(
    () =>
      client.subscribe(({ type }) => {
        if (type === 'auth:notice' || type === 'ws:ready') look()
      }),
    [client]
  )
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const timer = setTimeout(
      async () => {
        let failed = false
        const nothing = () => ((failed = true), [])
        // Without a word to look for, the pages worked on last are the best guess.
        const from = query ? projects : projects.filter((project) => project.id === projectId)
        const [pages, hits] = await Promise.all([
          Promise.all(
            from.map((project) =>
              client
                .request<Page[]>(
                  projectPath(workspace.id, project.id) +
                    '/documents' +
                    (query ? '?q=' + encodeURIComponent(query) : ''),
                  { signal }
                )
                .then(
                  (rows) => rows.slice(0, 5).map((row) => ({ ...row, projectId: project.id })),
                  nothing
                )
            )
          ),
          query
            ? client
                .request<Hit[]>(root + '/search?q=' + encodeURIComponent(query), { signal })
                .catch(nothing)
            : []
        ])
        if (signal.aborted) return
        set({ query, pages: pages.flat().slice(0, query ? 8 : 5), hits, failed })
      },
      query ? 140 : 0
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query, client, root, workspace.id, projects, projectId, again])
  useEffect(() => choose(0), [query])

  const items = useMemo(() => {
    const small = query.toLocaleLowerCase()
    const fits = (name: string) => name.toLocaleLowerCase().includes(small)
    const places: Item[] = [
      ...(Object.keys(signs) as Section[])
        .filter(
          (section) =>
            fits(labels[section]) && (writable || section === 'issues' || section === 'channels')
        )
        .map((section) => {
          const Sign = signs[section]!
          return {
            id: section,
            group: tr('Go to'),
            sign: <Sign />,
            title: labels[section],
            open: () => go(section)
          }
        }),
      ...projects
        .filter((project) => fits(project.name) && (query || project.id !== projectId))
        .map((project) => ({
          id: project.id,
          group: tr('Go to'),
          sign: (
            <i className="d-project-mark" style={{ '--hue': hue(project.id) } as React.CSSProperties}>
              {Array.from(project.name)[0]}
            </i>
          ),
          title: project.name,
          hint: tr('Projects'),
          open: () =>
            void window.dispatchEvent(
              new CustomEvent('aibo:visit', { detail: { kind: 'project', projectId: project.id } })
            )
        }))
    ]
    const names = new Map(projects.map((project) => [project.id, project.name]))
    const pages: Item[] = (found?.pages ?? []).map((page) => ({
      id: page.id,
      group: found?.query ? tr('Documents') : tr('Recent documents'),
      sign: <FileText />,
      title: page.title || tr('Untitled document'),
      hint: projects.length > 1 ? names.get(page.projectId) : undefined,
      open: () =>
        void window.dispatchEvent(
          new CustomEvent('aibo:visit', {
            detail: { kind: 'document', id: page.id, projectId: page.projectId }
          })
        )
    }))
    const kinds = { issue: tr('Issues'), board: tr('Board'), thread: tr('Conversations') }
    const hits: Item[] = (Object.keys(kinds) as Hit['kind'][]).flatMap((kind) =>
      (found?.hits ?? [])
        .filter((hit) => hit.kind === kind)
        .map((hit) => {
          const State = symbols[hit.stateGroup ?? 'backlog']
          return {
            id: hit.id,
            hit: kind,
            group: kinds[kind],
            sign: { issue: <State />, board: <LayoutGrid />, thread: <MessagesSquare /> }[kind],
            title: hit.title || hit.summary,
            hint: hit.issueKey ?? hit.summary,
            open: () => open(kind, hit.id, hit.projectId ?? undefined)
          }
        })
    )
    return query ? [...places, ...pages, ...hits] : [...pages, ...places]
  }, [query, found, signs, projects, projectId, writable, go, open])

  const at = Math.min(chosen, items.length - 1)
  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [at, items])
  function pick(item?: Item) {
    if (!item) return
    close()
    item.open()
  }
  const waiting = found?.query !== query
  return (
    <section
      className="d-finder"
      aria-label={labels.search}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
      onBlur={(e) => {
        const next = e.relatedTarget
        if (next instanceof Node && !e.currentTarget.contains(next)) close()
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') close()
        else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') input.current?.select()
        else if (e.key === 'ArrowDown') choose((at + 1) % Math.max(1, items.length))
        else if (e.key === 'ArrowUp') choose((at - 1 + items.length) % Math.max(1, items.length))
        // Results for the letters before the last ones must not open by an early Enter.
        else if (e.key === 'Enter' && e.target === input.current) waiting || pick(items[at])
        else return
        e.preventDefault()
      }}
    >
      <div>
        <label className="d-finder-field">
          <Search />
          <input
            ref={input}
            aria-label={labels.search}
            aria-controls="d-found"
            aria-activedescendant={items[at] ? 'd-found-' + items[at].id : undefined}
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
            placeholder={tr('Find documents, issues and conversations')}
            value={value}
            onChange={(e) => type(e.target.value)}
          />
        </label>
        <div className="d-found" id="d-found" role="listbox" aria-label={tr('Found')} ref={list}>
          {items.map((item, i) => (
            <Fragment key={item.group + item.id}>
              {item.group !== items[i - 1]?.group && <b>{item.group}</b>}
              <button
                id={'d-found-' + item.id}
                role="option"
                aria-selected={i === at}
                tabIndex={-1}
                className={item.hit ? 'aw-hit' : undefined}
                onPointerMove={() => i !== at && choose(i)}
                onClick={() => pick(item)}
              >
                {item.sign}
                <span className="d-truncate">{item.title}</span>
                {item.hint && <small className="d-truncate">{item.hint}</small>}
              </button>
            </Fragment>
          ))}
          {!items.length && (
            <p role="status">
              {waiting
                ? tr('Looking…')
                : found?.failed
                  ? tr("Couldn't search. Check the connection.")
                  : tr('Nothing found')}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
