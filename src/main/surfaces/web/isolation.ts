import { randomUUID } from 'node:crypto'
import type { BrowserWindow, Session } from 'electron'
import { ensureActive, SurfaceError } from '../safety'
import { buildWebPage, renderInertDocument, type ParsedDocument, type WebPage } from './reader'
import type { WebResponse } from './origin'

const shell =
  'data:text/html;charset=UTF-8,' +
  encodeURIComponent(
    '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="' +
      "default-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'" +
      '"></head><body></body></html>'
  )

// Adapted from Orca's applyPluginFrameSessionPolicies. Unlike the normal
// offscreen browser this partition has neither a profile nor any network access.
export function lockWebSession(session: Session): void {
  session.webRequest.onBeforeRequest((request, done) => done({ cancel: request.url !== shell }))
  session.setPermissionRequestHandler((_owner, _kind, done) => done(false))
  session.setPermissionCheckHandler(() => false)
  session.setDevicePermissionHandler(() => false)
  session.setDisplayMediaRequestHandler((_request, done) => done(null))
  session.setSpellCheckerEnabled(false)
  session.on('will-download', (event) => event.preventDefault())
  session.on('select-hid-device', (event, _details, done) => {
    event.preventDefault()
    done()
  })
  session.on('select-serial-port', (event, _ports, _owner, done) => {
    event.preventDefault()
    done('')
  })
  session.on('select-usb-device', (event, _details, done) => {
    event.preventDefault()
    done()
  })
}

type DomNode = { backendNodeId: number; attributes?: string[]; children?: DomNode[] }

function ids(root: DomNode): Map<number, string> {
  const found = new Map<number, string>()
  const pending = [root]
  while (pending.length) {
    const node = pending.pop()!
    const attrs = node.attributes ?? []
    const index = attrs.indexOf('data-control')
    if (index >= 0) found.set(node.backendNodeId, attrs[index + 1])
    if (node.children) pending.push(...node.children)
  }
  return found
}

/** The page script always runs on our empty CSP shell. The original document
 * is a JSON string argument, never a URL passed to Chromium. */
export async function readIsolatedPage(
  source: string,
  response: Exclude<WebResponse, { kind: 'redirect' }>,
  outer: AbortSignal
): Promise<WebPage> {
  const { BrowserWindow, session } = await import('electron')
  ensureActive(outer)
  const signal = AbortSignal.any([outer, AbortSignal.timeout(9_000)])
  const privateSession = session.fromPartition('aibo-view-' + randomUUID(), { cache: false })
  lockWebSession(privateSession)
  let win: BrowserWindow | undefined
  function destroy() {
    if (win && !win.isDestroyed()) win.destroy()
  }
  signal.addEventListener('abort', destroy, { once: true })
  try {
    win = new BrowserWindow({
      show: false,
      focusable: false,
      skipTaskbar: true,
      width: 1024,
      height: 720,
      webPreferences: {
        session: privateSession,
        sandbox: true,
        contextIsolation: true,
        webSecurity: true,
        offscreen: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        webviewTag: false,
        spellcheck: false,
        backgroundThrottling: false,
        disableDialogs: true,
        navigateOnDragDrop: false
      }
    })
    const contents = win.webContents
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event) => event.preventDefault())
    contents.on('will-attach-webview', (event) => event.preventDefault())
    contents.on('select-bluetooth-device', (event, _devices, done) => {
      event.preventDefault()
      done('')
    })
    await win.loadURL(shell)
    ensureActive(signal)
    const code =
      '(' +
      renderInertDocument.toString() +
      ')(' +
      JSON.stringify(response.body) +
      ',' +
      (response.kind === 'plain') +
      ')'
    const parsed: ParsedDocument = await contents.executeJavaScriptInIsolatedWorld(1001, [{ code }])
    ensureActive(signal)
    const cdp = contents.debugger
    cdp.attach('1.3')
    await cdp.sendCommand('Accessibility.enable')
    const { root } = await cdp.sendCommand('DOM.getDocument', { depth: 3 })
    const { nodes } = await cdp.sendCommand('Accessibility.getFullAXTree')
    ensureActive(signal)
    if (!Array.isArray(nodes) || nodes.length > 6000)
      throw new SurfaceError('페이지 구조가 너무 복잡합니다.')
    return buildWebPage(source, parsed, nodes, ids(root))
  } finally {
    signal.removeEventListener('abort', destroy)
    destroy()
    void privateSession.clearStorageData().catch(() => {})
    void privateSession.closeAllConnections().catch(() => {})
  }
}
