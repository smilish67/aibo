import {
  createElement,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import type { Nodes } from 'mdast'
import { Id, type BoardCard } from '@aibo/protocol'
import { WebLink } from '@aibo/work-ui'
import { saveFile } from './documents/files'
import { useHost, webUrl } from './shared'
import './report.css'

// Uses the locked parser and table/strike extensions from Aibo's
// packages/work-ui/src/plane/markdown.tsx (7bd64323). BlockSuite 0.22.4
// affine-shared/src/adapters/markdown/{markdown,gfm}.ts consulted for syntax.
// Read-only React output only. Do not import blocks, assets or raw HTML.
async function loadParser() {
  const [md, table, strike, tableSyntax, strikeSyntax] = await Promise.all([
    import('mdast-util-from-markdown'),
    import('mdast-util-gfm-table'),
    import('mdast-util-gfm-strikethrough'),
    import('micromark-extension-gfm-table'),
    import('micromark-extension-gfm-strikethrough')
  ])
  return (source: string) =>
    md.fromMarkdown(source, {
      extensions: [
        { disable: { null: ['htmlFlow', 'htmlText', 'definition'] } },
        tableSyntax.gfmTable(),
        strikeSyntax.gfmStrikethrough({ singleTilde: false })
      ],
      mdastExtensions: [table.gfmTableFromMarkdown(), strike.gfmStrikethroughFromMarkdown()]
    })
}

type Parser = Awaited<ReturnType<typeof loadParser>>
function renderReport(source: string, parse?: Parser | null) {
  const plain = { headings: [] as string[], content: <pre>{source}</pre> }
  // Agent reports are capped at 64k. Larger uploads can use the text viewer.
  if (!parse || source.length > 100_000) return plain
  try {
    const headings: string[] = []
    const tree = parse(source)
    if (tree.children.every((n) => n.type === 'paragraph' && n.children.every((c) => c.type === 'text')))
      return plain

    function render(node: Nodes, key: number): ReactNode {
      const children = () => 'children' in node && node.children.map(render)
      const literal = () => source.slice(node.position?.start.offset, node.position?.end.offset)
      switch (node.type) {
        case 'text':
          return node.value
        case 'heading': {
          const Heading = `h${node.depth}` as const
          const label = headingText(node).trim().replace(/\s+/gu, ' ')
          headings.push(label)
          return (
            <Heading key={key} tabIndex={-1} data-heading={label}>
              {children()}
            </Heading>
          )
        }
        case 'paragraph':
          return <p key={key}>{children()}</p>
        case 'strong':
        case 'blockquote':
          return createElement(node.type, { key }, children())
        case 'emphasis':
          return <em key={key}>{children()}</em>
        case 'delete':
          return <del key={key}>{children()}</del>
        case 'break':
          return <br key={key} />
        case 'thematicBreak':
          return <hr key={key} />
        case 'inlineCode':
          return <code key={key}>{node.value}</code>
        case 'code':
          return (
            <pre key={key}>
              <code>{node.value}</code>
            </pre>
          )
        case 'list':
          return node.ordered ? (
            <ol key={key} start={node.start ?? 1}>
              {children()}
            </ol>
          ) : (
            <ul key={key}>{children()}</ul>
          )
        case 'listItem':
          return <li key={key}>{children()}</li>
        case 'table': {
          const [header, ...rows] = node.children
          const cells = (row: typeof header, Cell: 'th' | 'td') =>
            row.children.map((cell, i) => (
              <Cell
                key={i}
                scope={Cell === 'th' ? 'col' : undefined}
                style={{ textAlign: node.align?.[i] ?? undefined }}
              >
                {cell.children.map(render)}
              </Cell>
            ))
          return (
            <div key={key} className="d-report-table" tabIndex={0}>
              <table>
                <thead>
                  <tr>{cells(header, 'th')}</tr>
                </thead>
                <tbody>
                  {rows.map((row, i) => (
                    <tr key={i}>{cells(row, 'td')}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
        case 'link': {
          const href =
            /^https?:\/\/[^/?#]/i.test(node.url) &&
            !/[\s\\\p{Cc}\p{Cf}]/u.test(node.url) &&
            webUrl(node.url)
          return href ? (
            <WebLink key={key} href={href} title={href}>
              {node.children.length ? children() : href}
            </WebLink>
          ) : (
            literal()
          )
        }
        default:
          return literal()
      }
    }
    return { headings, content: tree.children.map(render) }
  } catch {
    return plain
  }
}

function headingText(node: Nodes): string {
  if ('children' in node) return node.children.map(headingText).join('')
  if ('value' in node) return node.value
  return node.type === 'image' ? (node.alt ?? '') : ' '
}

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
        목차
      </button>
      {query !== undefined && (
        <nav aria-label="목차">
          <input
            autoFocus
            type="search"
            aria-label="제목 찾기"
            placeholder="제목 찾기"
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && e.key === 'Enter' && matches.length)
                choose(matches[0].index)
            }}
          />
          {matches.map(({ label, index }) => (
            <button key={index} onClick={() => choose(index)}>
              {label || '제목 없음'}
            </button>
          ))}
          {!matches.length && <small role="status">일치하는 제목이 없습니다.</small>}
        </nav>
      )}
    </div>
  )
}

function Evidence({ result }: { result: BoardCard }) {
  const { focus } = useHost()
  const { sources, basis } = result.payload
  if (!result.personal || !Array.isArray(sources)) return null
  const origin =
    basis === 'selection'
      ? '선택한 자료에서 발췌'
      : basis === 'project'
        ? '이 프로젝트의 이슈에서 정리'
        : basis === 'model'
          ? sources.length
            ? '선택한 자료를 바탕으로 작성'
            : '모델 답변 · 외부 검색 없음'
          : null
  if (!origin) return null
  return (
    <footer className="d-evidence" aria-label="작성 근거">
      <p>
        {origin} <span>나만 보기</span>
      </p>
      {sources.slice(0, 24).map((item, i) => {
        if (
          !item ||
          typeof item !== 'object' ||
          !Id.safeParse(item.id).success ||
          typeof item.title !== 'string'
        )
          return null
        const version = Number.isSafeInteger(item.revision) ? ' · 작성 당시 버전 ' + item.revision : ''
        return (
          <button
            key={i}
            onClick={() => focus(result.projectId, item.id)}
            title={'홈에서 원본 보기' + version}
          >
            <span>{item.title || '이름 없는 자료'}</span>
            <small>원본 보기</small>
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
  const { notify } = useHost()
  const article = useRef<HTMLElement>(null)
  const [parser, setParser] = useState<Parser | null>()
  useEffect(() => {
    let active = true
    void loadParser()
      .catch(() => null)
      .then((fn) => {
        if (active) setParser(() => fn)
      })
    return () => {
      active = false
    }
  }, [])
  const { content, headings } = useMemo(() => renderReport(source, parser), [source, parser])
  const [manual, setManual] = useState(false)
  const copyField = useRef<HTMLTextAreaElement>(null)
  const copyButton = useRef<HTMLButtonElement>(null)
  function jump(index: number) {
    const target = article.current?.querySelectorAll<HTMLElement>('[data-heading]')[index]
    if (!target) return notify('해당 제목을 찾지 못했습니다.')
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'start' })
    target.animate([{ backgroundColor: '#554c98' }, { backgroundColor: 'transparent' }], {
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
      notify('마크다운을 복사했습니다.')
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
          마크다운 복사
        </button>
        {download ? (
          <a href={download} download={title}>
            다운로드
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
            .md 저장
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
            aria-label="마크다운 직접 복사"
            onFocus={(e) => e.target.select()}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return
              e.stopPropagation()
              closeCopy()
            }}
          />
          <span role="status">Ctrl+C 또는 ⌘C로 복사하세요.</span>
          <button onClick={closeCopy}>닫기</button>
        </div>
      )}
      <article
        ref={article}
        data-report={parser === undefined ? undefined : id}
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
