import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  BookOpen,
  CalendarDays,
  ChevronRight,
  CircleAlert,
  ClipboardList,
  EyeOff,
  Files,
  FolderGit2,
  History,
  LoaderCircle,
  MessageCircle,
  Monitor,
  Plug,
  RefreshCw,
  Search,
  Settings2,
  SlidersHorizontal,
  Timer,
  UsersRound,
  X
} from 'lucide-react'
import {
  activityGroups,
  describeActivity,
  elapsedLabel,
  type ActivityDetail,
  type ActivityGroup,
  type ActivityPage
} from '../../../shared/activity'
import { clock, dayOf, dayTime, prettyDay, shift } from '../../../shared/schedule'
import { useDesk, useClock, ipc, errorText } from '../app'
import { CurrentWork, Details } from './Details'
import { PlanetView } from './PlanetView'
import './activity.css'
export { ActivitySettings } from './ActivitySettings'

const icons = {
  chat: MessageCircle,
  files: Files,
  knowledge: BookOpen,
  calendar: CalendarDays,
  project: FolderGit2,
  tasks: ClipboardList,
  team: UsersRound,
  surface: Monitor,
  connectors: Plug,
  focus: Timer
}

type Filter = {
  group: ActivityGroup | ''
  owner: string
  period: number
  status: 'error' | 'done' | ''
  hidden: boolean
  query: string
}
const clean: Filter = { group: '', owner: '', period: 0, status: '', hidden: false, query: '' }

