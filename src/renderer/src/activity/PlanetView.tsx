import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ChevronRight,
  History,
  LoaderCircle,
  LockKeyhole,
  Plug,
  Search,
  Unplug
} from 'lucide-react'
import {
  defaultPlanetariumPort,
  elapsedLabel,
  type PlanetSession,
  type PlanetList,
  type PlanetEvent,
  type PlanetPage
} from '../../../shared/activity'
import { clock, dayOf, prettyDay } from '../../../shared/schedule'
import { errorText, ipc, useDesk } from '../app'

const labels = { request: '요청', tool: '도구 사용', answer: '응답', usage: '사용량 기록' }
const disconnect = (connection: string) =>
  void ipc('activity:planet-close', { connection }).catch(() => {})

export function PlanetView() {
  const { state } = useDesk()
  const zone = state.settings.timezone
  const stamp = (at: number) => prettyDay(dayOf(at, zone), true) + ' ' + clock(at, zone)
  const [listed, setList] = useState<PlanetList>()
  const [selection, setSelection] = useState<PlanetSession>()
  const [events, setEvents] = useState<PlanetEvent[]>([])
  const [more, setMore] = useState(false)
  const [port, change] = useState(String(defaultPlanetariumPort))
  const [titles, show] = useState(false)
  const [approved, agree] = useState(false)
  const [pending, setPending] = useState(false)
  const [busy, loading] = useState(false)
  const [failure, fail] = useState('')
  const [query, search] = useState('')
  const current = useRef('')
  const serial = useRef(0)
  const side = useRef<HTMLDivElement>(null)
  const expiry = useRef<number>(undefined)
  function end() {
    clearTimeout(expiry.current)
    if (current.current) disconnect(current.current)
    serial.current++
    current.current = ''
  }
  function close() {
    end()
    fail('')
    search('')
    agree(false)
    show(false)
    setList(undefined)
    setSelection(undefined)
    setEvents([])
    setMore(false)
    setPending(false)
    loading(false)
  }
  useEffect(() => () => end(), [])

  async function connect() {
    if (!approved || current.current) return
    const id = crypto.randomUUID()
    current.current = id
    setPending(true)
    fail('')
    expiry.current = window.setTimeout(
      () => {
        close()
        fail('10분이 지나 연결을 닫았어요. 필요한 경우 다시 열어 주세요.')
      },
      10 * 60 * 1000
    )
    try {
      const source = await ipc<PlanetList>('activity:planet-open', {
        connection: id,
        port: Number(port),
        titles,
        approved: true
      })
      if (current.current === id) setList(source)
    } catch (error) {
      if (current.current !== id) return
      end()
      fail(errorText(error))
    } finally {
      if (current.current === id || !current.current) setPending(false)
    }
  }

  async function inspect(item: PlanetSession, before = false) {
    const connection = current.current
    const token = ++serial.current
    if (!before) {
      setEvents([])
      setMore(false)
      setSelection(item)
      side.current?.scrollTo({ top: 0 })
      requestAnimationFrame(() => side.current?.focus({ preventScroll: true }))
    }
    fail('')
    loading(true)
    try {
      const response = await ipc<PlanetPage>('activity:planet-page', {
        connection,
        id: item.id,
        before
      })
      if (serial.current !== token || current.current !== connection) return
      setEvents((prev) => (before ? [...prev, ...response.events] : response.events))
      setMore(response.more)
    } catch (e) {
      if (serial.current === token) fail(errorText(e))
    } finally {
      if (serial.current === token) loading(false)
    }
  }

  if (!listed)
    return (
      <div className="av-connect-scroll">
        <section className="av-connect">
          <span className="av-plug">
            <Plug size={23} />
          </span>
          <h2>이 PC의 Planetarium 기록 보기</h2>
          <p className="explain">
            기존 Planetarium이 열려 있다면 작업 시간과 도구 사용 순서를 확인할 수 있어요. 아이보에서
            서비스를 시작하거나 기존 기록을 수정하지 않아요.
          </p>
          <fieldset disabled={pending}>
            <label className="av-port">
              로컬 포트
              <span>
                <span>127.0.0.1</span>
                <input
                  aria-label="로컬 포트"
                  type="number"
                  min={1024}
                  max={65535}
                  value={port}
                  onChange={(e) => {
                    change(e.target.value)
                    agree(false)
                  }}
                />
              </span>
            </label>
            <label>
              <input
                type="checkbox"
                checked={titles}
                onChange={(e) => {
                  show(e.target.checked)
                  agree(false)
                }}
              />
              세션 제목도 보기 <span className="hint">제목에 요청 내용이 포함될 수 있어요.</span>
            </label>
            <p className="hint">
              <LockKeyhole size={14} /> 서버 응답에 원문이나 경로가 포함될 수 있어요. 아이보는 이
              화면에 필요한 정보만 잠시 보관하고 검색과 요약에는 넣지 않아요. 이 탭을 떠나거나
              10분이 지나면 연결을 닫아요.
            </p>
            <label>
              <input type="checkbox" checked={approved} onChange={(e) => agree(e.target.checked)} />
              이 포트의 Planetarium을 신뢰하며 이번에만 기록을 조회할게요.
            </label>
          </fieldset>
          {failure && (
            <p role="alert" className="error-note">
              {failure}
            </p>
          )}
          <div className="row wrap">
            <button
              className="primary"
              onClick={() => void connect()}
              disabled={
                pending ||
                !approved ||
                !/^\d{4,5}$/.test(port) ||
                Number(port) < 1024 ||
                Number(port) > 65535
              }
            >
              {pending ? <LoaderCircle size={16} className="spin" /> : <History size={16} />}기록
              불러오기
            </button>
            {pending && (
              <button className="subtle" onClick={close}>
                취소
              </button>
            )}
          </div>
        </section>
      </div>
    )

  const rows = listed.sessions.filter((s) =>
    [s.agent, s.title, stamp(s.last)].join(' ').toLowerCase().includes(query.toLowerCase().trim())
  )
  return (
    <div className={'av-split' + (selection ? ' av-selected' : '')}>
      <div className="av-feed">
        <div className="between wrap av-connected">
          <b>이 PC에서 불러온 기록</b>
          <button className="subtle" onClick={close}>
            <Unplug size={15} />
            연결 닫기
          </button>
        </div>
        <div className="av-search">
          <Search size={16} />
          <input
            aria-label="불러온 세션 검색"
            maxLength={80}
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder={titles ? '앱, 날짜, 제목 찾기' : '앱이나 날짜 찾기'}
          />
        </div>
        <div className="av-caption">
          {listed.clipped ? '최근 500건 중 ' : ''}
          {rows.length}건 · 읽기 전용
        </div>
        <div className="av-sessions">
          {rows.map((row) => (
            <button
              key={row.id}
              aria-current={selection?.id === row.id}
              onClick={() => void inspect(row)}
            >
              <span className="grow">
                <b>{row.title || row.agent}</b>
                <small>
                  {row.title ? row.agent + ' · ' : ''}
                  {stamp(row.last)}
                </small>
                <small>
                  기록 {row.events.toLocaleString('ko-KR')}건 · 도구{' '}
                  {row.tools.toLocaleString('ko-KR')}회
                </small>
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
          {!rows.length && <p className="empty">표시할 기록이 없어요.</p>}
        </div>
      </div>
      <div className="av-side" ref={side} tabIndex={-1}>
        {selection ? (
          <aside className="av-detail" aria-label="Planetarium 기록 상세">
            <div className="between wrap">
              <button
                className="link-button"
                onClick={() => {
                  serial.current++
                  setSelection(undefined)
                  setEvents([])
                  fail('')
                  loading(false)
                }}
              >
                <ArrowLeft size={15} />
                목록으로
              </button>
              <button className="link-button" onClick={close}>
                <Unplug size={14} />
                연결 닫기
              </button>
            </div>
            <h2>{selection.title || selection.agent}</h2>
            <p className="hint">
              {selection.title ? selection.agent + ' · ' : ''}최근 {stamp(selection.last)}
            </p>
            {selection.first && selection.first <= selection.last && (
              <p className="fine">
                첫 기록부터 {elapsedLabel(selection.last - selection.first)} 경과
              </p>
            )}
            <section>
              <h3>기록 순서</h3>
              <p className="hint">최근 항목부터 표시해요. 메시지와 도구 입출력은 제외했어요.</p>
              {events.map((e, i) => (
                <div key={i} className="av-observation">
                  <time>
                    {dayOf(e.at, zone).slice(5)} {clock(e.at, zone)}
                  </time>
                  <span>{e.action ?? labels[e.type]}</span>
                  {e.failed && <span className="danger">중단·오류</span>}
                </div>
              ))}
              {!events.length && !busy && !failure && (
                <div className="empty">표시할 항목이 없어요.</div>
              )}
              {busy && (
                <p role="status" className="hint">
                  <LoaderCircle size={14} className="spin" /> 기록 확인 중
                </p>
              )}
              {failure && (
                <p role="alert" className="error-note">
                  {failure}
                </p>
              )}
              {(more || failure) && (
                <button
                  className="subtle av-more"
                  disabled={busy}
                  onClick={() => void inspect(selection, more)}
                >
                  {failure ? '다시 시도' : '이전 구간 더 보기'}
                </button>
              )}
            </section>
          </aside>
        ) : (
          <aside className="av-now av-next">
            <b>기록을 골라 자세히 보기</b>
            <p>
              선택한 세션의 작업 순서만 읽어 와요. 아이보의 활동 기록과 분리되며 여기에 저장되지
              않아요.
            </p>
          </aside>
        )}
      </div>
    </div>
  )
}
