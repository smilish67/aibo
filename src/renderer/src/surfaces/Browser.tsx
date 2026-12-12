import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookmarkPlus,
  Check,
  ChevronRight,
  CircleAlert,
  ExternalLink,
  FileText,
  Globe2,
  LoaderCircle,
  LockKeyhole,
  MessageCircleQuestion,
  Monitor,
  MousePointer2,
  RefreshCw,
  Search,
  ShieldCheck,
  SquarePen,
  X
} from 'lucide-react'
import type {} from '../../../shared/bridge'
import {
  SURFACE_LIMITS,
  surfaceCitation,
  type SurfaceControl,
  type SurfacePreview,
  type SurfaceReceipt,
  type SurfaceSession,
  type SurfaceView,
  type WindowChoice
} from '../../../shared/surfaces'
import './surfaces.css'

export interface BrowserProps {
  characterId: string
  assistantName?: string
  onAsk?: (title: string, text: string) => Promise<void>
  initialUrl?: string
  task?: string
  onSave: (title: string, text: string) => Promise<void>
  notify: (text: string) => void
}

type Mode = 'web' | 'window'
type Preview = (args: Record<string, unknown>) => void

const prompts = {
  visit: '이 주소를 열까요?',
  inspect: '선택한 창을 읽을까요?',
  refresh: '화면을 다시 읽을까요?',
  search: '이 검색어를 보낼까요?',
  link: '이 링크를 열까요?',
  click: '이 버튼을 누를까요?',
  replace: '본문 전체를 바꿀까요?'
}

function errorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : ''
  return (
    text.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '').trim() ||
    '작업을 마치지 못했습니다. 대상을 확인해 주세요.'
  )
}

function Approval({
  proposal,
  cancel,
  approve
}: {
  proposal: SurfacePreview
  cancel: () => void
  approve: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const box = dialog.current!
    box.showModal()
    const clock = setInterval(() => setNow(Date.now()), 500)
    return () => {
      clearInterval(clock)
      box.close()
    }
  }, [])
  const remaining = Math.max(0, Math.ceil((proposal.expiresAt - now) / 1000))
  const operation = proposal.operation
  const changing = operation === 'replace' || operation === 'click'
  const external = proposal.destination.startsWith('https://')
  return (
    <dialog
      ref={dialog}
      className="sf-confirm"
      aria-labelledby="sf-approve-title"
      onCancel={(event) => {
        event.preventDefault()
        cancel()
      }}
    >
      <div className="sf-confirm-body">
        <div className="sf-row">
          <span className="sf-pill">
            <ShieldCheck size={15} /> 한 번만 허용
          </span>
          <button type="button" className="icon-button" onClick={cancel} aria-label="확인 창 닫기">
            <X size={18} />
          </button>
        </div>
        <h2 id="sf-approve-title">{prompts[operation]}</h2>
        <div className="sf-target">
          <span>{proposal.label}</span>
          <strong dir="ltr">{proposal.destination}</strong>
        </div>
        {proposal.before !== undefined && (
          <div className="sf-diff">
            <b>{operation === 'click' ? '현재 표시' : '현재 본문'}</b>
            <pre>{proposal.before || '비어 있음'}</pre>
          </div>
        )}
        {proposal.value !== undefined && (
          <div className="sf-diff">
            <b>{operation === 'search' ? '전송할 검색어' : '새 본문'}</b>
            <pre>{proposal.value}</pre>
          </div>
        )}
        <p className="sf-help">
          {external
            ? '위 주소로 한 번 접속합니다. 주소에 포함된 검색어와 내 IP가 사이트에 전달됩니다. 비밀 정보가 없는지 확인해 주세요.'
            : changing
              ? operation === 'replace'
                ? '열린 메모장의 내용을 모두 바꿉니다. 저장 버튼은 누르지 않습니다. 원문과 새 본문을 확인해 주세요.'
                : '지정한 계산기 버튼만 한 번 누릅니다. 결과는 다시 읽은 화면에서 확인해 주세요.'
              : '선택한 창의 현재 본문만 읽습니다. 읽은 내용은 직접 저장할 때까지 이 작업에만 남습니다.'}
        </p>
      </div>
      <div className="sf-confirm-footer">
        <span>{remaining ? remaining + '초 남음' : '유효 시간 만료'}</span>
        <button className="subtle" type="button" onClick={cancel}>
          취소
        </button>
        <button className="primary" type="button" onClick={approve} disabled={!remaining}>
          <Check size={16} />
          {changing ? '한 번 실행' : '허용하고 읽기'}
        </button>
      </div>
    </dialog>
  )
}

