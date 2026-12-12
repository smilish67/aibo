import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  FilePlus2,
  Blocks,
  ArrowUpRight,
  ArrowRight,
  BookMarked,
  CalendarDays,
  CheckSquare2,
  ClipboardList,
  FileText,
  History,
  MessageSquare,
  Monitor,
  Search,
  Send,
  Timer,
  UsersRound,
  WandSparkles
} from 'lucide-react'
import { ipc, Modal, useDesk, errorText } from '../app'
import {
  permitted,
  preferences,
  sources,
  type Hit,
  type Source,
  type ResultSet
} from '../../../shared/guide'
import { dayOf, clock } from '../../../shared/schedule'
import { substitute } from '../../../shared/guide'
import { useEvidence } from './Evidence'
import './links.css'

const icons = {
  connectors: Blocks,
  chats: MessageSquare,
  tasks: CheckSquare2,
  team: UsersRound,
  files: FileText,
  knowledge: BookMarked,
  schedule: CalendarDays,
  people: WandSparkles,
  focus: Timer,
  activity: History,
  locations: Monitor,
  memory: ClipboardList
}

export function useHit() {
  const { who, state, activate, open, go, run, notify, insert, close } = useDesk()
  const visit = (hit: Hit) => {
    if (!permitted(who, hit.source)) {
      notify('현재 캐릭터의 비서 설정에서 이 도구를 켜 주세요.')
      return
    }
    switch (hit.source) {
      case 'locations':
        if (hit.view) go(hit.view, { tab: hit.tab })
        return
      case 'people':
        return run(() => activate(hit.id))
      case 'memory':
        return go('studio', { studioId: who.id, tab: 'memory' })
      case 'chats':
        if (
          !hit.owner ||
          !state.chats.some((c) => c.id === hit.id && c.owner === hit.owner) ||
          (hit.owner !== who.id && !preferences(who).allChats)
        ) {
          notify('이 캐릭터로 확인할 수 없는 대화예요.')
          return
        }
        return run(() => activate(hit.owner!, hit.id, { message: hit.message }))
      case 'schedule': {
        const event = state.schedule.find((e) => e.id === hit.id)
        if (!event) {
          notify('원래 일정을 찾지 못했어요.')
          return
        }
        open({ type: 'event', event })
        return
      }
      case 'focus':
        return open({ type: 'focus' })
      case 'files':
        if (hit.file) open({ type: 'file', file: hit.file })
        return
      case 'team':
        return go('team', { jobId: hit.id })
      case 'connectors':
      case 'tasks':
      case 'knowledge':
      case 'activity':
        return go(hit.source, { tab: hit.id })
    }
  }
  const draft = (hit: Hit) => {
    if (!permitted(who, hit.source)) return
    close()
    if (hit.file) insert({ files: [hit.file] })
    else
      insert({
        text:
          '다음 자료를 참고해 주세요.\n\n[' +
          sources[hit.source] +
          '] ' +
          hit.title +
          (preferences(who).excerpts && hit.excerpt ? '\n> ' + hit.excerpt : '')
      })
  }
  return { visit, draft }
}

const hitKey = (hit: Hit) => [hit.source, hit.id, hit.message].join('-')
export function Links({
  items,
  show = 4,
  preview = false
}: {
  items: Hit[]
  show?: number
  preview?: boolean
}) {
  const { visit, draft } = useHit()
  const { who } = useDesk()
  const [more, set] = useState(false)
  const hits = items.filter(
    (h) =>
      permitted(who, h.source) &&
      (h.source !== 'chats' || h.owner === who.id || preferences(who).allChats) &&
      (h.source !== 'team' || h.owner === who.id)
  )
  if (!hits.length) return null
  return (
    <div className="source-links">
      {hits.slice(0, more ? hits.length : show).map((hit) => {
        const Icon = icons[hit.source]
        return (
          <div key={hitKey(hit)} className="source-row">
            <button className="source-link" onClick={() => visit(hit)} title={hit.title}>
              <Icon size={16} />
              <div className="grow">
                <span className="clip">
                  <small>{sources[hit.source]}</small> {hit.title}
                </span>
                {(preview || more) && preferences(who).excerpts && !!hit.excerpt && (
                  <p className="clip">{hit.excerpt}</p>
                )}
              </div>
              <ArrowUpRight size={14} />
            </button>
            {hit.source !== 'locations' && (
              <button
                className="icon-button"
                title="대화 초안에 담기"
                aria-label={hit.title + ' 대화 초안에 담기'}
                onClick={() => draft(hit)}
              >
                <Send size={14} />
              </button>
            )}
          </div>
        )
      })}
      {hits.length > show && (
        <button className="link-button" onClick={() => set(!more)}>
          {more ? '접기' : hits.length - show + '개 더 보기'}
        </button>
      )}
    </div>
  )
}

