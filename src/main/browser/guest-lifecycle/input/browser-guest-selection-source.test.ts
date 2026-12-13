import { EventEmitter } from 'node:events'
import { expect, it, onTestFinished, vi } from 'vitest'
import type {
  BrowserContextMenuRequestedEvent,
  BrowserContextMenuTarget
} from '../../../../shared/browser/guest-lifecycle/browser-guest-events'
import { setTrustedBrowserRendererWebContentsId } from '../../../ipc/browser/browser-renderer-trust'
import { withAgentInputInjection } from '../../cdp/input/agent-input-injection'
import { registerBrowserClientPageMemoryOwner } from '../../client-pages/lifecycle/browser-client-page-memory-registry'
import {
  installBrowserGuestMetadata,
  peekBrowserGuestMetadata
} from '../navigation/browser-guest-metadata'
import { setupGuestContextMenu } from './browser-guest-context-menu'
import {
  noteInjectedRightPress,
  watchInjectedGuestContextMenus
} from './browser-guest-context-menu-target'

vi.mock('electron', () => ({
  app: { commandLine: { getSwitchValue: () => '' } },
  screen: { getCursorScreenPoint: () => ({ x: 10, y: 20 }) }
}))
vi.mock('../../extensions/context-menus/browser-extension-context-menu-host', () => ({
  buildBrowserExtensionPageContextMenu: () => null
}))
vi.mock('../../extensions/profile-sessions/browser-extension-page-start', () => ({
  isBrowserPageFirstLoadHeld: () => false
}))
vi.mock('../../sessions/profiles/browser-session-registry', () => ({
  browserSessionRegistry: {
    profileIdForSession: (session: { local: boolean }) => (session.local ? 'default' : null)
  }
}))

const url = 'https://example.test/article'