function Address({
  url,
  setUrl,
  preview,
  disabled,
  back
}: {
  url: string
  setUrl: (value: string) => void
  preview: Preview
  disabled: boolean
  back?: () => void
}) {
  function submit(e: FormEvent) {
    e.preventDefault()
    if (url.trim() && !disabled) preview({ kind: 'visit', url })
  }
  return (
    <form className="sf-address" onSubmit={submit}>
      {back ? (
        <button
          type="button"
          disabled={disabled}
          className="icon-button"
          aria-label="이전에 읽은 문서"
          title="이전에 읽은 문서"
          onClick={back}
        >
          <ArrowLeft size={17} />
        </button>
      ) : (
        <Globe2 size={19} />
      )}
      <input
        aria-label="웹 주소"
        value={url}
        placeholder="https:// 로 시작하는 웹 주소"
        inputMode="url"
        spellCheck={false}
        autoComplete="off"
        maxLength={SURFACE_LIMITS.url + 1}
        disabled={disabled}
        onChange={(e) => setUrl(e.target.value)}
      />
      <button className="primary" type="submit" disabled={disabled || !url.trim()}>
        주소 확인 <ArrowRight size={16} />
      </button>
    </form>
  )
}

function Start({ mode, available }: { mode: Mode; available: boolean }) {
  const web = mode === 'web'
  return (
    <div className="sf-welcome">
      <div className="sf-art" aria-hidden="true">
        <div className="sf-art-page">
          {web ? <Globe2 size={37} strokeWidth={1.5} /> : <Monitor size={38} strokeWidth={1.5} />}
          <span />
          <span />
        </div>
        <div className="sf-art-badge">
          <MousePointer2 size={27} fill="currentColor" />
        </div>
      </div>
      <h2>
        {web
          ? '어떤 페이지를 읽을까요?'
          : available
            ? '어떤 창에서 도와드릴까요?'
            : 'Windows에서 창을 연결할 수 있어요'}
      </h2>
      <p>
        {web
          ? '공개 웹 문서의 본문을 읽고 링크를 따라가거나 검색할 수 있어요. 로그인과 스크립트가 필요한 페이지는 열리지 않아요.'
          : available
            ? '메모장이나 계산기를 연 뒤 지원 창을 찾아보세요. 최소화된 창과 관리자 권한으로 실행한 앱은 제외해요.'
            : '현재 환경에서는 컴퓨터를 제어할 수 없어요. Windows용 아이보에서 메모장과 계산기를 지원해요.'}
      </p>
      <div className="sf-guides">
        <span>
          <LockKeyhole size={15} />
          {web ? '기존 로그인과 분리' : '선택한 창만 연결'}
        </span>
        <span>
          <ShieldCheck size={16} />
          동작마다 직접 확인
        </span>
        <span>
          <BookmarkPlus size={16} />
          출처와 함께 저장
        </span>
      </div>
    </div>
  )
}

function Control({
  item,
  view,
  preview,
  disabled
}: {
  item: SurfaceControl
  view: SurfaceView
  preview: Preview
  disabled: boolean
}) {
  const edit = item.action === 'replace'
  const [value, setValue] = useState(edit ? view.text : '')
  const send = () => preview({ kind: 'act', key: item.key, version: view.version, value })
  if (item.action === 'link') {
    return (
      <button type="button" className="sf-link" disabled={disabled} onClick={send}>
        <span>
          <strong>{item.label}</strong>
          <small dir="ltr" title={item.destination}>
            {item.destination}
          </small>
        </span>
        <ArrowUpRight size={15} />
      </button>
    )
  }
  if (item.action === 'click') {
    return (
      <button type="button" className="sf-key" disabled={disabled} onClick={send}>
        {item.label}
      </button>
    )
  }
  return (
    <form
      className="sf-entry"
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
    >
      <label>
        <span>
          {edit ? <SquarePen size={15} /> : <Search size={15} />}
          {item.label}
        </span>
        {edit ? (
          <textarea
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="메모장에 넣을 전체 내용"
            maxLength={SURFACE_LIMITS.document}
            rows={9}
            disabled={disabled}
          />
        ) : (
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="검색어를 입력하세요"
            maxLength={SURFACE_LIMITS.search + 1}
            spellCheck={false}
            autoComplete="off"
            disabled={disabled}
          />
        )}
      </label>
      {edit && <small>{value.length.toLocaleString()} / 3,000자 · 저장은 직접 해 주세요.</small>}
      <button
        type="submit"
        className="subtle"
        disabled={disabled || !value.trim() || (edit && view.text === value)}
      >
        {edit ? '바뀔 내용 확인' : '검색 주소 확인'} <ChevronRight size={15} />
      </button>
    </form>
  )
}