function LocalView({ target }: { target?: string }) {
  const { state, go } = useDesk()
  const [filter, setFilter] = useState(clean)
  const [expanded, expand] = useState(false)
  const [page, setPage] = useState<ActivityPage>()
  const [refresh, reload] = useState(0)
  const [busy, wait] = useState(false)
  const [failure, fail] = useState('')
  const [selected, choose] = useState(target)
  const [detail, show] = useState<ActivityDetail>()
  const [missing, warn] = useState('')
  const feed = useRef<HTMLDivElement>(null)
  const side = useRef<HTMLDivElement>(null)
  const listRequest = useRef(0)
  const current = useClock(30000)
  const zone = state.settings.timezone
  const today = dayOf(current, zone)
  const previous = shift(today, -1)
  const filters = !!(
    filter.period ||
    filter.owner ||
    filter.group ||
    filter.status ||
    filter.hidden
  )
  const query = useMemo(
    () => ({
      query: filter.query,
      owner: filter.owner || undefined,
      group: filter.group || undefined,
      outcome: filter.status || undefined,
      hidden: filter.hidden,
      from: filter.period ? dayTime(shift(today, 1 - filter.period), '00:00', zone) : undefined
    }),
    [filter, today, zone]
  )

  const load = async (cursor?: string) => {
    const id = ++listRequest.current
    wait(true)
    fail('')
    try {
      const result = await ipc<ActivityPage>('activity:list', { ...query, cursor })
      if (listRequest.current !== id) return
      setPage((old) =>
        cursor && old ? { ...result, entries: [...old.entries, ...result.entries] } : result
      )
    } catch (e) {
      if (listRequest.current === id) fail(errorText(e))
    } finally {
      if (listRequest.current === id) wait(false)
    }
  }
  useEffect(() => {
    const token = setTimeout(() => void load(), filter.query ? 180 : 0)
    return () => {
      clearTimeout(token)
      listRequest.current++
    }
  }, [query, refresh])
  // A reply may complete while the user is reading. Refresh the first page without
  // replacing a longer timeline or interrupting an open detail.
  useEffect(() => {
    if (!page || selected || page.entries.length > 40) return
    const timer = setTimeout(() => {
      if (!document.hidden) reload((v) => v + 1)
    }, 15000)
    return () => clearTimeout(timer)
  }, [page, selected])
  useEffect(() => {
    if (!selected) return
    let active = true
    show(undefined)
    warn('')
    ipc<ActivityDetail>('activity:get', { id: selected, hidden: filter.hidden })
      .then((value) => {
        if (active) show(value)
      })
      .catch((e) => {
        if (active) warn(errorText(e))
      })
    return () => {
      active = false
    }
  }, [selected, refresh, filter.hidden])
  useEffect(() => {
    if (!selected) return
    side.current?.scrollTo({ top: 0 })
    side.current?.focus({ preventScroll: true })
  }, [selected])

  function reset(patch: Partial<Filter>) {
    listRequest.current++
    setPage(undefined)
    setFilter((old) => ({ ...old, ...patch }))
    choose(undefined)
    feed.current?.scrollTo({ top: 0 })
  }
  function close() {
    choose(undefined)
    const parent = feed.current
    requestAnimationFrame(() => {
      const source = Array.from(
        parent?.querySelectorAll<HTMLButtonElement>('[data-activity-id]') ?? []
      ).find((b) => b.dataset.activityId === selected)
      source?.focus({ preventScroll: true })
    })
  }
  function changed() {
    close()
    setPage(undefined)
    reload((v) => v + 1)
  }
  const profileNames = useMemo(
    () => new Map(state.profiles.map((p) => [p.id, p.name])),
    [state.profiles]
  )
  const entries = page?.entries ?? []
  const names = entries.map((e) => dayOf(e.at, zone))
  return (
    <div className={'av-split' + (selected ? ' av-selected' : '')}>
      <div className="av-feed" ref={feed}>
        <div className="av-filter">
          <div className="av-search">
            <Search size={16} />
            <input
              aria-label="활동 검색"
              placeholder="동작이나 도구 찾기"
              maxLength={120}
              value={filter.query}
              onChange={(e) => reset({ query: e.target.value })}
            />
            {filter.query && (
              <button
                className="icon-button"
                aria-label="검색어 지우기"
                onClick={() => reset({ query: '' })}
              >
                <X size={15} />
              </button>
            )}
          </div>
          <button
            className="subtle"
            aria-expanded={expanded}
            aria-controls="av-controls"
            data-active={filters}
            onClick={() => expand(!expanded)}
          >
            <SlidersHorizontal size={15} />
            필터{filters ? ' 적용 중' : ''}
          </button>
          <button
            className="icon-button"
            disabled={busy}
            title="새로고침"
            aria-label="활동 새로고침"
            onClick={() => reload((v) => v + 1)}
          >
            <RefreshCw size={16} className={busy ? 'spin' : ''} />
          </button>
        </div>
        {expanded && (
          <div className="av-controls" id="av-controls">
            <select
              aria-label="캐릭터"
              value={filter.owner}
              onChange={(e) => reset({ owner: e.target.value })}
            >
              <option value="">모든 캐릭터</option>
              {state.profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.archived ? ' · 보관됨' : ''}
                </option>
              ))}
            </select>
            <select
              aria-label="활동 종류"
              value={filter.group}
              onChange={(e) => reset({ group: e.target.value as Filter['group'] })}
            >
              <option value="">모든 활동</option>
              {Object.entries(activityGroups).map(([key, title]) => (
                <option key={key} value={key}>
                  {title}
                </option>
              ))}
            </select>
            <select
              aria-label="기록 기간"
              value={filter.period}
              onChange={(e) => reset({ period: Number(e.target.value) })}
            >
              <option value={0}>전체 기간</option>
              <option value={1}>오늘</option>
              <option value={7}>최근 7일</option>
              <option value={30}>최근 30일</option>
            </select>
            <select
              aria-label="처리 결과"
              value={filter.status}
              onChange={(e) => reset({ status: e.target.value as Filter['status'] })}
            >
              <option value="">모든 결과</option>
              <option value="done">처리됨</option>
              <option value="error">오류 발생</option>
            </select>
            <div className="between">
              <label>
                <input
                  type="checkbox"
                  checked={filter.hidden}
                  onChange={(e) => reset({ hidden: e.target.checked })}
                />
                숨긴 기록만
              </label>
              <button className="link-button" onClick={() => reset(clean)}>
                모두 초기화
              </button>
            </div>
          </div>
        )}
        {failure && (
          <p className="error-note" role="alert">
            {failure}
          </p>
        )}
        {page?.warning && (
          <p className="error-note" role="alert">
            {page.warning}
          </p>
        )}
        {page && !page.prefs.enabled && (
          <button className="av-paused" onClick={() => go('settings', { tab: 'activity' })}>
            새 활동 기록이 꺼져 있어요.
            <span>
              설정 열기
              <ChevronRight size={14} />
            </span>
          </button>
        )}
        <div className="av-caption">
          <span>
            {filter.hidden ? '숨긴 기록' : filters || filter.query ? '찾은 기록' : '최근 활동'}{' '}
            {page ? '\u00b7 ' + page.total.toLocaleString('ko-KR') + '건' : ''}
          </span>
          {filters && !expanded && (
            <button className="link-button" onClick={() => reset(clean)}>
              필터 해제
            </button>
          )}
        </div>
        <div aria-label="활동 시간순 목록" role="list" className="av-list" aria-busy={busy}>
          {entries.map((e, i) => {
            const { group, title, tool } = describeActivity(e.op)
            const Icon = icons[group]
            const day = names[i]
            return (
              <Fragment key={e.id}>
                {day !== names[i - 1] && (
                  <h3>
                    {day === today
                      ? '오늘'
                      : day === previous
                        ? '어제'
                        : prettyDay(day, day.slice(0, 4) !== today.slice(0, 4))}
                  </h3>
                )}
                <div role="listitem">
                  <button
                    className={'av-record ' + group}
                    data-activity-id={e.id}
                    aria-current={selected === e.id}
                    onClick={() => choose(e.id)}
                  >
                    <time dateTime={new Date(e.at).toISOString()}>{clock(e.at, zone)}</time>
                    <span className="av-tool">
                      <Icon size={16} />
                    </span>
                    <span className="av-copy">
                      <b>
                        {e.hidden && <EyeOff size={13} />} {title}
                      </b>
                      <span className="clip">
                        {profileNames.get(e.owner) ?? '이전 캐릭터'} · {tool}
                      </span>
                    </span>
                    <span className="av-elapsed">
                      {e.outcome === 'error' && (
                        <span>
                          <CircleAlert size={13} /> 오류
                        </span>
                      )}
                      {elapsedLabel(e.duration)}
                    </span>
                    <ChevronRight size={15} />
                  </button>
                </div>
              </Fragment>
            )
          })}
        </div>
        {!page && !failure && (
          <div className="empty" role="status">
            <LoaderCircle className="spin" size={18} />
            기록을 찾고 있어요.
          </div>
        )}
        {page && !entries.length && (
          <div className="empty av-empty">
            <History size={31} />
            {filters || filter.query ? (
              <>
                <b>조건에 맞는 기록이 없어요.</b>
                <button className="link-button" onClick={() => reset(clean)}>
                  전체 기록 보기
                </button>
              </>
            ) : (
              <>
                <b>아직 남긴 기록이 없어요.</b>
                <p className="hint">대화나 일정, 맡긴 작업의 움직임을 여기에 시간순으로 모아요.</p>
                <button className="subtle" onClick={() => go('chat')}>
                  대화 시작하기
                </button>
              </>
            )}
          </div>
        )}
        {page?.next && (
          <button className="subtle av-more" disabled={busy} onClick={() => void load(page.next)}>
            이전 기록 더 보기
          </button>
        )}
      </div>
      <div className="av-side" ref={side} tabIndex={-1}>
        {selected ? (
          detail?.entry.id === selected ? (
            <Details value={detail} select={choose} close={close} changed={changed} />
          ) : (
            <div className="av-detail">
              <button className="link-button" onClick={close}>
                <ArrowLeft size={15} />
                목록으로
              </button>
              {missing ? (
                <p className="error-note" role="alert">
                  {missing}
                </p>
              ) : (
                <p className="hint">기록을 열고 있어요.</p>
              )}
            </div>
          )
        ) : (
          <CurrentWork />
        )}
      </div>
    </div>
  )
}

export function ActivityView() {
  const { go, route } = useDesk()
  const [planet, setPlanet] = useState(route.tab === 'planetarium')
  useEffect(() => setPlanet(route.tab === 'planetarium'), [route.seq, route.tab])
  const target = route.tab && route.tab !== 'planetarium' ? route.tab : undefined
  return (
    <section className="av-root">
      <header className="av-head">
        <h1>활동 기록</h1>
        <div className="segment" role="group" aria-label="기록 출처">
          <button aria-pressed={!planet} onClick={() => setPlanet(false)}>
            아이보
          </button>
          <button aria-pressed={planet} onClick={() => setPlanet(true)}>
            Planetarium
          </button>
        </div>
        <button
          className="icon-button"
          title="활동 기록 설정"
          aria-label="활동 기록 설정"
          onClick={() => go('settings', { tab: 'activity' })}
        >
          <Settings2 size={19} />
        </button>
      </header>
      {planet ? <PlanetView /> : <LocalView key={route.seq} target={target} />}
    </section>
  )
}