async function fixture() {
  const menus: BrowserContextMenuRequestedEvent[] = []
  const reports: number[] = []
  const state = {
    pageId: 'page',
    local: true,
    loading: false,
    loadError: false,
    certificateFailure: false,
    destroyed: false
  }
  const renderer = {
    id: 11,
    getType: () => 'window',
    isDestroyed: () => false,
    send(channel: string, menu: BrowserContextMenuRequestedEvent) {
      if (channel === 'browser:context-menu-requested') {
        menus.push(menu)
      }
    }
  }
  const frame = { url, parent: null, detached: false, isDestroyed: () => false }
  const emitter = Object.assign(new EventEmitter(), {
    id: 42,
    session: state,
    mainFrame: frame,
    hostWebContents: renderer,
    getType: () => 'webview',
    getURL: () => url,
    getTitle: () => 'Article',
    isDestroyed: () => state.destroyed,
    isCrashed: () => false,
    isLoadingMainFrame: () => state.loading,
    setIgnoreMenuShortcuts: () => {},
    navigationHistory: { canGoBack: () => false, canGoForward: () => false }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: native event fixture supplies each guest method used by input and metadata.
  const guest = emitter as unknown as Electron.WebContents
  const retire = installBrowserGuestMetadata({
    guest,
    resolveOwner: () => state.pageId,
    readLoadError: () =>
      state.loadError ? { code: -2, description: 'Failed', validatedUrl: url } : null,
    hasCertificateFailure: () => state.certificateFailure,
    reportErrorPage: () => {},
    send: (metadata) => reports.push(metadata.revision)
  })
  emitter.emit('did-navigate', {}, url)
  setTrustedBrowserRendererWebContentsId(renderer.id)
  const stop = setupGuestContextMenu({
    browserTabId: 'page',
    guest,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the pinned window supplies the renderer identity, liveness and menu sink.
    resolveRenderer: () => renderer as unknown as Electron.WebContents
  })
  onTestFinished(() => {
    stop()
    retire()
    setTrustedBrowserRendererWebContentsId(null)
  })
  await vi.dynamicImportSettled()
  const press = (): void => {
    emitter.emit('before-mouse-event', {}, { type: 'mouseDown', button: 'right' })
  }
  function menu(overrides: Record<string, unknown> = {}) {
    emitter.emit(
      'context-menu',
      {},
      {
        x: 10,
        y: 20,
        frame,
        pageURL: url,
        frameURL: '',
        menuSourceType: 'mouse',
        selectionText: 'One sentence.',
        mediaType: 'none',
        formControlType: 'none',
        isEditable: false,
        editFlags: { canCopy: true },
        dictionarySuggestions: [],
        misspelledWord: '',
        ...overrides
      }
    )
    return menus.pop()
  }
  return { state, frame, guest, emitter, reports, press, menu }
}

it('binds one desktop selection to the navigation revision without publishing extra metadata', async () => {
  const f = await fixture()
  f.emitter.emit('page-title-updated', {}, 'New title')
  f.press()
  f.emitter.emit('before-mouse-event', {}, { type: 'mouseUp', button: 'right' })
  expect(f.menu()?.aiboSource).toStrictEqual({ guestId: 42, navigationRevision: 1 })
  expect(f.menu()).not.toHaveProperty('aiboSource')
  expect(f.reports).toEqual([1, 2])
  expect(peekBrowserGuestMetadata(f.guest)?.revision).toBe(2)
})

it('never infers a top frame from the page URL, an apparent root or a lost frame', async () => {
  const f = await fixture()
  for (const frame of [null, { ...f.frame }, { ...f.frame, parent: f.frame }]) {
    f.press()
    const menu = f.menu({ frame })
    expect(menu?.selectionText).toBe('One sentence.')
    expect(menu).not.toHaveProperty('aiboSource')
  }
  f.press()
  f.frame.detached = true
  expect(f.menu()).not.toHaveProperty('aiboSource')
  f.frame.detached = false
  f.press()
  f.frame.isDestroyed = () => {
    throw new Error('Frame retired')
  }
  expect(f.menu()).not.toHaveProperty('aiboSource')
})

it.each([
  { isEditable: true },
  { formControlType: 'input-password' },
  { formControlType: 'text-area' },
  { formControlType: undefined },
  { mediaType: 'plugin' },
  { selectionText: '  \n' },
  { editFlags: { canCopy: false } },
  { menuSourceType: 'keyboard' },
  { pageURL: 'https://example.test/old' },
  { frameURL: 'https://example.test/other-frame' }
])('leaves the ordinary menu intact without a source for %o', async (params) => {
  const f = await fixture()
  f.press()
  expect(f.menu(params)).not.toHaveProperty('aiboSource')
})

it('rejects even same-URL reloads and in-page changes between the press and the menu', async () => {
  const f = await fixture()
  f.press()
  f.emitter.emit('did-navigate', {}, url)
  expect(f.menu()).not.toHaveProperty('aiboSource')
  f.press()
  f.emitter.emit('did-navigate-in-page', {}, url, true)
  expect(f.menu()).not.toHaveProperty('aiboSource')
  f.press()
  expect(f.menu({ frameURL: url })?.aiboSource).toStrictEqual({
    guestId: 42,
    navigationRevision: 3
  })
})

it.each([
  { pageId: 'different-page' },
  { local: false },
  { loading: true },
  { loadError: true },
  { certificateFailure: true },
  { destroyed: true }
])('rechecks guest ownership and live page state after a press for %o', async (change) => {
  const f = await fixture()
  f.press()
  Object.assign(f.state, change)
  expect(f.menu()).not.toHaveProperty('aiboSource')
})

it('requires the actual trusted embedder even for a valid page in a local profile', async () => {
  const f = await fixture()
  setTrustedBrowserRendererWebContentsId(13)
  f.press()
  expect(f.menu()).not.toHaveProperty('aiboSource')
  setTrustedBrowserRendererWebContentsId(11)
  f.press()
  f.emitter.hostWebContents = { ...f.emitter.hostWebContents }
  expect(f.menu()).not.toHaveProperty('aiboSource')
})

it('excludes a paired server page even when hosted on this device', async () => {
  const f = await fixture()
  onTestFinished(
    registerBrowserClientPageMemoryOwner({
      ownsGuest: (pageId, guestId) => pageId === 'page' && guestId === 42,
      canFree: () => false,
      free: async () => false,
      wake: () => null
    })
  )
  f.press()
  expect(f.menu()).not.toHaveProperty('aiboSource')
})

it('rejects missing, superseded and injected presses including a delayed agent menu', async () => {
  const f = await fixture()
  expect(f.menu()).not.toHaveProperty('aiboSource')
  f.press()
  f.emitter.emit('input-event', {}, { type: 'keyDown' })
  expect(f.menu()).not.toHaveProperty('aiboSource')
  await withAgentInputInjection(f.guest, async () => f.press(), { keyboard: false })
  expect(f.menu()).not.toHaveProperty('aiboSource')
  f.press()
  await withAgentInputInjection(
    f.guest,
    async () => {
      expect(f.menu()).not.toHaveProperty('aiboSource')
    },
    { keyboard: false }
  )
})

it('omits local evidence from injected menus on the viewer stream', async () => {
  const f = await fixture()
  const streamed: BrowserContextMenuTarget[] = []
  onTestFinished(watchInjectedGuestContextMenus(f.guest, (menu) => streamed.push(menu)))
  f.press()
  noteInjectedRightPress(f.guest, 'mousePressed')
  noteInjectedRightPress(f.guest, 'mouseReleased')
  expect(f.menu()).toBeUndefined()
  expect(streamed).toHaveLength(1)
  expect(streamed[0]).not.toHaveProperty('aiboSource')
})