function Snapshot({
  view,
  preview,
  save,
  ask,
  assistantName,
  disabled
}: {
  view: SurfaceView
  preview: Preview
  save: (excerpt: string) => void
  ask?: (excerpt: string) => void
  assistantName?: string
  disabled: boolean
}) {
  const body = useRef<HTMLPreElement>(null)
  const [excerpt, setExcerpt] = useState<string | null>('')
  useEffect(() => {
    function selection() {
      const range = document.getSelection()
      const area = body.current
      if (
        !area ||
        !range ||
        range.isCollapsed ||
        !range.rangeCount ||
        !range.getRangeAt(0).intersectsNode(area)
      ) {
        setExcerpt('')
        return
      }
      // A partial or blank selection must never expand into the whole document.
      const inside = area.contains(range.anchorNode) && area.contains(range.focusNode)
      const text = inside ? range.toString().trim() : ''
      setExcerpt(text && view.text.includes(text) ? text : null)
    }
    document.addEventListener('selectionchange', selection)
    return () => document.removeEventListener('selectionchange', selection)
  }, [view.text])
  const canQuote = !disabled && !!view.text.trim() && excerpt !== null
  const name = assistantName?.trim() || '아이보'
  const controls = [...view.controls].sort(
    (a, b) => Number(b.action === 'search') - Number(a.action === 'search')
  )
  const web = view.kind === 'web'
  return (
    <>
      <div className="sf-snapshot-title">
        <div>
          <span className="sf-caption">
            <FileText size={14} />
            {new Date(view.capturedAt).toLocaleTimeString('ko-KR', {
              hour: 'numeric',
              minute: '2-digit'
            })}
            에 읽음
            {view.partial && ' · 일부 생략'}
          </span>
          <h2>{view.title}</h2>
          <div className="sf-source" dir="ltr">
            {view.source}
          </div>
        </div>
        <div className="sf-snapshot-actions">
          <button
            className="icon-button"
            onClick={() => preview({ kind: 'refresh', version: view.version })}
            aria-label="다시 읽기"
            title="다시 읽기"
            disabled={disabled}
          >
            <RefreshCw size={16} />
          </button>
          {!view.redirect && (
            <button
              className="subtle"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => save(excerpt || view.text)}
              disabled={!canQuote}
            >
              <BookmarkPlus size={16} />
              {excerpt ? '선택 부분 저장' : '인용 저장'}
            </button>
          )}
          {ask && !view.redirect && (
            <button
              className="primary sf-ask"
              type="button"
              aria-label={name + '에게 물어보기'}
              aria-describedby="sf-quote-hint"
              title={name + '에게 물어보기'}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => ask(excerpt || view.text)}
              disabled={!canQuote}
            >
              <MessageCircleQuestion size={16} />
              <span>
                <b>{name}</b>에게 물어보기
              </span>
            </button>
          )}
        </div>
      </div>
      <div className="sf-columns">
        <section className="sf-reading" aria-label="읽은 본문">
          <pre ref={body}>
            {view.text ||
              (web
                ? '본문을 찾지 못했습니다. 사용 가능한 링크를 확인해 주세요.'
                : '비어 있는 문서입니다.')}
          </pre>
          {view.text && !view.redirect && (
            <p className="sf-help" id="sf-quote-hint">
              {excerpt === null ? (
                '인용할 글자를 본문 안에서만 선택해 주세요.'
              ) : ask ? (
                <>
                  {!excerpt && '일부만 인용하려면 본문을 드래그하세요. '}
                  물어보기를 누르면 {excerpt ? '선택한 부분과' : '표시된 본문 전체와'} 출처를
                  보관함에 저장하고 대화 초안에 첨부해요. 전송은 직접 눌러 주세요.
                </>
              ) : (
                '본문을 드래그하면 선택한 부분만 인용할 수 있어요.'
              )}
            </p>
          )}
        </section>
        <aside className="sf-actions">
          <h3>
            {web ? <ExternalLink size={15} /> : <MousePointer2 size={15} />}
            {web ? '검색과 링크' : '창에서 할 수 있는 일'} <small>{controls.length}</small>
          </h3>
          {controls.length === 0 && (
            <p className="sf-help">
              {web
                ? '안전하게 열 수 있는 링크나 검색창이 없어요.'
                : '현재 창은 읽기만 가능해요. 안전하게 변경할 수 있는 요소가 없습니다.'}
            </p>
          )}
          <div className={controls[0]?.action === 'click' ? 'sf-keypad' : 'sf-control-list'}>
            {controls.map((item) => (
              <Control
                key={item.key}
                item={item}
                view={view}
                disabled={disabled}
                preview={preview}
              />
            ))}
          </div>
        </aside>
      </div>
    </>
  )
}

