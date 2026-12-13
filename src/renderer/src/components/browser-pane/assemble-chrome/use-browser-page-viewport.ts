import { useLayoutEffect, useEffect, useRef } from 'react'
import type { BrowserPagePaneProps } from '../describe-page/browser-page-types'
import { getBrowserViewportPreset } from '../../../../../shared/browser/guest-lifecycle/browser-viewport-presets'
import {
  ensureBrowserPageViewport,
  scrollBrowserPageViewport,
  setBrowserPageViewportPresetSize
} from '../host-guest/viewport/browser-page-viewport'
import { useBrowserPageViewportScrollReporting } from '../host-guest/viewport/use-browser-page-viewport-scroll-reporting'

export function useBrowserPageViewport(
  browserTab: BrowserPagePaneProps['browserTab'],
  workspaceId: string
) {
  const pageViewport = ensureBrowserPageViewport(browserTab.id, workspaceId)
  const pageViewportContainer = pageViewport?.container ?? null
  const pageViewportScroller = pageViewport?.scroller ?? null
  const containerRef = useRef<HTMLDivElement | null>(pageViewportContainer)
  useLayoutEffect(() => {
    containerRef.current = pageViewportContainer
  }, [pageViewportContainer])
  useLayoutEffect(() => {
    const preset = getBrowserViewportPreset(browserTab.viewportPresetId ?? null)
    setBrowserPageViewportPresetSize(
      browserTab.id,
      preset ? { width: preset.width, height: preset.height } : null
    )
  }, [browserTab.id, browserTab.viewportPresetId])
  useBrowserPageViewportScrollReporting(
    browserTab.id,
    pageViewportScroller,
    browserTab.viewportPresetId ?? null
  )
  useEffect(() => {
    const subscribe = window.api.ui.onScrollBrowserPage
    // Main sends these only while a preset or an agent's viewport outsizes the pane.
    if (!subscribe || !pageViewportScroller) {
      return
    }
    return subscribe((event) => {
      if (event.browserPageId !== browserTab.id) {
        return
      }
      scrollBrowserPageViewport(browserTab.id, event.deltaX, event.deltaY)
    })
  }, [browserTab.id, pageViewportScroller])
  return { pageViewport, containerRef }
}
