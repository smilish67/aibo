import type { BrowserContextMenuRequestedEvent } from '../../../../shared/browser/guest-lifecycle/browser-guest-events'
import { isTrustedBrowserRenderer } from '../../../ipc/browser/browser-renderer-trust'
import { isAgentInjectingInput } from '../../cdp/input/agent-input-injection'
import { isBrowserClientPageGuest } from '../../client-pages/lifecycle/browser-client-page-memory-registry'
import { peekBrowserGuestMetadata } from '../navigation/browser-guest-metadata'
import {
  isRecentBrowserGuestInput,
  onActivatingBrowserGuestInput
} from './browser-guest-input-gesture'

type SelectionSource = BrowserContextMenuRequestedEvent['aiboSource']

function currentPage(guest: Electron.WebContents, browserPageId: string) {
  if (
    !Number.isSafeInteger(guest.id) ||
    guest.id <= 0 ||
    guest.isDestroyed() ||
    guest.isCrashed() ||
    guest.isLoadingMainFrame()
  ) {
    return null
  }
  const page = peekBrowserGuestMetadata(guest)
  if (
    !page ||
    page.browserPageId !== browserPageId ||
    page.webContentsId !== guest.id ||
    page.loading !== false ||
    page.errorPage !== false ||
    page.loadError !== null ||
    page.hasCertificateFailure !== false ||
    !Number.isSafeInteger(page.navigationRevision) ||
    page.navigationRevision < 0
  ) {
    return null
  }
  return page
}

/** Bind one desktop right press to its document without retaining the selection or its URL. */
export function trackGuestSelectionSource(guest: Electron.WebContents, browserPageId: string) {
  // The registry installs policies through browserManager, which binds this menu.
  let hasLocalProfile = (): boolean => false
  void import('../../sessions/profiles/browser-session-registry')
    .then(({ browserSessionRegistry }) => {
      hasLocalProfile = () => Boolean(browserSessionRegistry.profileIdForSession(guest.session))
    })
    .catch(() => {})

  let press: { at: number; navigationRevision: number } | null = null
  const discard = (): void => {
    press = null
  }
  const stop = onActivatingBrowserGuestInput(guest, (kind, input) => {
    if (kind !== 'mouse' || input.button !== 'right' || isAgentInjectingInput(guest)) {
      discard()
      return
    }
    // A release can open the menu on Windows, but cannot arm a second one.
    if (input.type === 'mouseDown') {
      discard()
      try {
        const page = currentPage(guest, browserPageId)
        if (page) {
          press = { at: performance.now(), navigationRevision: page.navigationRevision }
        }
      } catch {
        // A guest can retire during input dispatch.
      }
    }
  })

  function consume(
    renderer: Electron.WebContents,
    params: Electron.ContextMenuParams,
    pageUrl: string
  ): SelectionSource {
    const click = press
    discard()
    try {
      if (
        !click ||
        !isRecentBrowserGuestInput(click.at, performance.now()) ||
        isAgentInjectingInput(guest) ||
        params.menuSourceType !== 'mouse' ||
        params.isEditable !== false ||
        params.formControlType !== 'none' ||
        params.mediaType !== 'none' ||
        !params.selectionText?.trim() ||
        params.editFlags.canCopy !== true
      ) {
        return undefined
      }
      const frame = params.frame
      if (
        !frame ||
        frame !== guest.mainFrame ||
        frame.isDestroyed() !== false ||
        frame.detached !== false ||
        frame.parent !== null ||
        frame.url !== pageUrl ||
        params.pageURL !== pageUrl ||
        (params.frameURL !== '' && params.frameURL !== pageUrl) ||
        !/^https?:\/\//.test(pageUrl)
      ) {
        return undefined
      }
      const page = currentPage(guest, browserPageId)
      if (
        !page ||
        page.navigationRevision !== click.navigationRevision ||
        page.url !== pageUrl ||
        guest.getType() !== 'webview' ||
        guest.hostWebContents !== renderer ||
        !isTrustedBrowserRenderer(renderer) ||
        isBrowserClientPageGuest(browserPageId, guest.id) ||
        !hasLocalProfile()
      ) {
        return undefined
      }
      return { guestId: guest.id, navigationRevision: page.navigationRevision }
    } catch {
      // A missing frame or session must leave the regular context menu available.
      return undefined
    }
  }

  return {
    consume,
    discard,
    dispose: () => {
      discard()
      stop()
    }
  }
}