function Reader({
  characterId,
  initialUrl,
  task,
  onSave,
  assistantName,
  onAsk,
  mode,
  reset
}: BrowserProps & {
  mode: Mode
  reset: (mode: Mode) => void
}) {
  const [session, setSession] = useState<SurfaceSession>()
  const [url, setUrl] = useState(initialUrl ?? '')
  const [receipt, setReceipt] = useState<SurfaceReceipt>()
  const [proposal, setProposal] = useState<SurfacePreview>()
  const [windows, setWindows] = useState<WindowChoice[]>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const mounted = useRef(true)
  const lock = useRef(false)
  const view = receipt?.view
  const disabled = !session || !!busy || !!proposal
  const web = mode === 'web'
  const supported = !!session?.windowsAvailable

  useEffect(() => {
    mounted.current = true
    let alive = true
    const opening = window.aibo.invoke<SurfaceSession>('surface:start', { characterId })
    void opening
      .then((value) => {
        if (alive) setSession(value)
      })
      .catch((failure) => {
        if (alive) setError(errorMessage(failure))
      })
    return () => {
      alive = false
      mounted.current = false
      void opening
        .then(({ id }) => window.aibo.invoke('surface:close', { session: id }))
        .catch(() => {})
    }
  }, [characterId])

  async function run(label: string, work: (session: string) => Promise<void>) {
    if (!session || lock.current) return
    lock.current = true
    setBusy(label)
    setError('')
    try {
      await work(session.id)
    } catch (failure) {
      if (mounted.current) setError(errorMessage(failure))
    } finally {
      lock.current = false
      if (mounted.current) setBusy('')
    }
  }

  const preview: Preview = (args) => {
    void run('대상 확인 중', async (session) => {
      const next = await window.aibo.invoke<SurfacePreview>('surface:preview', { ...args, session })
      if (mounted.current) setProposal(next)
    })
  }
  function commit() {
    if (!proposal) return
    setProposal(undefined)
    void run('결과를 읽는 중', async (session) => {
      const next = await window.aibo.invoke<SurfaceReceipt>('surface:commit', {
        session,
        token: proposal.token
      })
      if (!mounted.current) return
      setReceipt(next)
      setWindows(undefined)
      if (next.view?.kind === 'web') setUrl(next.view.source)
    })
  }
  function cancel() {
    if (!proposal || !session) return
    setProposal(undefined)
    void window.aibo
      .invoke('surface:cancel', { session: session.id, token: proposal.token })
      .catch(() => {})
  }
  function back() {
    if (!view?.canGoBack) return
    void run('이전 문서 여는 중', async (session) => {
      const prior = await window.aibo.invoke<SurfaceReceipt>('surface:back', {
        session,
        version: view.version
      })
      if (mounted.current) {
        setReceipt(prior)
        setUrl(prior.view?.source ?? '')
      }
    })
  }
  function list() {
    setWindows(undefined)
    void run('지원 창 찾는 중', async (session) => {
      const choices = await window.aibo.invoke<WindowChoice[]>('surface:windows', { session })
      if (mounted.current) setWindows(choices)
    })
  }
  function save(excerpt: string, destination: BrowserProps['onSave']) {
    if (!view) return
    void run('인용 저장 중', async () => {
      const title = view.title
        .replace(/[\\/:*?"<>|\r\n]/g, ' ')
        .trim()
        .slice(0, 70)
      await destination(title || '화면 인용', surfaceCitation(view, excerpt))
    })
  }
  return (
    <section className="sf-reader" aria-label="웹과 컴퓨터">
      <header className="sf-toolbar">
        <div className="sf-modes" role="group" aria-label="읽을 대상">
          <button
            type="button"
            aria-pressed={web}
            onClick={() => {
              if (!web) reset('web')
            }}
          >
            <Globe2 size={16} />
            공개 웹
          </button>
          <button
            type="button"
            aria-pressed={!web}
            onClick={() => {
              if (web) reset('window')
            }}
          >
            <Monitor size={16} />내 컴퓨터
          </button>
        </div>
        <div className="sf-toolbar-end">
          <span className="sf-protection">
            <ShieldCheck size={16} /> {web ? '분리된 세션' : '선택한 창만'}
          </span>
          {(view || busy || windows || error || receipt) && (
            <button className="subtle" type="button" onClick={() => reset(mode)}>
              <X size={15} />
              작업 닫기
            </button>
          )}
        </div>
      </header>
      <div className="sf-scroll">
        <div className="sf-content">
          {task && (
            <details className="sf-task">
              <summary>대화에서 가져온 요청</summary>
              <p>{task}</p>
            </details>
          )}
          {web ? (
            <Address
              url={url}
              setUrl={setUrl}
              preview={preview}
              disabled={disabled}
              back={view?.canGoBack ? back : undefined}
            />
          ) : (
            supported && (
              <div className="sf-window-list">
                <div className="sf-list-top">
                  <span>메모장과 계산기 창의 제목만 가져옵니다.</span>
                  <button className="primary" disabled={disabled} onClick={list}>
                    <Search size={16} />
                    지원 창 찾기
                  </button>
                </div>
                {windows?.length === 0 && (
                  <p className="sf-help">
                    지원되는 창이 없어요. 창을 열고 최소화를 해제해 주세요. 일부 버전과 민감한
                    제목은 제외됩니다.
                  </p>
                )}
                {windows?.map((choice) =>
                  choice.ambiguous ? (
                    <p className="sf-help" role="status" key={choice.id}>
                      <strong>
                        {choice.app} · {choice.title}
                      </strong>
                      <br />
                      제목이 같은 창이 여러 개예요. 사용할 창만 남기고 나머지는 최소화한 뒤 다시
                      찾아 주세요.
                    </p>
                  ) : (
                    <button
                      className="sf-link"
                      key={choice.id}
                      disabled={disabled}
                      onClick={() => preview({ kind: 'inspect', id: choice.id })}
                    >
                      <span>
                        <small>{choice.app}</small>
                        <strong>{choice.title}</strong>
                      </span>
                      <ChevronRight size={16} />
                    </button>
                  )
                )}
              </div>
            )
          )}
          <div aria-live="polite">
            {busy ? (
              <div className="sf-note">
                <LoaderCircle className="sf-loader" size={17} />
                {busy}…
              </div>
            ) : error ? (
              <div className="sf-note sf-alert" role="alert">
                <CircleAlert size={17} />
                {error}
              </div>
            ) : (
              receipt &&
              (view?.kind === 'window' || !receipt.verified) && (
                <div className={'sf-note' + (receipt.verified ? '' : ' sf-check')}>
                  {receipt.verified ? <Check size={17} /> : <CircleAlert size={17} />}
                  {receipt.notice}
                </div>
              )
            )}
          </div>
          {view ? (
            <Snapshot
              key={view.version}
              view={view}
              preview={preview}
              save={(text) => save(text, onSave)}
              assistantName={assistantName}
              ask={onAsk && ((text) => save(text, onAsk))}
              disabled={disabled}
            />
          ) : (
            session && <Start mode={mode} available={supported} />
          )}
        </div>
      </div>
      {proposal && <Approval proposal={proposal} cancel={cancel} approve={commit} />}
    </section>
  )
}

function Operation({ props }: { props: BrowserProps }) {
  const [step, setStep] = useState<{ number: number; mode: Mode }>({
    number: 0,
    mode:
      !props.initialUrl && /컴퓨터|윈도우|메모장|계산기|windows|notepad/i.test(props.task ?? '')
        ? 'window'
        : 'web'
  })
  return (
    <Reader
      key={step.number}
      {...props}
      initialUrl={step.number ? '' : props.initialUrl}
      mode={step.mode}
      reset={(mode) => setStep((old) => ({ number: old.number + 1, mode }))}
    />
  )
}

export function Browser(props: BrowserProps) {
  return (
    <Operation
      key={JSON.stringify([props.characterId, props.initialUrl, props.task])}
      props={props}
    />
  )
}
