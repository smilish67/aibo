import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronRight,
  FilePenLine,
  RefreshCw,
  Search,
  ShieldCheck
} from 'lucide-react'
import { diffLines } from 'diff'
import {
  scopeLabel,
  wikiKinds,
  wikiStates,
  WIKI_EDIT_LIMIT,
  type ConnectedWiki,
  type WikiConnection,
  type WikiDocument,
  type WikiList,
  type WikiReview,
  type WikiSource
} from '../../../shared/knowledge'
import { errorText, Modal, useDesk } from '../app'
import { Aside, Blank, call, Failure, Reading, stamp, useRequest } from './common'
import { KnowledgeSettings } from './Settings'

function Changes({ before, after }: { before: string; after: string }) {
  const parts = useMemo(
    () => diffLines(before, after, { timeout: 80, maxEditLength: 1200 }),
    [before, after]
  )
  if (!parts)
    return (
      <>
        <h3>수정 전</h3>
        <pre className="ks-diff">{before}</pre>
        <h3>수정 후</h3>
        <pre className="ks-diff">{after}</pre>
      </>
    )
  return (
    <pre aria-label="변경 내용" className="ks-diff">
      {parts.map((part, index) =>
        part.added ? (
          <ins key={index}>{part.value}</ins>
        ) : part.removed ? (
          <del key={index}>{part.value}</del>
        ) : (
          <span key={index}>{part.value}</span>
        )
      )}
    </pre>
  )
}

function WikiEditor({
  sessionId,
  doc,
  close,
  saved
}: {
  sessionId: string
  doc: WikiDocument
  close: () => void
  saved: (value: WikiDocument) => void
}) {
  const [body, edit] = useState(doc.body)
  const [reason, setReason] = useState('')
  const [review, show] = useState<WikiReview | null>(null)
  const [latest, compare] = useState<WikiDocument>()
  const [ack, confirm] = useState(false)
  const [discard, prompt] = useState(false)
  const { busy, issue, run, mounted } = useRequest()
  useEffect(() => {
    if (!review) return
    const { reviewId } = review
    return () => {
      void call('discardWiki', { sessionId, reviewId }).catch(() => {})
    }
  }, [review, sessionId])
  const cancel = () => {
    if (busy) return
    if (discard) prompt(false)
    else if (doc.body !== body || reason.trim()) prompt(true)
    else close()
  }
  const prepare = () =>
    void run(async () => {
      const result = await call<WikiReview>('prepareWiki', {
        sessionId,
        key: doc.key,
        version: doc.version,
        body,
        reason
      })
      if (mounted.current) {
        show(result)
        confirm(false)
      } else void call('discardWiki', { sessionId, reviewId: result.reviewId }).catch(() => {})
    })
  const submit = () =>
    void run(async () => {
      if (!review || !ack) return
      try {
        const result = await call<WikiDocument>('publishWiki', {
          sessionId,
          reviewId: review.reviewId,
          approved: true
        })
        if (mounted.current) saved(result)
      } catch (error) {
        if (mounted.current) {
          show(null)
          confirm(false)
        }
        throw error
      }
    })
  return (
    <Modal
      className="ks-modal ks-editor"
      wide
      title={review ? '위키에 반영할 변경 확인' : '위키 문서 수정'}
      onClose={cancel}
      actions={
        discard ? (
          <>
            <strong>수정한 원고를 버릴까요?</strong>
            <button className="subtle" onClick={cancel}>
              계속 작성
            </button>
            <button className="primary danger" onClick={close}>
              버리고 닫기
            </button>
          </>
        ) : (
          <>
            <button className="light" disabled={busy} onClick={cancel}>
              취소
            </button>
            {review ? (
              <>
                <button
                  className="subtle"
                  disabled={busy}
                  onClick={() => {
                    show(null)
                    confirm(false)
                  }}
                >
                  다시 편집
                </button>
                <button className="primary" disabled={!ack || busy} onClick={submit}>
                  <Check size={15} />
                  {busy ? '확인 중…' : '위키에 반영'}
                </button>
              </>
            ) : (
              <button
                className="primary"
                disabled={busy || !!latest || !body.trim() || body === doc.body || !reason.trim()}
                onClick={prepare}
              >
                변경 확인
              </button>
            )}
          </>
        )
      }
    >
      <p className="fine">
        {doc.scope} / {doc.key} · {doc.version.slice(0, 10)} · {wikiKinds[doc.kind]} ·{' '}
        {wikiStates[doc.confirmation]}
      </p>
      <Failure text={issue} />
      {review ? (
        <>
          <p className="hint">
            전체 문서를 교체합니다. 기존 출처 {doc.sources.length}건, 확인 상태와 공개 범위를
            유지해요. 새로 추가하는 내용도 해당 범위에서 읽을 수 있어요.
          </p>
          <p>
            <b>수정 이유</b> · {review.reason}
          </p>
          <Changes before={review.before.body} after={review.after} />
          <label className="ks-check">
            <input
              type="checkbox"
              checked={ack}
              disabled={discard || busy}
              onChange={(e) => confirm(e.target.checked)}
            />
            기존 출처와 맞는 내용이며 위 변경을 Makara에 바로 반영합니다.
          </label>
        </>
      ) : (
        <>
          <p className="hint">
            맞춤법이나 기존 근거에 맞는 표현을 보완하세요. 새 출처, 결정이나 공개 범위 변경은
            Makara에서 관리하세요.
          </p>
          <label className="field">
            문서 전체
            <textarea
              disabled={busy || discard}
              rows={10}
              data-focus
              value={body}
              maxLength={WIKI_EDIT_LIMIT}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          <label className="field">
            수정 이유
            <input
              disabled={busy || discard}
              value={reason}
              maxLength={500}
              placeholder="어떤 내용을 고쳤나요?"
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          {issue && (
            <button
              className="subtle"
              disabled={discard || busy}
              onClick={() =>
                void run(async () => {
                  const value = await call<WikiDocument>('wikiRead', { sessionId, key: doc.key })
                  if (mounted.current) compare(value.version !== doc.version ? value : undefined)
                })
              }
            >
              최신 원문과 비교
            </button>
          )}
          {latest && (
            <>
              <p className="hint">
                다른 버전이 저장됐어요. 필요한 문장을 복사한 뒤 창을 닫고 최신 원문을 다시 열어
                수정하세요.
              </p>
              <Changes before={latest.body} after={body} />
            </>
          )}
        </>
      )}
    </Modal>
  )
}

