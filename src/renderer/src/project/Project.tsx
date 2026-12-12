import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent
} from 'react'
import {
  ArrowLeft,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  FileCode2,
  FileDiff,
  Files,
  Folder,
  FolderOpen,
  FolderSearch2,
  GitBranch,
  GitCompare,
  GitPullRequest,
  ListFilter,
  LoaderCircle,
  LockKeyhole,
  MessageCircleQuestion,
  RefreshCw,
  Search,
  ShieldCheck,
  X
} from 'lucide-react'
import type {} from '../../../shared/bridge'
import { searchMatchLineParts } from '../../../shared/file-search/search-match-line-parts'
import {
  COMBINED_DIFF_FILE_TREE_DEFAULT_WIDTH,
  COMBINED_DIFF_FILE_TREE_RESIZE_STEP,
  clampCombinedDiffFileTreeWidth,
  computeCombinedDiffFileTreeWidthBounds
} from '../../../shared/source-control/diff/combined-diff-file-tree-width'
import {
  PROJECT_LIMITS,
  PROJECT_STATES,
  lineText,
  type ProjectDocument,
  type ProjectFile,
  type ProjectMatches,
  type ProjectMode,
  type ProjectQuote,
  type ProjectSnapshot
} from '../../../shared/project'
import './project.css'

export interface ProjectProps {
  characterId: string
  assistantName?: string
  onAsk?: (title: string, text: string) => Promise<void>
  onSave: (title: string, text: string) => Promise<void>
  notify: (text: string) => void
}

type ViewFile = (file: ProjectFile, mode: ProjectMode, line?: number) => void
type Range = { first: number; last: number }
type Selection = Range & { document: string }

const modeLabels: Record<ProjectMode, string> = {
  source: '코드',
  working: '작업 변경',
  staged: '스테이징'
}

function Intro({ choose, disabled }: { choose: () => void; disabled: boolean }) {
  return (
    <div className="pr-intro">
      <div className="pr-intro-mark" aria-hidden="true">
        <FolderOpen size={72} strokeWidth={1.3} />
        <span>
          <GitBranch size={24} />
        </span>
      </div>
      <h2>프로젝트를 함께 살펴볼까요?</h2>
      <p>
        폴더 하나를 열어 코드를 검색하고 변경 내용을 비교해 보세요. 직접 선택한 줄만 캐릭터의
        보관함에 저장할 수 있어요.
      </p>
      <button className="primary" disabled={disabled} onClick={choose}>
        <FolderSearch2 size={17} />
        프로젝트 폴더 열기
      </button>
      <div className="pr-intro-safety">
        <span>
          <LockKeyhole size={15} />
          읽기 전용
        </span>
        <span>
          <ShieldCheck size={15} />
          링크와 민감 파일 제외
        </span>
      </div>
    </div>
  )
}

type Tree = { folders: Map<string, Tree>; files: ProjectFile[] }
function makeTree(files: ProjectFile[]): Tree {
  const root: Tree = { folders: new Map(), files: [] }
  for (const file of files) {
    let cursor = root
    for (const segment of file.path.split('/').slice(0, -1)) {
      let child = cursor.folders.get(segment)
      if (!child) {
        child = { folders: new Map(), files: [] }
        cursor.folders.set(segment, child)
      }
      cursor = child
    }
    cursor.files.push(file)
  }
  return root
}

