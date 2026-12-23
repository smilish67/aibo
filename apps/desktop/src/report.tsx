import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Id, type BoardCard } from '@aibo/protocol'
import { useReportMarkdown } from '@aibo/work-ui'
import { tr } from '@aibo/words'
import { saveFile } from './documents/files'
import { useHost } from './shared'
import './report.css'

function Contents({ headings, jump }: { headings: string[]; jump: (index: number) => void }) {
  const toggle = useRef<HTMLButtonElement>(null)
  const [query, search] = useState<string>()
  const term = query?.trim().toLowerCase() ?? ''
  const matches =
    query === undefined
      ? []
      : headings
          .map((label, index) => ({ label, index }))
          .filter(({ label }) => label.toLowerCase().includes(term))
  function choose(index: number) {
    search(undefined)
    jump(index)
  }
  return (
    <div
      className="d-report-contents"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) search(undefined)
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.key !== 'Escape') return
        e.stopPropagation()
        search(undefined)
        toggle.current?.focus()
      }}
    >
      <button
        ref={toggle}
        aria-expanded={query !== undefined}
        onClick={() => search(query === undefined ? '' : undefined)}
      >
        {tr('Contents')}
      </button>
      {query !== undefined && (
        <nav aria-label={tr('Contents')}>
          <input
            autoFocus
            type="search"
            aria-label={tr('Find a heading')}
            placeholder={tr('Find a heading')}
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && e.key === 'Enter' && matches.length)
                choose(matches[0].index)
            }}
          />
          {matches.map(({ label, index }) => (
            <button key={index} onClick={() => choose(index)}>
              {label || tr('Untitled')}
            </button>
          ))}
          {!matches.length && <small role="status">{tr('No heading matches.')}</small>}
        </nav>
      )}
    </div>
  )
}

function Evidence({ result }: { result: BoardCard }) {
  const { focus, open } = useHost()
  const { sources, basis } = result.payload
  if (!result.personal || !Array.isArray(sources)) return null
  const origin =
    basis === 'selection'
      ? tr('Taken from the material you selected')
      : basis === 'project'
        ? tr('Put together from the issues of this project')
        : basis === 'model'
          ? sources.length
            ? tr('Written from the material you selected')
            : tr("The model's own answer · no web search")
          : null
  if (!origin) return null
  return (
    <footer className="d-evidence" aria-label={tr('Sources used')}>
      <p>
        {origin} <span>{tr('Only you')}</span>
      </p>
      {sources.slice(0, 24).map((item, i) => {
        if (
          !item ||
          typeof item !== 'object' ||
          !Id.safeParse(item.id).success ||
          typeof item.title !== 'string'
        )
          return null
        const version = Number.isSafeInteger(item.revision)
          ? ' ' + tr('· version {revision} at the time', { revision: item.revision })
          : ''
        return (
          <button
            key={i}
            onClick={() =>
              item.kind === 'issue'
                ? open('issue', item.id, result.projectId)
                : focus(result.projectId, item.id)
            }
            title={
              item.kind === 'issue'
                ? tr('See original issue')
                : tr('See the original on the home{version}', { version })
            }
          >
            <span>{item.title || tr('Unnamed material')}</span>
            <small>{tr('See original')}</small>
          </button>
        )
      })}
    </footer>
  )
}

type Props = {
  result?: BoardCard
  id: string
  title: string
  source: string
  download?: string
  children: ReactNode
}

export function Report({ id, title, source, download, children, result }: Props) {
  const { notify, open } = useHost()
  const article = useRef<HTMLElement>(null)
  // Only a native, private project report has a trusted, ordered source list.
  // Text from arbitrary Markdown cannot direct navigation or supply an ID.
  const issueCell = useCallback(
    (text: string, index: number) => {
      if (!result?.personal || result.payload.basis !== 'project') return
      const sources = result.payload.sources
      const item = Array.isArray(sources) ? sources[index] : undefined
      if (
        item?.kind !== 'issue' ||
        typeof item.title !== 'string' ||
        !/^[A-Z][A-Z0-9]{0,9}-[1-9]\d{0,8}$/u.test(text) ||
        !item.title.startsWith(text + ' · ') ||
        !Id.safeParse(item.id).success
      )
        return
      return (
        <button
          type="button"
          className="d-report-issue"
          aria-label={tr('Open issue {text}', { text })}
          onClick={() => open('issue', item.id, result.projectId)}
        >
          {text}
        </button>
      )
    },
    [result, open]
  )
  const { content, headings, ready } = useReportMarkdown(source, issueCell)
  const [manual, setManual] = useState(false)
  const copyField = useRef<HTMLTextAreaElement>(null)
  const copyButton = useRef<HTMLButtonElement>(null)
  function jump(index: number) {
    const target = article.current?.querySelectorAll<HTMLElement>('[data-heading]')[index]
    if (!target) return notify(tr("Couldn't find that heading."))
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'start' })
    target.animate([{ backgroundColor: '#ffffff24' }, { backgroundColor: 'transparent' }], {
      duration: 2500
    })
  }

  // The host targets one article after revealing its file tab, even in split view.
  useLayoutEffect(() => {
    const element = article.current!
    function navigate(event: Event) {
      const heading = (event as CustomEvent).detail?.heading
      if (typeof heading !== 'string' || !element.getClientRects().length) return
      jump(headings.indexOf(heading.trim().replace(/\s+/gu, ' ')))
    }
    element.addEventListener('aibo:report-heading', navigate)
    return () => element.removeEventListener('aibo:report-heading', navigate)
  }, [headings, notify])

  function closeCopy() {
    setManual(false)
    copyButton.current?.focus()
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(source)
      setManual(false)
      notify(tr('Copied as Markdown.'))
    } catch {
      setManual(true)
      copyField.current?.select()
    }
  }
  useLayoutEffect(() => {
    if (manual) copyField.current?.select()
  }, [manual])

  return (
    <section className="d-view d-report">
      <div className="d-row d-toolbar">
        <b className="d-truncate d-grow" title={title}>
          {title}
        </b>
        {headings.length > 0 && <Contents headings={headings} jump={jump} />}
        <button ref={copyButton} onClick={copy}>
          {tr('Copy as Markdown')}
        </button>
        {download ? (
          <a href={download} download={title}>
            {tr('Download')}
          </a>
        ) : (
          <button
            onClick={() =>
              saveFile(
                new Blob([source], { type: 'text/markdown;charset=utf-8' }),
                title.replace(/\.(md|markdown)$/i, ''),
                'md'
              )
            }
          >
            {tr('Save .md')}
          </button>
        )}
        {children}
      </div>
      {manual && (
        <div className="d-row d-report-copy">
          <textarea
            ref={copyField}
            readOnly
            value={source}
            rows={1}
            aria-label={tr('Copy the Markdown yourself')}
            onFocus={(e) => e.target.select()}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return
              e.stopPropagation()
              closeCopy()
            }}
          />
          <span role="status">{tr('Copy it with Ctrl+C or ⌘C.')}</span>
          <button onClick={closeCopy}>{tr('Close')}</button>
        </div>
      )}
      <article
        ref={article}
        data-report={ready ? id : undefined}
        data-aibo-report={result?.id}
        aria-label={title}
        tabIndex={0}
      >
        <div>
          {content}
          {result && <Evidence result={result} />}
        </div>
      </article>
    </section>
  )
}
