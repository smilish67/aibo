// Navigation row and local address handling adapted from Orca 2f5fbb38.
// Copyright (c) 2026 Lovecast Inc. See public/ORCA-LICENSE.txt and docs/ux/local-web.md.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { flushSync } from 'react-dom'
import {
  ArrowLeft,
  ArrowRight,
  Ellipsis,
  Globe,
  PictureInPicture2,
  RefreshCw,
  Search,
  Smartphone,
  X
} from 'lucide-react'
import { Favicon } from './agent-icon'
import type { Tab } from '@aibo/protocol'
import { useHost, useResource } from './shared'
import { projectPath } from '@aibo/client'
import { hue } from './shared'
import { scopeKey, scopePath } from './areas'
import { FindBar } from './find-bar'
import { address, favourites, forget, matching, plain, useVisits, type Visit } from './web-history'
import {
  obscured,
  PagePicture,
  track,
  useAddress,
  usePage,
  type Command,
  type Message,
  type Shortcut
} from './web-page'
import './local-web.css'

// Desk.restore reinserts the exact closed Tab object. Its identity belongs to
// one user's project area in this window, even if other tabs have the same ID.
// Let the Undo snapshot own the lifetime of the edit. Never serialize it.
const addressEdits = new WeakMap<Tab, { text: string; start: number; end: number }>()

type Props = {
  tab: Tab
  patch: (data: Partial<Tab>) => void
  active: boolean
  p: string
  areaId: string
  requestId?: string
  openTab: (url: string) => void
  /** Show this page on the canvas as well. */
  takeOut?: (url: string, title: string) => void
}