type BranchProps = {
  tree: Tree
  selected?: string
  changes: boolean
  show: ViewFile
  depth?: number
}
function Branch({ tree, selected, changes, show, depth = 0 }: BranchProps) {
  const [collapsed, setCollapsed] = useState(new Set<string>())
  function toggle(name: string) {
    const next = new Set(collapsed)
    if (next.has(name)) next.delete(name)
    else next.add(name)
    setCollapsed(next)
  }
  const padding = 9 + 13 * Math.min(depth, 7)
  return (
    <>
      {Array.from(tree.folders, ([name, child]) => {
        const expanded = !collapsed.has(name)
        return (
          <div key={name}>
            <button
              className="pr-tree-row"
              aria-expanded={expanded}
              onClick={() => toggle(name)}
              style={{ paddingLeft: padding }}
            >
              {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <Folder size={15} />
              <span>{name}</span>
            </button>
            {expanded && (
              <Branch
                tree={child}
                selected={selected}
                changes={changes}
                show={show}
                depth={depth + 1}
              />
            )}
          </div>
        )
      })}
      {tree.files.map((file) => {
        const mode =
          !changes || file.state === 'conflict' ? 'source' : file.unstaged ? 'working' : 'staged'
        return (
          <button
            key={file.id}
            className="pr-tree-row"
            style={{ paddingLeft: padding + 14 }}
            aria-current={selected === file.id ? 'true' : undefined}
            title={file.path}
            onClick={() => show(file, mode)}
          >
            <FileCode2 size={15} />
            <span>{file.path.split('/').at(-1)}</span>
            {file.staged && (
              <GitPullRequest className="pr-stage-mark" size={12} aria-label="스테이징" />
            )}
            {file.state !== 'same' && (
              <small className={'pr-state pr-state-' + file.state}>
                {file.workingLineEndingsOnly && !file.staged
                  ? '줄바꿈만 다름'
                  : PROJECT_STATES[file.state]}
              </small>
            )}
          </button>
        )
      })}
    </>
  )
}

function Explorer({
  snap,
  active,
  show,
  search
}: {
  snap: ProjectSnapshot
  active?: string
  show: ViewFile
  search: (query: string) => Promise<ProjectMatches>
}) {
  const [changes, setChanges] = useState(false)
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<ProjectMatches>()
  const [error, setError] = useState(false)
  const changed = useMemo(() => snap.files.filter((file) => file.state !== 'same'), [snap])
  const filter = query.trim().toLowerCase()
  const visible = changes ? changed : snap.files
  const byName = useMemo(
    () => (filter ? visible.filter((f) => f.path.toLowerCase().includes(filter)) : visible),
    [visible, filter]
  )
  const byId = useMemo(() => new Map(visible.map((f) => [f.id, f])), [visible])
  const tree = useMemo(() => makeTree(byName), [byName])
  const content = matches?.hits.filter((hit) => byId.has(hit.file))

  useEffect(() => {
    setMatches(undefined)
    setError(false)
    if (!filter) return
    let active = true
    const timer = window.setTimeout(() => {
      void search(filter)
        .then((result) => {
          if (active) setMatches(result)
        })
        .catch(() => {
          if (active) setError(true)
        })
    }, 200)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [filter, snap.revision])
  return (
    <aside className="pr-explorer">
      <div className="pr-explorer-controls">
        <div className="pr-tabs" role="group" aria-label="파일 범위">
          <button aria-pressed={!changes} onClick={() => setChanges(false)}>
            <Files size={14} />
            전체 {snap.files.length}
          </button>
          <button aria-pressed={changes} onClick={() => setChanges(true)}>
            <GitCompare size={14} />
            변경 {changed.length}
          </button>
        </div>
        <label className="pr-search">
          <Search size={15} />
          <input
            aria-label="프로젝트 검색"
            placeholder="파일명과 코드 검색"
            value={query}
            maxLength={150}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button aria-label="검색어 지우기" onClick={() => setQuery('')}>
              <X size={14} />
            </button>
          )}
        </label>
      </div>
      <div className="pr-files">
        {filter && <div className="pr-subhead">파일 이름 · {byName.length}</div>}
        <Branch
          key={String(changes) + filter}
          tree={tree}
          show={show}
          selected={active}
          changes={changes}
        />
        {!filter && !visible.length && (
          <p className="pr-hint">
            {changes ? '표시할 변경 사항이 없어요.' : '지원하는 텍스트 파일이 없어요.'}
          </p>
        )}
        {filter && (
          <div>
            <div className="pr-subhead">코드 검색 {matches ? '· ' + content?.length : ''}</div>
            {error ? (
              <p className="pr-hint">검색을 완료하지 못했어요. 다시 입력해 주세요.</p>
            ) : !matches ? (
              <p className="pr-hint">찾는 중…</p>
            ) : (
              !content?.length && <p className="pr-hint">일치하는 줄이 없어요.</p>
            )}
            {content?.map((hit) => {
              const parts = searchMatchLineParts(hit.match)
              return (
                <button
                  className="pr-hit"
                  key={hit.file + '-' + hit.match.line}
                  title={hit.path}
                  onClick={() => show(byId.get(hit.file)!, 'source', hit.match.line)}
                >
                  <small>
                    {hit.path} · {hit.match.line}행
                  </small>
                  <code>
                    {parts.before}
                    <mark>{parts.match}</mark>
                    {parts.after}
                  </code>
                </button>
              )
            })}
            {matches?.partial && (
              <p className="pr-hint">표시 한도까지 찾았습니다. 검색 범위를 좁혀 주세요.</p>
            )}
          </div>
        )}
      </div>
    </aside>
  )
}