function Evidence({ sessionId, doc }: { sessionId: string; doc: WikiDocument }) {
  const [selected, choose] = useState<WikiSource>()
  const { run, issue, busy, mounted } = useRequest()
  const inspect = (id: string) =>
    void run(async () => {
      choose(undefined)
      const result = await call<WikiSource>('wikiSource', {
        sessionId,
        key: doc.key,
        version: doc.version,
        id
      })
      if (mounted.current) choose(result)
    })
  return (
    <Aside title={'근거 출처 ' + doc.sources.length + '건'}>
      <p className="hint">등록된 출처를 선택하면 같은 범위에서 원문을 확인해요.</p>
      <div className="row wrap ks-sources">
        {doc.sources.map((id, index) => (
          <button
            key={id}
            disabled={busy}
            aria-pressed={selected?.id === id}
            onClick={() => inspect(id)}
            className="subtle"
          >
            출처 {index + 1} · {id.slice(0, 8)}
          </button>
        ))}
      </div>
      <Failure text={issue} />
      {selected && (
        <>
          <p className="fine">
            {selected.uttered && '발언 ' + stamp(selected.uttered) + ' · '}
            {selected.occurred && '사건 ' + stamp(selected.occurred) + ' · '}기록{' '}
            {stamp(selected.recorded)}
          </p>
          <pre className="ks-source">{selected.text}</pre>
          {selected.truncated && <p className="hint">긴 출처의 앞부분 60,000자만 보여 드려요.</p>}
        </>
      )}
    </Aside>
  )
}
function Shelf({ info }: { info: ConnectedWiki }) {
  const { go, notify } = useDesk()
  const { sessionId, scope } = info
  const [query, search] = useState('')
  const [result, list] = useState<WikiList>()
  const [doc, select] = useState<WikiDocument>()
  const [writing, edit] = useState(false)
  const [focus, narrow] = useState(false)
  const { busy, issue, run, mounted } = useRequest()
  const find = () =>
    void run(async () => {
      narrow(false)
      list(undefined)
      select(undefined)
      const next = await call<WikiList>('wikiSearch', { sessionId, query })
      if (mounted.current) list(next)
    })
  const read = (key: string) =>
    void run(async () => {
      select(undefined)
      const next = await call<WikiDocument>('wikiRead', { sessionId, key })
      if (mounted.current) {
        select(next)
        narrow(true)
      }
    })
  const editAllowed =
    !!doc && info.allowEdit && !!doc.sources.length && doc.body.length <= WIKI_EDIT_LIMIT
  return (
    <div className="ks-grid" data-view={focus}>
      <aside className="ks-rail" aria-label="Makara 문서 목록">
        <div className="ks-filter">
          <button className="ks-bound" onClick={() => go('settings', { tab: 'knowledge' })}>
            <ShieldCheck size={16} />
            <span className="clip grow">{scopeLabel(scope)}</span>
            <span className="fine">{info.allowEdit ? '수정 허용' : '읽기 전용'}</span>
            <ChevronRight size={14} />
          </button>
          <form
            className="ks-search"
            onSubmit={(e) => {
              e.preventDefault()
              find()
            }}
          >
            <Search size={15} />
            <input
              aria-label="위키 본문 검색"
              type="search"
              maxLength={500}
              value={query}
              placeholder="위키 본문 검색"
              onChange={(e) => search(e.target.value)}
            />
            <button type="submit" disabled={busy} className="link-button">
              검색
            </button>
          </form>
        </div>
        <Failure text={issue} />
        {busy && (
          <p className="ks-count fine" role="status">
            Makara에서 확인하고 있어요…
          </p>
        )}
        {result ? (
          <>
            <p className="ks-count fine">
              문서 {result.items.length}개{result.truncated && ' · 일부 결과만 표시'}
            </p>
            <div className="ks-index">
              {result.items.map((item) => (
                <button
                  key={item.key}
                  disabled={busy}
                  aria-pressed={doc?.key === item.key}
                  onClick={() => read(item.key)}
                >
                  <div className="row">
                    <span className="fine grow clip">{item.key}</span>
                    {item.stale && <span className="ks-stale">검토 필요</span>}
                  </div>
                  <strong>{item.title}</strong>
                  <p>{item.excerpt}</p>
                  {item.truncated && <small>원문 일부</small>}
                </button>
              ))}
              {!result.items.length && <p className="empty">조건과 권한에 맞는 문서가 없어요.</p>}
            </div>
          </>
        ) : (
          !busy && (
            <div className="ks-load">
              <p className="hint">
                검색어를 입력하거나 현재 범위에서 허용된 문서 목록을 불러오세요.
              </p>
              <button className="subtle" onClick={find}>
                <BookOpen size={15} />
                {query ? '검색하기' : '문서 목록 불러오기'}
              </button>
            </div>
          )
        )}
      </aside>
      <div className="ks-page">
        {!doc ? (
          <Blank>
            <p>{busy ? '문서를 확인하고 있어요…' : '목록에서 읽을 위키 문서를 선택해 주세요.'}</p>
            <p className="fine">
              위키 내용은 이 서재의 통합 검색과 대화에 자동으로 들어가지 않아요.
            </p>
            {focus && (
              <button className="subtle" onClick={() => narrow(false)}>
                목록으로
              </button>
            )}
          </Blank>
        ) : (
          <>
            <div className="ks-toolbar">
              <button
                className="icon-button ks-return"
                aria-label="문서 목록으로"
                onClick={() => narrow(false)}
              >
                <ArrowLeft size={16} />
              </button>
              <span className="grow fine clip">
                {doc.scope} / {doc.key}
              </span>
              <button
                className="icon-button"
                onClick={() => read(doc.key)}
                aria-label="원문 새로고침"
              >
                <RefreshCw size={16} />
              </button>
              {editAllowed && (
                <button className="subtle" onClick={() => edit(true)}>
                  <FilePenLine size={15} />
                  문서 수정
                </button>
              )}
            </div>
            <article className="ks-page-content" key={doc.version}>
              <div className="row wrap">
                <span className="ks-kind">{wikiKinds[doc.kind]}</span>
                <span className="ks-state">{wikiStates[doc.confirmation]}</span>
                {doc.stale && <span className="ks-stale">오래된 자료 · 현재 상황 확인 필요</span>}
              </div>
              <h2>{doc.title}</h2>
              <p className="fine">
                수정 {stamp(doc.modified)} · 버전 {doc.version.slice(0, 10)}
              </p>
              {(doc.occurred || doc.uttered) && (
                <p className="fine">
                  {doc.occurred && '사건 ' + stamp(doc.occurred)}{' '}
                  {doc.uttered && '발언 ' + stamp(doc.uttered)}
                </p>
              )}
              <Reading body={doc.body} title={doc.title} />
              {doc.reason && <Aside title="마지막 변경 이유">{doc.reason}</Aside>}
              <Evidence sessionId={sessionId} doc={doc} />
              {info.allowEdit && !editAllowed && (
                <p className="hint">근거 출처가 있는 60,000자 이내 문서만 수정할 수 있어요.</p>
              )}
            </article>
            {writing && (
              <WikiEditor
                sessionId={sessionId}
                doc={doc}
                close={() => edit(false)}
                saved={(next) => {
                  select(next)
                  edit(false)
                  list(
                    (prev) =>
                      prev && {
                        ...prev,
                        items: prev.items.map((item) =>
                          item.key === next.key
                            ? {
                                ...item,
                                title: next.title,
                                excerpt: next.excerpt,
                                stale: next.stale,
                                modified: next.modified
                              }
                            : item
                        )
                      }
                  )
                  notify('Makara에 저장된 새 버전을 확인했어요.')
                }}
              />
            )}
          </>
        )}
      </div>
    </div>
  )
}
export function Wiki() {
  const [info, change] = useState<WikiConnection>()
  const [issue, fail] = useState('')
  useEffect(() => {
    let live = true
    call<WikiConnection>('status')
      .then((next) => {
        if (live) change(next)
      })
      .catch((error) => {
        if (live) fail(errorText(error))
      })
    return () => {
      live = false
    }
  }, [])
  if (issue)
    return (
      <Blank>
        <Failure text={issue} />
      </Blank>
    )
  if (!info) return <Blank>연결 상태를 확인하고 있어요…</Blank>
  return info.connected && info.scope ? (
    <Shelf key={info.sessionId} info={info} />
  ) : (
    <div className="ks-pref-wrap">
      <KnowledgeSettings inline onChange={change} />
    </div>
  )
}