export function LocalWeb({ tab, patch, active, p, areaId, requestId, openTab, takeOut }: Props) {
  const { notify, run, writable, insert } = useHost()
  const api = window.aiboWeb
  const { state: page, page: web } = usePage(scopeKey(p, areaId) + '/' + tab.id, receive)
  useAddress(page, tab, patch)
  const [draft, edit] = useState(() => addressEdits.get(tab)?.text)
  const submitted = useRef<string | undefined>(undefined)
  const [invalid, reject] = useState(false)
  const [menu, show] = useState(false)
  const [finding, find] = useState<string>()
  const [count, tally] = useState<{ at: number; of: number }>()
  const [chosen, choose] = useState(-1)
  const [focused, focus] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const slot = useRef<HTMLDivElement>(null)
  const more = useRef<HTMLDivElement>(null)
  const started = useRef(false)
  const handled = useRef<string | undefined>(undefined)
  const visits = useVisits()
  const current = page?.url ?? tab.url ?? ''
  // Keep the page on screen while the next one loads, as every browser does.
  const [seen, see] = useState(false)
  const ready = !!page && !page.error && !page.afar && (seen || !page.loading)
  const editing = draft !== undefined
  const command = (action: Command) => web.command(action)
  const suggestions = focused && draft?.trim() ? matching(visits, draft) : []
  useLayoutEffect(() => {
    const field = input.current!
    if (!editing) {
      addressEdits.delete(tab)
      return
    }
    // The input is still attached during layout cleanup, even on Ctrl+W.
    return () => {
      addressEdits.set(tab, {
        text: field.value,
        start: field.selectionStart ?? field.value.length,
        end: field.selectionEnd ?? field.value.length
      })
    }
  }, [tab, editing])

  function select() {
    input.current?.focus()
    input.current?.select()
  }
  function go(value: string) {
    const url = address(value)
    reject(!url)
    if (!url) return select()
    submitted.current = url
    choose(-1)
    focus(false)
    if (!api) patch({ url: plain(url), title: new URL(url).hostname.slice(0, 200) })
    web.navigate(url)
  }
  function reload(hard = false) {
    if (page?.error) web.navigate(current)
    else if (page) command(hard ? 'hardReload' : 'reload')
  }
  function search(query: string, back = false) {
    find(query)
    if (!query) tally(undefined)
    web.find(query, back)
  }
  function shortcut(event: Shortcut) {
    const key = event.key.toLowerCase()
    const mod = event.ctrlKey || event.metaKey
    if (event.altKey && key === 'arrowleft') command('back')
    else if (event.altKey && key === 'arrowright') command('forward')
    else if (key === 'f12') command('inspect')
    else if (event.altKey || (!mod && key !== 'f5')) return false
    else if (key === 'l') select()
    else if (key === 'f') find((q) => q ?? '')
    else if (key === 'r' || key === 'f5') reload(event.shiftKey)
    else if (key === '=' || key === '+') command('zoomIn')
    else if (key === '-') command('zoomOut')
    else if (key === '0') command('zoomReset')
    else return false
    return true
  }

  function receive(m: Message) {
    if (m.type === 'rejected') {
      submitted.current = undefined
      reject(true)
      if (active) select()
      return
    }
    if (m.type === 'open') return openTab(m.url)
    if (m.type === 'found') return tally(m)
    if (m.type === 'key') {
      if (active && !obscured() && !shortcut(m))
        window.dispatchEvent(new KeyboardEvent('keydown', { ...m, cancelable: true }))
      return
    }
    if (m.error) see(false)
    else if (!m.loading) see(true)
    // A retry, redirect or late response must not consume a newer edit.
    if (submitted.current === m.url || (submitted.current && !m.loading && !m.error)) {
      submitted.current = undefined
      edit(undefined)
    }
  }
  useEffect(() => {
    if (!active || started.current) return
    started.current = true
    if (tab.url) {
      const url = address(tab.url)
      if (url) web.start(url)
      else reject(true)
    }
    const restored = addressEdits.get(tab)
    if (restored) {
      input.current?.focus()
      input.current?.setSelectionRange(restored.start, restored.end)
    } else if (!tab.url) select()
  }, [active, tab.url])
  useEffect(() => {
    if (!active || !requestId || handled.current === requestId) return
    handled.current = requestId
    // An explicit repeat can recover a failed navigation. Never submit an
    // address edit, reload a working page or retry a blocked redirect.
    if (page?.error === 'load' && page.url === tab.url) web.navigate(page.url)
  }, [active, requestId, page, tab.url, web])
  useLayoutEffect(() => {
    if (api && active && ready && slot.current)
      return track(
        slot.current,
        (rect, covered) => {
          if (covered) web.command('cover')
          else web.place(rect)
        },
        8
      )
  }, [web, api, active, ready])
  useEffect(() => {
    if (!active) return
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || obscured()) return
      if (
        event.target instanceof Element &&
        !input.current?.closest('section')?.contains(event.target) &&
        event.target.closest('input,textarea,[contenteditable=true]')
      )
        return
      if (shortcut(event)) event.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  useEffect(() => {
    if (!menu) return
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !more.current?.contains(e.target as Node))
        show(false)
    }
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('keydown', away, true)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      document.removeEventListener('keydown', away, true)
    }
  }, [menu])

  const reloadLabel = page?.loading ? '중지' : page?.error ? '다시 시도' : '새로고침'
  const out = '캔버스에 꺼내기'
  const name = () => (page?.title || new URL(current).hostname).slice(0, 200)
  const zoom = Math.round((page?.zoom ?? 1) * 100)
  const actions: [string, () => void][] = [
    ['페이지에서 찾기', () => find('')],
    [
      '주소 복사',
      () => void navigator.clipboard.writeText(current).then(() => notify('주소를 복사했어요.'), select)
    ],
    ['기본 브라우저로 열기', () => command('external')],
    ...(writable
      ? [
          [
            '링크만 캔버스에 남기기',
            () =>
              run(
                () =>
                  insert(p, 'material', {
                    url: current,
                    title: name(),
                    summary: new URL(current).hostname
                  }),
                '캔버스에 링크를 남겼어요.'
              )
          ] satisfies [string, () => void]
        ]
      : []),
    ['인쇄', () => command('print')],
    ['개발자 도구', () => command('inspect')]
  ]
  return (
    <section className="d-browser d-local-web" aria-label="웹 브라우저">
      <form
        className="d-web-bar"
        onSubmit={(event) => {
          event.preventDefault()
          go(suggestions[chosen]?.url ?? draft ?? current)
        }}
      >
        <button
          type="button"
          title="뒤로"
          aria-label="뒤로"
          disabled={!page?.back}
          onClick={() => command('back')}
        >
          <ArrowLeft />
        </button>
        <button
          type="button"
          title="앞으로"
          aria-label="앞으로"
          disabled={!page?.forward}
          onClick={() => command('forward')}
        >
          <ArrowRight />
        </button>
        <button
          type="button"
          title={reloadLabel}
          aria-label={reloadLabel}
          disabled={!page}
          onClick={() => (page?.loading ? command('stop') : reload())}
        >
          {page?.loading ? <X /> : <RefreshCw />}
        </button>
        <div className="d-web-address">
          <input
            ref={input}
            aria-label="웹 주소"
            aria-invalid={invalid}
            placeholder="검색하거나 주소 입력"
            autoComplete="off"
            spellCheck={false}
            value={
              draft ??
              (focused ? current : current.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))
            }
            onFocus={(event) => {
              const field = event.target
              // Selected at once, so the first key replaces the address, and again
              // after a click has put its caret down.
              flushSync(() => focus(true))
              field.select()
              const whole = field.value
              requestAnimationFrame(
                () => document.activeElement === field && field.value === whole && field.select()
              )
            }}
            onBlur={() => focus(false)}
            onChange={(event) => {
              submitted.current = undefined
              edit(event.target.value)
              choose(-1)
              reject(false)
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
              if (step && suggestions.length) {
                event.preventDefault()
                choose((n) => ((n + 1 + step + suggestions.length + 1) % (suggestions.length + 1)) - 1)
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                submitted.current = undefined
                edit(undefined)
                reject(false)
                if (draft === undefined && ready) command('focus')
              }
            }}
          />
          {suggestions.length > 0 && (
            <div className="d-web-suggest" role="listbox">
              {suggestions.map((v, i) => (
                <button
                  key={v.url}
                  type="button"
                  role="option"
                  aria-selected={i === chosen}
                  onPointerDown={(e) => {
                    e.preventDefault()
                    go(v.url)
                  }}
                >
                  <SiteIcon visit={v} />
                  <span className="d-truncate">{v.title}</span>
                  <small className="d-truncate">{v.url.replace(/^https?:\/\/(www\.)?/, '')}</small>
                </button>
              ))}
            </div>
          )}
          {page?.loading && <i className="d-web-progress" />}
        </div>
        {takeOut && (
          <button
            type="button"
            title={out}
            aria-label={out}
            disabled={!ready}
            onClick={() => takeOut(current, name())}
          >
            <PictureInPicture2 />
          </button>
        )}
        <div className="d-web-more" ref={more}>
          <button
            type="button"
            title="더 보기"
            aria-label="더 보기"
            aria-expanded={menu}
            disabled={!ready}
            onClick={() => show(!menu)}
          >
            <Ellipsis />
          </button>
          {menu && (
            <div className="desktop-menu" role="menu">
              <div className="d-web-zoom">
                크기
                <button type="button" aria-label="작게" onClick={() => command('zoomOut')}>
                  −
                </button>
                <button type="button" aria-label="원래 크기" onClick={() => command('zoomReset')}>
                  {zoom}%
                </button>
                <button type="button" aria-label="크게" onClick={() => command('zoomIn')}>
                  +
                </button>
              </div>
              <hr />
              {actions.map(([label, act]) => (
                <button
                  key={label}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    show(false)
                    act()
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </form>
      {finding !== undefined && (
        <div className="d-web-find">
          <FindBar
            query={finding}
            count={count}
            find={search}
            close={() => {
              search('')
              find(undefined)
              command('focus')
            }}
          />
        </div>
      )}
      {invalid && <p role="alert">열 수 없는 주소예요.</p>}
      {ready ? (
        <div
          className="d-web-slot"
          ref={slot}
          role="region"
          aria-label="웹 페이지"
          tabIndex={0}
          onFocus={() => command('focus')}
        >
          <PagePicture page={web} />
        </div>
      ) : page?.error || (!api && tab.url) ? (
        <div className="d-empty" role="alert">
          <Globe />
          {!api
            ? '웹 페이지는 PC 앱에서 열려요'
            : page?.error === 'blocked'
              ? '열 수 없는 주소예요'
              : '페이지에 연결하지 못했어요'}
          {api && page?.error === 'load' && <button onClick={() => reload()}>다시 시도</button>}
        </div>
      ) : page?.afar ? (
        <div className="d-empty" role="status">
          <Smartphone />
          휴대폰에서 쓰고 있어요
          <button onClick={() => command('fetch')}>여기서 하기</button>
        </div>
      ) : page?.loading || tab.url ? (
        <div className="d-empty" role="status" aria-label="여는 중" />
      ) : (
        <Start p={p} areaId={areaId} go={go} />
      )}
    </section>
  )
}

function SiteIcon({ visit }: { visit: Pick<Visit, 'url' | 'icon'> }) {
  const { host } = new URL(visit.url)
  return (
    <Favicon src={visit.icon}>
      <i className="d-site" style={{ '--hue': hue(host) } as CSSProperties}>
        {host.replace(/^www\./, '')[0]?.toUpperCase()}
      </i>
    </Favicon>
  )
}

type Server = { url: string; name: string }
/** A new tab offers where people actually go next. Layout after Orca v1.4.318. */
function Start({ p, areaId, go }: { p: string; areaId: string; go: (url: string) => void }) {
  const { workspace, notify } = useHost()
  const visits = useVisits()
  const servers = useResource<Server[]>(scopePath(projectPath(workspace.id, p) + '/servers', areaId))
  const top = favourites(visits)
  return (
    <div className="d-web-start">
      {!!servers.data?.length && (
        <div className="d-web-servers" role="group" aria-label="실행 중인 개발 서버">
          {servers.data.map((s) => (
            <button key={s.url} onClick={() => go(s.url)}>
              <i />
              <span className="d-truncate">{s.name}</span>
              <small>{new URL(s.url).host}</small>
            </button>
          ))}
        </div>
      )}
      {top.length > 0 ? (
        <div className="d-web-tiles">
          {top.map((v) => (
            <div key={v.url}>
              <button title={v.title} onClick={() => go(v.url)}>
                <SiteIcon visit={v} />
                <span className="d-truncate">{v.title}</span>
              </button>
              <button
                className="d-web-forget"
                title="지우기"
                aria-label={v.title + ' 지우기'}
                onClick={() => notify('지웠어요.', forget(v.url))}
              >
                <X />
              </button>
            </div>
          ))}
        </div>
      ) : (
        !servers.data?.length && (
          <div className="d-empty">
            <Search />
          </div>
        )
      )}
    </div>
  )
}