function Review({
  data,
  close,
  save,
  ask,
  assistantName,
  busy,
  error
}: {
  data: ProjectQuote
  close: () => void
  save: () => void
  ask?: () => void
  assistantName?: string
  busy: boolean
  error: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const name = assistantName?.trim() || '아이보'
  useEffect(() => {
    const box = dialog.current!
    box.showModal()
    return () => box.close()
  }, [])
  return (
    <dialog
      className="pr-review"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
      aria-labelledby="pr-review-title"
    >
      <div className="pr-review-head">
        <h2 id="pr-review-title">선택한 줄을 저장할까요?</h2>
        <button aria-label="닫기" disabled={busy} className="icon-button" onClick={close}>
          <X size={17} />
        </button>
      </div>
      <p id="pr-quote-hint">
        아래 내용만 보관함에 저장해요. 비밀값이나 개인정보가 없는지 확인해 주세요.
        {ask && ' 물어보기를 누르면 저장한 사본을 대화에 첨부해요. 전송은 직접 눌러 주세요.'}
      </p>
      <pre>{data.text}</pre>
      {error && (
        <div className="pr-alert" role="alert">
          {error}
        </div>
      )}
      <div className="pr-review-buttons">
        <button className="subtle" onClick={close} disabled={busy}>
          취소
        </button>
        <button className={ask ? 'subtle' : 'primary'} onClick={save} disabled={busy}>
          <Check size={15} />
          보관함에 저장
        </button>
        {ask && (
          <button
            className="primary pr-ask"
            onClick={ask}
            disabled={busy}
            aria-label={name + '에게 물어보기'}
            aria-describedby="pr-quote-hint"
            title={name + '에게 물어보기'}
          >
            <MessageCircleQuestion size={16} />
            <span>
              <b>{name}</b>에게 물어보기
            </span>
          </button>
        )}
      </div>
    </dialog>
  )
}

function Code({
  doc,
  git,
  show,
  select,
  initialLine,
  disabled
}: {
  doc: ProjectDocument
  git: boolean
  show: ViewFile
  select: (range: Selection) => void
  initialLine?: number
  disabled: boolean
}) {
  const scroll = useRef<HTMLDivElement>(null)
  const [range, setRange] = useState<Range>()
  const anchor = useRef(0)
  const { file, mode, lines } = doc
  const diff = mode !== 'source'
  const count = range ? range.last - range.first + 1 : 0
  const large =
    count > PROJECT_LIMITS.shareLines ||
    (!!range &&
      lines
        .slice(range.first, range.last + 1)
        .map((line) => lineText(line, mode))
        .join('\n').length > PROJECT_LIMITS.shareChars)
  useEffect(() => {
    if (!initialLine) return
    const index = initialLine - 1
    scroll.current
      ?.querySelector('[data-pr-index="' + index + '"]')
      ?.scrollIntoView({ block: 'center' })
    anchor.current = index
  }, [initialLine])
  function choose(index: number, e: MouseEvent) {
    if (!e.shiftKey) anchor.current = index
    setRange({ first: Math.min(anchor.current, index), last: Math.max(anchor.current, index) })
  }
  function dragEnd() {
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed) return
    function position(node: Node | null) {
      if (!node || !scroll.current?.contains(node)) return NaN
      const el = node instanceof HTMLElement ? node : node.parentElement
      return Number(el?.closest<HTMLElement>('[data-pr-index]')?.dataset.prIndex)
    }
    const start = position(selection.anchorNode)
    const end = position(selection.focusNode)
    if (Number.isInteger(start) && Number.isInteger(end)) {
      anchor.current = start
      setRange({ first: Math.min(start, end), last: Math.max(start, end) })
    }
  }
  return (
    <>
      <div className="pr-file-head">
        <div className="pr-current">
          <FileCode2 size={17} />
          <strong>{file.path}</strong>
          {file.state === 'deleted' && mode === 'source' && <small>삭제 전 내용</small>}
        </div>
        <div className="pr-row">
          <div className="pr-tabs" role="group" aria-label="코드 보기">
            {(['source', 'working', 'staged'] as const)
              .filter(
                (tab) =>
                  tab === 'source' ||
                  (tab === 'staged' ? file.staged : file.unstaged && file.state !== 'conflict')
              )
              .map((tab) => (
                <button
                  key={tab}
                  aria-pressed={tab === mode}
                  onClick={() => {
                    if (tab !== mode) show(file, tab)
                  }}
                >
                  {tab === 'source' ? <FileCode2 size={14} /> : <FileDiff size={14} />}
                  {modeLabels[tab]}
                </button>
              ))}
          </div>
          {diff && !!(doc.added || doc.removed) && (
            <span className="pr-count">
              <b>+{doc.added}</b> <i>−{doc.removed}</i>
            </span>
          )}
        </div>
        {diff && (
          <span className="pr-comparison">
            {!git
              ? '처음 연 시점 → 현재 파일'
              : mode === 'working'
                ? '스테이징 영역 → 현재 파일'
                : '마지막 커밋 → 스테이징 영역'}
            {doc.lineEndingNote && <strong className="pr-eol">{doc.lineEndingNote}</strong>}
          </span>
        )}
      </div>
      <div className="pr-scroll" ref={scroll} onMouseUp={dragEnd}>
        {!lines.length && <p className="pr-hint">표시할 내용이 없어요.</p>}
        <div className={diff ? 'pr-source pr-diff' : 'pr-source'}>
          {lines.map((line, index) => {
            const selected = !!range && index >= range.first && index <= range.last
            return (
              <div
                key={index}
                data-pr-index={index}
                className={
                  'pr-line pr-' +
                  line.kind +
                  (selected
                    ? ' pr-selected'
                    : !range && index + 1 === initialLine
                      ? ' pr-found'
                      : '')
                }
              >
                <button
                  type="button"
                  className="pr-number"
                  aria-pressed={selected}
                  aria-label={index + 1 + '번째 줄 선택'}
                  onClick={(e) => choose(index, e)}
                >
                  {diff && <span>{line.previous}</span>}
                  <span>{line.current}</span>
                </button>
                <code>{lineText(line, mode) || ' '}</code>
              </div>
            )
          })}
        </div>
        {doc.partial && <p className="pr-hint">앞 3,000줄까지 표시합니다.</p>}
      </div>
      <div className="pr-selection">
        {range ? (
          <>
            <button
              type="button"
              className="icon-button"
              aria-label="줄 선택 취소"
              onClick={() => setRange(undefined)}
            >
              <X size={15} />
            </button>
            <span className={large ? 'pr-warning' : ''}>
              {large ? '최대 240줄, 12,000자' : count + '줄 선택'}
            </span>
          </>
        ) : (
          <span>줄 번호를 누르거나 드래그하세요. Shift로 범위를 선택할 수 있어요.</span>
        )}
        <button
          type="button"
          className="primary"
          disabled={!range || large || disabled}
          onClick={() => {
            if (range) select({ ...range, document: doc.id })
          }}
        >
          <BookmarkPlus size={15} />
          선택 내용 확인
        </button>
      </div>
    </>
  )
}