export function SearchAll({ initial = '' }: { initial?: string }) {
  const { who, open, notify, go, state, insert, now, close } = useDesk()
  const { visit, draft } = useHit()
  const { preview, toolbar, toggle, addButton, canCollect } = useEvidence()
  const [q, set] = useState(initial),
    [area, filter] = useState<Source | ''>('')
  const [results, fill] = useState<ResultSet>({ results: [], warnings: [] })
  const [busy, wait] = useState(true),
    [index, select] = useState(0)
  const list = useRef<HTMLDivElement>(null),
    field = useRef<HTMLInputElement>(null)
  const owner = who.id
  useEffect(() => {
    let live = true
    wait(true)
    const timer = setTimeout(
      () => {
        ipc<ResultSet>('guide:search', { owner, query: q, source: area || undefined, limit: 50 })
          .then((result) => {
            if (!live) return
            fill(result)
            select(0)
            wait(false)
            if (list.current) list.current.scrollTop = 0
          })
          .catch((e) => {
            if (live) {
              notify(errorText(e))
              fill({ results: [], warnings: [] })
              wait(false)
            }
          })
      },
      q ? 160 : 0
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [q, area, owner, who.rev, notify])
  const rows = results.results
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      close()
      return
    }
    if (e.nativeEvent.isComposing || busy || !rows.length) return
    if (e.key === 'Enter') {
      e.preventDefault()
      if (e.ctrlKey || e.metaKey) toggle(rows[index], q)
      else if (e.shiftKey) draft(rows[index])
      else visit(rows[index])
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = (rows.length + index + (e.key === 'ArrowDown' ? 1 : -1)) % rows.length
      select(next)
      list.current?.children[next]?.scrollIntoView({ block: 'nearest' })
    }
  }
  const zone = state.settings.timezone
  const available = Object.keys(sources).filter((s) => permitted(who, s as Source)) as Source[]
  if (preview) return preview
  return (
    <Modal key="search" title="작업실에서 찾기" wide className="all-search">
      <div className="find-input">
        <Search size={18} />
        <input
          type="search"
          aria-label="작업실 검색"
          placeholder="대화, 자료, 할 일, 설정 찾기"
          value={q}
          ref={field}
          role="combobox"
          aria-expanded="true"
          aria-controls="work-find-list"
          aria-activedescendant={rows[index] ? 'hit-' + index : undefined}
          onKeyDown={keys}
          onChange={(e) => set(e.target.value)}
          data-focus
          maxLength={400}
        />
        <select
          aria-label="검색 범위"
          value={area}
          onChange={(e) => {
            filter(e.target.value as Source | '')
            field.current?.focus()
          }}
        >
          <option value="">전체</option>
          {available.map((k) => (
            <option value={k} key={k}>
              {sources[k]}
            </option>
          ))}
        </select>
      </div>
      {!q && !area && !!state.settings.workspace.shortcuts.length && (
        <div className="find-shortcuts">
          {state.settings.workspace.shortcuts.map((item) => (
            <button
              key={item.label}
              title={item.text}
              onClick={() =>
                insert({
                  text: substitute(item.text, who.name, dayOf(now, zone), clock(now, zone))
                })
              }
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
      <div className="between">
        <span className="fine" aria-live="polite">
          {busy
            ? '찾는 중…'
            : !area && !q
              ? '바로 열기'
              : rows.length + '개 표시 · ' + who.name + '의 검색 범위'}
        </span>
        <button className="link-button" onClick={() => open({ type: 'search' })}>
          보관함과 표시한 대화 <ArrowRight size={14} />
        </button>
      </div>
      <div
        className="find-list"
        id="work-find-list"
        ref={list}
        role="listbox"
        aria-label="검색 결과"
        aria-busy={busy}
      >
        {!busy &&
          rows.map((hit, i) => {
            const Icon = icons[hit.source]
            return (
              <div
                className="find-row"
                role="option"
                aria-selected={i === index}
                key={hitKey(hit)}
                id={'hit-' + i}
              >
                <button onClick={() => visit(hit)} onFocus={() => select(i)}>
                  <Icon size={17} />
                  <div className="grow">
                    <b className="clip">{hit.title}</b>
                    {hit.excerpt && hit.source !== 'locations' && (
                      <span className="clip">{hit.excerpt}</span>
                    )}
                  </div>
                  <small>{sources[hit.source]}</small>
                </button>
                {addButton(hit, q)}
                {hit.source !== 'locations' && (
                  <button
                    className="icon-button"
                    aria-label={hit.title + ' 첨부'}
                    title="대화 초안에 담기"
                    onClick={() => draft(hit)}
                  >
                    <Send size={15} />
                  </button>
                )}
              </div>
            )
          })}
        {!busy && !rows.length && (
          <div className="empty">
            <Search size={24} />
            <b>맞는 기록이 없어요.</b>
            <p>검색어를 줄이거나 다른 자료를 선택해 주세요.</p>
          </div>
        )}
      </div>
      {results.warnings.map((w) => (
        <p className="hint" key={w}>
          {w}
        </p>
      ))}
      {toolbar}
      <div className="between">
        <div className="find-hint fine">
          <span>↑ ↓ 이동　Enter 열기</span>
          {canCollect && (
            <span>
              <FilePlus2 size={14} />
              Ctrl+Enter 자료 모으기
            </span>
          )}
          <span>Shift+Enter 초안</span>
        </div>
        <button className="link-button" onClick={() => go('settings', { tab: 'guide' })}>
          검색 설정
        </button>
      </div>
    </Modal>
  )
}
