import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Id, type BoardCard } from '@aibo/protocol'
import { useReportMarkdown } from '@aibo/work-ui'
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
          {!matches.length && <small role="status">일치하는 제목이 없어요.</small>}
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
            onClick={() =>
              item.kind === 'issue'
                ? open('issue', item.id, result.projectId)
                : focus(result.projectId, item.id)
            }
            title={item.kind === 'issue' ? '원본 이슈 보기' : '홈에서 원본 보기' + version}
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
          aria-label={text + ' 이슈 열기'}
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
    if (!target) return notify('해당 제목을 찾지 못했어요.')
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
      notify('마크다운을 복사했어요.')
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