function Workspace({
  characterId,
  onSave,
  onAsk,
  assistantName,
  close
}: ProjectProps & { close: () => void }) {
  const [session, setSession] = useState<string>()
  const [snap, setSnap] = useState<ProjectSnapshot>()
  const [doc, setDoc] = useState<ProjectDocument>()
  const [targetLine, setTargetLine] = useState<number>()
  const [review, setReview] = useState<{ request: Selection; data: ProjectQuote }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [showing, setShowing] = useState(false)
  const [width, setWidth] = useState(COMBINED_DIFF_FILE_TREE_DEFAULT_WIDTH)
  const [total, setTotal] = useState(0)
  const alive = useRef(true)
  const lock = useRef(false)
  const split = useRef<HTMLDivElement>(null)
  const bounds = computeCombinedDiffFileTreeWidthBounds(total)
  const actual = clampCombinedDiffFileTreeWidth(width, total)

  useEffect(() => {
    alive.current = true
    let live = true
    const opening = window.aibo.invoke<{ session: string }>('project:start', { characterId })
    void opening
      .then((value) => {
        if (live) setSession(value.session)
      })
      .catch((e) => {
        if (live) setError(e.message)
      })
    return () => {
      live = false
      alive.current = false
      void opening
        .then(({ session }) => window.aibo.invoke('project:close', { session }))
        .catch(() => {})
    }
  }, [characterId])
  useEffect(() => {
    const el = split.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setTotal(entry.contentRect.width))
    observer.observe(el)
    return () => observer.disconnect()
  }, [snap])

  const request = <T,>(name: string, args: object = {}) =>
    window.aibo.invoke<T>('project:' + name, { session, revision: snap?.revision, ...args })
  async function run(title: string, operation: () => Promise<void>) {
    if (!session || lock.current) return
    lock.current = true
    setBusy(title)
    setError('')
    try {
      await operation()
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : '프로젝트를 다시 확인해 주세요.')
    } finally {
      lock.current = false
      if (alive.current) setBusy('')
    }
  }
  function load(refresh = false) {
    void run(refresh ? '변경 확인 중' : '폴더 여는 중', async () => {
      const next = refresh
        ? await request<ProjectSnapshot>('refresh')
        : await window.aibo.invoke<ProjectSnapshot | null>('project:choose', { session })
      if (!alive.current || !next) return
      setSnap(next)
      setDoc(undefined)
      setTargetLine(undefined)
      setReview(undefined)
      setShowing(false)
    })
  }
  const show: ViewFile = (file, mode, line) => {
    void run('코드 여는 중', async () => {
      const next = await request<ProjectDocument>('read', { file: file.id, mode })
      if (!alive.current) return
      setDoc(next)
      setTargetLine(line)
      setShowing(true)
    })
  }
  function select(selection: Selection) {
    void run('선택 확인 중', async () => {
      const data = await request<ProjectQuote>('quote', selection)
      if (alive.current) setReview({ request: selection, data })
    })
  }
  function save(destination: ProjectProps['onSave']) {
    if (!review) return
    void run('저장 중', async () => {
      const current = await request<ProjectQuote>('quote', review.request)
      if (!alive.current) return
      if (current.title !== review.data.title || current.text !== review.data.text) {
        throw new Error('선택한 내용이 바뀌었어요. 다시 확인해 주세요.')
      }
      await destination(current.title, current.text)
      if (!alive.current) return
      setReview(undefined)
    })
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    if (!e.currentTarget.hasPointerCapture(e.pointerId) || !split.current) return
    setWidth(
      clampCombinedDiffFileTreeWidth(e.clientX - split.current.getBoundingClientRect().left, total)
    )
  }
  function resize(e: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const step = (e.key === 'ArrowLeft' ? -1 : 1) * COMBINED_DIFF_FILE_TREE_RESIZE_STEP
    setWidth(
      e.key === 'Home'
        ? bounds.minWidth
        : e.key === 'End'
          ? bounds.maxWidth
          : clampCombinedDiffFileTreeWidth(actual + step, total)
    )
  }
  return (
    <section className="pr-root" aria-label="프로젝트 도구">
      <header className="pr-top">
        <div className="pr-title">
          <FolderOpen size={19} />
          <strong>{snap?.name ?? '프로젝트'}</strong>
          {snap?.kind === 'git' && (
            <span className="pr-branch">
              <GitBranch size={14} />
              {snap.branch || '분리된 HEAD'} {snap.commit}
            </span>
          )}
          {snap && snap.kind !== 'git' && <span className="pr-branch">폴더 비교</span>}
        </div>
        <div className="pr-row">
          {snap && (
            <>
              <button className="subtle" disabled={!!busy} onClick={() => load()}>
                <Folder size={14} />
                폴더 변경
              </button>
              <button
                className="icon-button"
                disabled={!!busy}
                aria-label="새로고침"
                title="새로고침"
                onClick={() => load(true)}
              >
                <RefreshCw size={16} />
              </button>
            </>
          )}
          {(snap || busy || error) && (
            <button
              className="icon-button"
              aria-label="프로젝트 닫기"
              title="프로젝트 닫기"
              onClick={close}
            >
              <X size={17} />
            </button>
          )}
        </div>
      </header>
      {busy && (
        <div className="pr-progress" role="status">
          <LoaderCircle size={15} />
          {busy}…
        </div>
      )}
      {!review && error && (
        <div className="pr-alert" role="alert">
          <CircleAlert size={15} />
          {error}
        </div>
      )}
      {!snap ? (
        <Intro choose={() => load()} disabled={!!busy || !session} />
      ) : (
        <>
          {(snap.partial || snap.kind === 'limited') && (
            <p className="pr-notice">
              {snap.kind === 'limited' &&
                'Git 경로 또는 형식을 확인할 수 없어 폴더를 연 시점부터 비교합니다. '}
              {snap.partial && '접근 제한, 파일 크기 또는 표시 한도로 일부 파일을 제외했어요.'}
            </p>
          )}
          <div
            className={'pr-split' + (showing ? ' pr-showing' : '')}
            ref={split}
            style={{ gridTemplateColumns: actual + 'px 7px minmax(0,1fr)' }}
          >
            <Explorer
              key={snap.revision}
              snap={snap}
              active={doc?.file.id}
              show={show}
              search={(query) => request<ProjectMatches>('search', { query })}
            />
            <div
              className="pr-divider"
              role="separator"
              aria-label="파일 목록 너비"
              aria-orientation="vertical"
              tabIndex={0}
              aria-valuemin={bounds.minWidth}
              aria-valuemax={bounds.maxWidth}
              aria-valuenow={actual}
              onKeyDown={resize}
              onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
              onPointerMove={drag}
            />
            <section className="pr-document" aria-label="코드 미리보기">
              <button className="pr-back subtle" onClick={() => setShowing(false)}>
                <ArrowLeft size={15} />
                파일 목록
              </button>
              {doc ? (
                <Code
                  key={doc.id}
                  doc={doc}
                  git={snap.kind === 'git'}
                  initialLine={targetLine}
                  show={show}
                  select={select}
                  disabled={!!busy}
                />
              ) : (
                <div className="pr-nothing">
                  <ListFilter size={32} strokeWidth={1.5} />
                  <h3>살펴볼 파일을 선택해 주세요</h3>
                  <p>파일명과 코드에서 원하는 문구를 찾거나 변경된 파일만 모아 볼 수 있어요.</p>
                </div>
              )}
            </section>
          </div>
          <footer className="pr-footer">
            <span>
              <LockKeyhole size={13} /> 읽기 전용 · {snap.files.length}개 파일
            </span>
            <span>
              {new Date(snap.scanned).toLocaleTimeString('ko-KR', {
                hour: '2-digit',
                minute: '2-digit'
              })}{' '}
              확인
            </span>
          </footer>
        </>
      )}
      {review && (
        <Review
          data={review.data}
          close={() => {
            setReview(undefined)
            setError('')
          }}
          save={() => save(onSave)}
          assistantName={assistantName}
          ask={onAsk && (() => save(onAsk))}
          busy={!!busy}
          error={error}
        />
      )}
    </section>
  )
}

export function Project(props: ProjectProps) {
  const [generation, setGeneration] = useState(0)
  return (
    <Workspace
      {...props}
      key={props.characterId + '-' + generation}
      close={() => setGeneration((n) => n + 1)}
    />
  )
}
