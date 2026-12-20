// Navigation row and local address handling adapted from Orca 2f5fbb38.
// Copyright (c) 2026 Lovecast Inc. See public/ORCA-LICENSE.txt and docs/ux/local-web.md.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Copy, Globe, Pin, RefreshCw, X } from 'lucide-react'
import type { Tab } from '@aibo/protocol'
import { useHost, webUrl } from './shared'
import './local-web.css'

type Bounds = Pick<DOMRect, 'x' | 'y' | 'width' | 'height'>
type Command = 'back' | 'forward' | 'stop' | 'reload' | 'hardReload' | 'focus'
type Page = {
  type: 'state'
  url: string
  back: boolean
  forward: boolean
  loading: boolean
  error: '' | 'load' | 'blocked'
}
type Shortcut = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>
type Message = Page | { type: 'rejected' } | ({ type: 'key' } & Shortcut)
declare global {
  interface Window {
    aiboWeb?: {
      listen(id: string, callback: (message: Message) => void): () => void
      navigate(id: string, url: string): void
      command(id: string, action: Command): void
      place(id: string, rect: Bounds | null): void
      close(id: string): void
    }
  }
}

const overlays = [
  'dialog[open]',
  ':popover-open',
  '[aria-modal=true]',
  '[role=dialog]',
  '[role=menu]',
  '[role=listbox]',
  '[data-aibo-web-overlay]',
  '.aibo-gate',
  '.d-global'
].join(',')

function obscured() {
  return Array.from(document.querySelectorAll(overlays)).some((el) => el.getClientRects().length)
}

// Native child views paint above the entire renderer. Reserve resize handles and
// the bottom of the pane for messages, and detach entirely for transient UI.
function track(slot: HTMLElement, place: (rect: Bounds | null) => void) {
  let dragging = false
  let captured = false
  let previous = ''
  let frame = 0
  function measure(): Bounds | null {
    if (
      dragging ||
      captured ||
      slot.closest('[inert],[hidden]') ||
      obscured() ||
      !slot.checkVisibility()
    )
      return null
    const box = slot.getBoundingClientRect()
    const x = Math.max(0, box.left),
      y = Math.max(0, box.top)
    let right = Math.min(innerWidth, box.right),
      bottom = Math.min(innerHeight, box.bottom)
    for (const el of document.querySelectorAll('.d-resize,.d-toast,[role=separator],[role=tooltip]')) {
      const r = el.getBoundingClientRect()
      if (r.right <= x || r.left >= right || r.bottom <= y || r.top >= bottom) continue
      if (r.height > r.width) {
        if (r.left > x) right = r.left
        else return null
      } else bottom = r.top
    }
    if (right - x < 2 || bottom - y < 2) return null
    for (const px of [x + 1, (x + right) / 2, right - 1])
      for (const py of [y + 1, (y + bottom) / 2, bottom - 1])
        if (document.elementFromPoint(px, py) !== slot) return null
    return { x, y, width: right - x, height: bottom - y }
  }
  function update() {
    const rect = measure()
    const key = JSON.stringify(rect)
    if (key === previous) return
    previous = key
    place(rect)
  }
  function schedule() {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0
        update()
      })
  }
  function interaction(event: Event) {
    if (event.type === 'gotpointercapture') captured = true
    if (event.type === 'lostpointercapture') captured = false
    if (event.type.startsWith('drag') || event.type === 'drop') {
      if (event.type === 'dragleave' && (event as DragEvent).relatedTarget) return
      dragging = ['dragstart', 'dragenter', 'dragover'].includes(event.type)
    }
    update()
  }
  const events = [
    'gotpointercapture',
    'lostpointercapture',
    'dragstart',
    'dragenter',
    'dragover',
    'dragleave',
    'dragend',
    'drop',
    'toggle'
  ]
  const resize = new ResizeObserver(update)
  resize.observe(slot)
  const mutations = new MutationObserver(schedule)
  mutations.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: [
      'hidden',
      'open',
      'inert',
      'class',
      'style',
      'aria-expanded',
      'data-aibo-web-overlay'
    ]
  })
  for (const name of events) document.addEventListener(name, interaction, true)
  window.addEventListener('scroll', schedule, true)
  window.addEventListener('resize', schedule)
  update()
  return () => {
    cancelAnimationFrame(frame)
    mutations.disconnect()
    resize.disconnect()
    for (const name of events) document.removeEventListener(name, interaction, true)
    window.removeEventListener('scroll', schedule, true)
    window.removeEventListener('resize', schedule)
    place(null)
  }
}

