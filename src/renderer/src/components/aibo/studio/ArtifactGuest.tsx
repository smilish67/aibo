import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { useWebviewDragPassthroughActive } from '@/components/browser-pane/host-guest/drag/use-webview-drag-passthrough-active'
import { ORCA_BROWSER_GUEST_WEB_PREFERENCES_ATTRIBUTE } from '../../../../../shared/browser/guest-lifecycle/browser-guest-web-preferences'
import {
  pluginFrameWindowOf,
  readPluginGuestMessage,
  type PluginFrameElement
} from '@/components/plugins/frames/plugin-frame-element'
import { currentPluginFrameTheme } from '@/components/plugins/frames/plugin-panel-design-token-css'
import { createPanelWatchdog } from '@/components/right-sidebar/plugin-panels/health/plugin-panel-watchdog'
import { artifactGuest } from '../../../../../shared/aibo/artifact-guest'
import { PLUGIN_FRAME_IPC_CHANNEL } from '../../../../../shared/plugins/frames/plugin-frame-guest'
import { type ArtifactViewProps, type ArtifactKind, isKind, projectContext } from './artifact'
import { readAccess, readState, writeState } from './artifact-access'
import { useTranslate } from '@/i18n/use-translate'

type Scoped = ArtifactViewProps & { preview?: boolean; scope: string }

function themeCss(): string {
  const { tokens, colorScheme } = currentPluginFrameTheme()
  return `:root{${tokens};color-scheme:${colorScheme};background:var(--orca-background);color:var(--orca-foreground);font:14px var(--orca-font-sans,sans-serif)}`
}

export function Guest({
  scope,
  context,
  app,
  preview,
  access,
  grants,
  onNavigate,
  fail
}: Scoped & {
  access: string | null
  grants: ArtifactKind[]
  fail: (message: string, local?: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const frame = useRef<PluginFrameElement | null>(null)
  const container = useRef<HTMLDivElement | null>(null)
  const ignorePointer = useWebviewDragPassthroughActive(true, { ignoreNativeDrags: true })
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(true)
  const projection = useMemo(() => projectContext(context, grants, scope), [context, grants, scope])
  const post = (message: unknown): void =>
    pluginFrameWindowOf(frame.current)?.postMessage(message, '*')
  const isCurrent = useEffectEvent((): boolean => Boolean(preview) || access === readAccess(scope))
  const start = useEffectEvent(() => {
    if (!isCurrent()) {
      return
    }
    post({
      type: 'start',
      html: app.versions[0].html,
      data: projection.data,
      saved: preview ? null : readState(scope),
      theme: themeCss()
    })
  })
  const fatal = useEffectEvent((error: string, local = false) => fail(error, local))
  const open = useEffectEvent((kind: unknown, id: unknown) => {
    if (!isCurrent() || !isKind(kind) || typeof id !== 'string') {
      return
    }
    const record = projection.records.get(id)
    if (!record || record.kind !== kind) {
      setNotice('이 항목을 열 수 없습니다. 자료 연결과 원문을 확인하세요.')
      return
    }
    onNavigate(kind, record.item.id)
  })
  useLayoutEffect(() => {
    const root = container.current
    if (!root || !isCurrent()) {
      return
    }
    // React Activity keeps DOM while hidden; owning the webview here guarantees guest disposal on hide.
    const element = document.createElement('webview')
    const guest = artifactGuest(scope)
    element.setAttribute('partition', guest.partition)
    element.setAttribute('webpreferences', ORCA_BROWSER_GUEST_WEB_PREFERENCES_ATTRIBUTE)
    element.setAttribute('aria-label', app.title)
    element.className = 'flex size-full min-h-0 border-0 bg-background'
    frame.current = element
    let consumedGesture = 0
    let started = false
    const watch = createPanelWatchdog({
      sendPing: (nonce) => post({ type: 'ping', nonce }),
      onUnresponsive: () => fatal('앱이 응답하지 않아 실행을 멈췄습니다.')
    })
    const timeout = window.setTimeout(
      () => fatal('앱이 시작되지 않았습니다. 코드와 실행 환경을 확인하세요.'),
      12000
    )
    const ready = (): void => {
      if (started) {
        return
      }
      started = true
      start()
    }
    const receive = (event: Event): void => {
      const message = readPluginGuestMessage(event, PLUGIN_FRAME_IPC_CHANNEL)
      if (!message || !isCurrent()) {
        return
      }
      const { data, gesture } = message
      if (!data || typeof data !== 'object' || !('type' in data)) {
        return
      }
      switch (data.type) {
        case 'ready':
          window.clearTimeout(timeout)
          setLoading(false)
          watch.start()
          break
        case 'pong':
          if ('nonce' in data && typeof data.nonce === 'number') {
            watch.handlePong(data.nonce)
          }
          break
        case 'error':
          fatal(
            `실행 오류 · ${
              'message' in data && typeof data.message === 'string'
                ? data.message.slice(0, 240)
                : '코드를 확인하세요.'
            }`
          )
          break
        case 'blocked':
          setNotice('앱의 외부 요청 또는 허용되지 않은 동작을 차단했습니다.')
          break
        case 'open':
          if (
            gesture > consumedGesture &&
            'kind' in data &&
            'id' in data &&
            element.getClientRects().length > 0
          ) {
            consumedGesture = gesture
            open(data.kind, data.id)
          }
          break
        case 'save':
          if (preview || !('json' in data) || typeof data.json !== 'string') {
            return
          }
          try {
            writeState(scope, data.json)
          } catch {
            setNotice('앱 상태를 저장할 수 없습니다. 한도는 32 KiB입니다.')
          }
      }
    }
    // Chromium also destroys active guests on a normal desktop shutdown. A lost
    // view must not turn into a persisted stop in all other tabs and on restart.
    const died = (): void => fatal('앱 화면이 종료되었습니다.', true)
    const restyle = new MutationObserver(() => post({ type: 'theme', theme: themeCss() }))
    restyle.observe(document.documentElement, { attributeFilter: ['class', 'style'] })
    element.addEventListener('dom-ready', ready)
    element.addEventListener('ipc-message', receive)
    element.addEventListener('render-process-gone', died)
    element.addEventListener('did-fail-load', died)
    element.addEventListener('destroyed', died)
    let disposed = false
    queueMicrotask(() => {
      if (disposed || !isCurrent()) {
        return
      }
      root.appendChild(element)
      element.setAttribute('src', guest.url)
    })
    return () => {
      disposed = true
      restyle.disconnect()
      watch.stop()
      window.clearTimeout(timeout)
      element.removeEventListener('dom-ready', ready)
      element.removeEventListener('ipc-message', receive)
      element.removeEventListener('render-process-gone', died)
      element.removeEventListener('did-fail-load', died)
      element.removeEventListener('destroyed', died)
      frame.current = null
      element.remove()
    }
  }, [scope, access, preview, app.title])
  useEffect(() => {
    if (!loading && isCurrent()) {
      post({ type: 'context', data: projection.data })
    }
  }, [loading, projection, scope, access, preview])

  return (
    <>
      {notice && (
        <p role="status" className="border-b px-3 py-2 text-xs text-muted-foreground">
          {notice}
        </p>
      )}
      {loading && (
        <p
          role="status"
          className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground"
        >
          <Loader2 className="size-4 motion-safe:animate-spin" />
          {t('aibo.opening_app_c8b4d8', 'Opening app…')}
        </p>
      )}
      <div
        ref={container}
        className="flex min-h-0 flex-1"
        style={ignorePointer ? { pointerEvents: 'none' } : undefined}
      />
    </>
  )
}
