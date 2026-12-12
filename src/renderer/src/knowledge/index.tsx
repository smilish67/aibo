import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  GitFork,
  LockKeyhole,
  Plus,
  RefreshCw,
  ScrollText,
  Search,
  Settings2,
  Star,
  Trash2
} from 'lucide-react'
import {
  newDraft,
  noteKinds,
  type LocalNote,
  type NoteKind,
  type NoteList
} from '../../../shared/knowledge'
import { sliceAtCodeUnitLimit as clip } from '../../../shared/text/surrogate-safe-text-slice'
import { errorText, useDesk, useEvents } from '../app'
import { Blank, Bookplate, call, Failure, Kind } from './common'
import { Editor, type EditIntent } from './Editor'
import { Details } from './Details'
import { Wiki } from './Wiki'
import './knowledge.css'

export { KnowledgeSettings } from './Settings'

const LIMIT = 30
const templates = [
  { kind: 'decision', Icon: GitFork, title: '결정 기록', text: '무엇을 왜 선택했는지' },
  { kind: 'evidence', Icon: ScrollText, title: '출처·근거', text: '확인한 자료와 문장' },
  { kind: 'bookmark', Icon: Bookmark, title: '북마크', text: '나중에 다시 볼 자료' }
] as const
function fromTask(text: string): EditIntent {
  const line = text
    .trim()
    .split(/\r?\n/, 1)[0]
    .replace(/^#{1,6}\s+/, '')
  return { draft: { ...newDraft(), title: clip(line, 90), body: text } }
}

export function KnowledgeView() {
  const { route } = useDesk()
  return <Library key={route.seq} />
}
function Library() {
  const { route, go, notify } = useDesk()
  const routeId = route.tab && /^[\da-f-]{36}$/i.test(route.tab) ? route.tab : ''
  const [wiki, showWiki] = useState(route.tab === 'wiki' && !route.task)
  const [change, edit] = useState<EditIntent | null>(() =>
    route.task ? fromTask(route.task) : route.tab === 'new' ? { draft: newDraft() } : null
  )
  const [query, search] = useState('')
  const [project, setProject] = useState<string>()
  const [kind, setKind] = useState<NoteKind | ''>('')
  const [pinned, setPinned] = useState(false)
  const [trash, showTrash] = useState(false)
  const [offset, page] = useState(0)
  const [target, choose] = useState(routeId)
  const [note, read] = useState<LocalNote>()
  const [epoch, reload] = useState(0)
  const [incoming, updateList] = useState(0)
  const listed = useRef('')
  const [focused, focus] = useState(!!routeId)
  const [list, store] = useState<NoteList>()
  const [issue, fail] = useState('')
  const [readIssue, readFail] = useState('')
  const [loading, setLoading] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const filter = !!(query || kind || project !== undefined || pinned)
  const active = target || list?.items[0]?.id
  const current = note?.id === active && note?.trashed === trash ? note : undefined
  const reset = (clear = false) => {
    if (clear) {
      setKind('')
      setProject(undefined)
      search('')
      setPinned(false)
    }
    choose('')
    focus(false)
    page(0)
  }
  const start = (kind: NoteKind = 'note') =>
    edit({
      draft: {
        ...newDraft(),
        project: project || '',
        kind,
        state: kind === 'memory' ? 'inferred' : 'unsure'
      }
    })
  const sync = () => reload((value) => value + 1)
  // The assistant may add a note while an editor or a search is active. Keep
  // the current document, editor and filters instead of navigating to it.
  useEvents((event) => {
    if (event.kind !== 'records' || event.view !== 'knowledge' || wiki) return
    if (!target && current && !loading) choose(current.id)
    updateList((value) => value + 1)
  })
  const saved = (next: LocalNote) => {
    edit(null)
    reset(true)
    showTrash(false)
    choose(next.id)
    read(next)
    focus(true)
    sync()
    notify('노트를 저장했어요. · v' + next.revision)
  }
  useEffect(() => {
    if (wiki) return
    let live = true
    const listKey = JSON.stringify([query, project, kind, pinned, trash, offset, epoch])
    setLoading(true)
    const timer = setTimeout(
      () => {
        call<NoteList>('list', {
          query,
          project,
          kind: kind || undefined,
          pinned,
          trash,
          limit: LIMIT,
          offset
        })
          .then((data) => {
            if (!live) return
            store(data)
            fail('')
            if (ref.current && listed.current !== listKey) ref.current.scrollTop = 0
            listed.current = listKey
          })
          .catch((error) => {
            if (live) {
              fail(errorText(error))
              store(undefined)
            }
          })
          .finally(() => {
            if (live) setLoading(false)
          })
      },
      query ? 130 : 0
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [wiki, query, project, kind, pinned, trash, offset, epoch, incoming])
  useEffect(() => {
    if (wiki) return
    let live = true
    readFail('')
    if (!active) {
      read(undefined)
      return
    }
    call<LocalNote>('read', { id: active })
      .then((data) => {
        if (!live) return
        if (data.trashed !== trash) {
          readFail('노트 위치가 변경됐어요. 목록을 새로 고쳐 주세요.')
          return
        }
        read(data)
      })
      .catch((error) => {
        if (live) {
          read(undefined)
          readFail(errorText(error))
        }
      })
    return () => {
      live = false
    }
  }, [active, trash, wiki, epoch])
  const empty = !filter && !trash && !target && list?.total === 0 && !loading
  function toggleTrash() {
    reset(true)
    store(undefined)
    showTrash(!trash)
  }
  return (
    <section className="ks" aria-label="지식 서재">
      <header className="ks-head">
        <h1>
          <Bookplate small />
          지식 서재
        </h1>
        <nav className="segment" aria-label="서재 종류">
          <button aria-pressed={!wiki} onClick={() => showWiki(false)}>
            내 노트
          </button>
          <button aria-pressed={wiki} onClick={() => showWiki(true)}>
            Makara 위키
          </button>
        </nav>
        <div className="grow" />
        <div className="ks-head-actions">
          <button
            className="icon-button"
            aria-label="서재 연결 설정"
            title="서재 연결 설정"
            onClick={() => go('settings', { tab: 'knowledge' })}
          >
            <Settings2 size={18} />
          </button>
          {!wiki && (
            <>
              <button
                className="icon-button"
                title={trash ? '내 노트로' : '휴지통'}
                aria-label={trash ? '내 노트로' : '휴지통'}
                aria-pressed={trash}
                onClick={toggleTrash}
              >
                {trash ? <ArrowLeft size={17} /> : <Trash2 size={17} />}
              </button>
              {!trash && (
                <button className="primary" onClick={() => start()}>
                  <Plus size={17} />새 노트
                </button>
              )}
            </>
          )}
        </div>
      </header>
      {wiki ? (
        <Wiki />
      ) : issue ? (
        <Blank>
          <Failure text={issue} />
          <button className="subtle" onClick={sync}>
            다시 시도
          </button>
        </Blank>
      ) : empty ? (
        <div className="ks-first">
          <Bookplate />
          <h2>어떤 기록을 남길까요?</h2>
          <p className="explain">개인 노트와 프로젝트의 결정을 이 기기에서 모아 보세요.</p>
          <div className="ks-templates">
            {templates.map(({ kind, Icon, title, text }) => (
              <button key={kind} className={'ks-kind-' + kind} onClick={() => start(kind)}>
                <Icon size={19} />
                <span>
                  <b>{title}</b>
                  <small>{text}</small>
                </span>
                <ArrowUpRight size={15} />
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="ks-grid" data-view={focused}>
          <aside className="ks-rail" aria-label="노트 목록">
            <div className="ks-filter">
              <div className="ks-search">
                <Search size={16} />
                <input
                  type="search"
                  placeholder={trash ? '휴지통에서 찾기' : '제목, 본문, 출처 찾기'}
                  aria-label="노트 검색"
                  value={query}
                  maxLength={500}
                  onChange={(e) => {
                    search(e.target.value)
                    reset()
                  }}
                />
                <button
                  className="icon-button"
                  onClick={() => {
                    choose('')
                    sync()
                  }}
                  disabled={loading}
                  aria-label="목록 새로고침"
                >
                  <RefreshCw size={14} />
                </button>
              </div>
              <div className="ks-filters">
                <select
                  aria-label="노트 위치"
                  value={project === undefined ? 'all' : 'group:' + project}
                  onChange={(e) => {
                    setProject(e.target.value === 'all' ? undefined : e.target.value.slice(6))
                    reset()
                  }}
                >
                  <option value="all">모든 위치</option>
                  <option value="group:">개인</option>
                  {list?.projects.map((item) => (
                    <option value={'group:' + item} key={item}>
                      {item}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="노트 분류"
                  value={kind}
                  onChange={(e) => {
                    setKind(e.target.value as NoteKind | '')
                    reset()
                  }}
                >
                  <option value="">전체 분류</option>
                  {Object.entries(noteKinds).map(([value, label]) => (
                    <option value={value} key={value}>
                      {label}
                    </option>
                  ))}
                </select>
                <button
                  className="icon-button ks-star"
                  aria-pressed={pinned}
                  title="즐겨찾기만 보기"
                  aria-label="즐겨찾기만 보기"
                  onClick={() => {
                    setPinned(!pinned)
                    reset()
                  }}
                >
                  <Star size={16} fill={pinned ? 'currentColor' : 'none'} />
                </button>
              </div>
            </div>
            <div className="ks-count between">
              <span>
                {trash ? '휴지통' : filter ? '검색 결과' : '모든 노트'} {list?.total ?? 0}
              </span>
              {filter && (
                <button className="link-button" onClick={() => reset(true)}>
                  초기화
                </button>
              )}
            </div>
            <div ref={ref} className="ks-index" aria-busy={loading}>
              {list?.items.map((item) => (
                <button
                  key={item.id}
                  aria-pressed={active === item.id}
                  onClick={() => {
                    choose(item.id)
                    focus(true)
                  }}
                >
                  <div className="row">
                    <Kind value={item.kind} />
                    <span className="fine grow clip">{item.project || '개인'}</span>
                    {item.private && <LockKeyhole size={13} aria-label="서재 전용" />}
                    {item.pinned && <Star size={14} className="ks-pinned" fill="currentColor" />}
                  </div>
                  <strong>{item.title}</strong>
                  <p>{item.excerpt}</p>
                </button>
              ))}
              {!loading && list?.total === 0 && (
                <p className="empty fine">
                  {trash && !filter ? '휴지통이 비어 있어요.' : '조건에 맞는 노트가 없어요.'}
                </p>
              )}
            </div>
            {!!list && list.total > LIMIT && (
              <div className="ks-pagination">
                <button
                  className="icon-button"
                  disabled={!offset}
                  aria-label="이전 노트 목록"
                  onClick={() => {
                    page(offset - LIMIT)
                    choose('')
                  }}
                >
                  <ChevronLeft size={17} />
                </button>
                <span>
                  {1 + offset / LIMIT} / {Math.ceil(list.total / LIMIT)}
                </span>
                <button
                  className="icon-button"
                  disabled={offset + LIMIT >= list.total}
                  aria-label="다음 노트 목록"
                  onClick={() => {
                    page(offset + LIMIT)
                    choose('')
                  }}
                >
                  <ChevronRight size={17} />
                </button>
              </div>
            )}
          </aside>
          {current && !readIssue ? (
            <Details
              key={current.id + '-' + current.revision}
              note={current}
              edit={edit}
              back={() => focus(false)}
              saved={saved}
              removed={(op) => {
                reset(true)
                read(undefined)
                showTrash(op === 'purge')
                sync()
                notify(
                  op === 'purge'
                    ? '노트와 모든 버전을 삭제했어요.'
                    : op === 'trash'
                      ? '휴지통으로 옮겼어요.'
                      : '서재로 복구했어요.'
                )
              }}
            />
          ) : (
            <div className="ks-page">
              <Blank>
                {readIssue ? (
                  <>
                    <Failure text={readIssue} />
                    <button
                      className="subtle"
                      onClick={() => {
                        reset(true)
                        sync()
                      }}
                    >
                      목록으로
                    </button>
                  </>
                ) : (
                  <p>{loading ? '노트를 찾고 있어요…' : '노트를 선택하면 여기에 표시해요.'}</p>
                )}
              </Blank>
            </div>
          )}
        </div>
      )}
      {change && (
        <Editor
          change={change}
          projects={list?.projects ?? []}
          close={() => edit(null)}
          saved={saved}
        />
      )}
    </section>
  )
}