function address(value: string) {
  const raw = value.trim()
  if (!raw || /[\\\u0000-\u001f]/.test(raw)) return
  if (/^https?:\/\//i.test(raw)) return webUrl(raw)
  const local = /^(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\])(?::\d+)?(?:[/?#]|$)/i
  if (/^[a-z][\w+.-]*:/i.test(raw) && !/^[\w.-]+:\d+(?:[/?#]|$)/.test(raw)) return
  return webUrl((local.test(raw) ? 'http://' : 'https://') + raw)
}

type Props = {
  tab: Tab
  patch: (data: Partial<Tab>) => void
  active: boolean
  p: string
  requestId?: string
}

// Desk.restore reinserts the exact closed Tab object. Its identity belongs to
// one user's project area in this window, even if other tabs have the same ID.
// Let the Undo snapshot own the lifetime of the edit. Never serialize it.
const addressEdits = new WeakMap<Tab, { text: string; start: number; end: number }>()

export function LocalWeb({ tab, patch, active, p, requestId }: Props) {
  const { notify, run, writable, insert } = useHost()
  const api = window.aiboWeb
  const [id] = useState(() => crypto.randomUUID())
  const [page, setPage] = useState<Page>()
  const [draft, edit] = useState(() => addressEdits.get(tab)?.text)
  const submitted = useRef<string | undefined>(undefined)
  const [invalid, reject] = useState(false)
  const [pinning, setPinning] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const slot = useRef<HTMLDivElement>(null)
  const started = useRef(false)
  const handled = useRef<string | undefined>(undefined)
  const current = page?.url ?? tab.url ?? ''
  const ready = !!page && !page.error && !page.loading
  const editing = draft !== undefined
  const currentShown = ready && (!editing || draft === current)
  const command = (action: Command) => api?.command(id, action)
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
  function submit() {
    const url = address(draft ?? current)
    reject(!url)
    if (!url) return select()
    submitted.current = url
    api?.navigate(id, url)
  }
  function reload(hard = false) {
    if (page?.error) api?.navigate(id, current)
    else if (page) command(hard ? 'hardReload' : 'reload')
  }
  function shortcut(event: Shortcut) {
    const key = event.key.toLowerCase()
    if (event.altKey && key === 'arrowleft') command('back')
    else if (event.altKey && key === 'arrowright') command('forward')
    else if (event.altKey || (!(event.ctrlKey || event.metaKey) && key !== 'f5')) return false
    else if (key === 'l') select()
    else if (key === 'r' || key === 'f5') reload(event.shiftKey)
    else return false
    return true
  }

  // Keep the window subscription stable when patch() updates the parent's tab list.
  const receive = useRef<(m: Message) => void>(() => {})
  receive.current = (m) => {
    if (m.type === 'rejected') {
      submitted.current = undefined
      reject(true)
      if (active) select()
      return
    }
    if (m.type === 'key') {
      if (active && !obscured() && !shortcut(m))
        window.dispatchEvent(new KeyboardEvent('keydown', { ...m, cancelable: true }))
      return
    }
    setPage(m)
    // A retry, redirect or late response must not consume a newer edit.
    if (submitted.current === m.url) {
      submitted.current = undefined
      edit(undefined)
    }
    if (m.loading || m.error) return
    // Query strings and fragments can contain sign-in responses. Keep them
    // within the live tab instead of automatically syncing them to Core.
    const url = new URL(m.url)
    const saved = url.origin + url.pathname
    if (saved !== tab.url) patch({ url: saved, title: url.hostname.slice(0, 200) })
  }
  useLayoutEffect(() => {
    if (!api) return
    const stop = api.listen(id, (m) => receive.current(m))
    return () => {
      stop()
      api.close(id)
      started.current = false
    }
  }, [api, id])
  useEffect(() => {
    if (!active || started.current) return
    started.current = true
    if (tab.url) {
      const url = address(tab.url)
      if (url) api?.navigate(id, url)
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
    if (page?.error === 'load' && page.url === tab.url) api?.navigate(id, page.url)
  }, [active, requestId, page, tab.url, api, id])
  useLayoutEffect(() => {
    if (api && active && ready && slot.current) return track(slot.current, (rect) => api.place(id, rect))
  }, [id, api, active, ready])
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

  const reloadLabel = page?.loading ? '중지' : page?.error ? '다시 시도' : '새로고침'
  const pin = '보드에 링크 카드로 저장'
  const copy = '주소 복사'
  return (
    <section className="d-browser d-local-web" aria-label="웹 브라우저">
      <form
        className="d-row d-toolbar"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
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
        <input
          ref={input}
          aria-label="웹 주소"
          aria-invalid={invalid}
          placeholder="웹 주소 입력"
          autoComplete="off"
          spellCheck={false}
          className="d-grow"
          value={draft ?? current}
          onFocus={(event) => event.target.select()}
          onChange={(event) => {
            submitted.current = undefined
            edit(event.target.value)
            reject(false)
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Escape') {
              event.preventDefault()
              submitted.current = undefined
              edit(undefined)
              reject(false)
              if (draft === undefined && ready) command('focus')
            }
          }}
        />
        <button type="submit" title="이동" aria-label="이동" disabled={!api}>
          <ArrowRight />
        </button>
        <button
          type="button"
          title={copy}
          aria-label={copy}
          disabled={!currentShown}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(current)
              notify('주소를 복사했습니다.')
            } catch {
              if (input.current?.value === current && input.current.checkVisibility()) {
                select()
                notify('선택한 주소를 직접 복사하세요.')
              } else notify('주소를 복사할 수 없습니다.')
            }
          }}
        >
          <Copy />
        </button>
        {writable && (
          <button
            type="button"
            title={pin}
            aria-label={pin}
            disabled={!currentShown || pinning}
            onClick={() => {
              setPinning(true)
              run(
                () =>
                  insert(p, 'material', {
                    url: current,
                    title: new URL(current).hostname.slice(0, 200),
                    summary: current
                  }).finally(() => setPinning(false)),
                '보드에 링크를 저장했습니다.'
              )
            }}
          >
            <Pin />
          </button>
        )}
      </form>
      {invalid && (
        <p role="alert">
          사용자 정보가 없는 HTTP 또는 HTTPS 주소를 입력하세요. 아이보 내부 주소는 열 수 없습니다.
        </p>
      )}
      {ready ? (
        <div
          className="d-web-slot"
          ref={slot}
          role="region"
          aria-label="웹 페이지"
          tabIndex={0}
          onFocus={() => command('focus')}
        />
      ) : (
        <div className="d-empty" role={page?.error ? 'alert' : 'status'}>
          <Globe />
          {!api
            ? '로컬 브라우저를 시작할 수 없습니다.'
            : page?.error === 'blocked'
              ? '이 주소로 이동할 수 없습니다. 다른 주소를 입력하세요.'
              : page?.error
                ? '페이지를 열 수 없습니다. 주소와 연결을 확인한 후 다시 시도하세요.'
                : page?.loading
                  ? '페이지를 여는 중…'
                  : '주소를 입력해 웹 페이지를 여세요.'}
        </div>
      )}
    </section>
  )
}
