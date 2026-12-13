import { dialog, shell, type BaseWindow, type WebContents } from 'electron'
import { channels } from '../../shared/aibo/companion'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { AMADEUS_ORIGIN, AMADEUS_PAGE } from './amadeus-runtime'
import { allowedSource, allowResource } from './companion-policy'

export function isCompanionFrame(
  guest: WebContents,
  event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent
): boolean {
  return (
    !guest.isDestroyed() &&
    event.sender === guest &&
    event.senderFrame === guest.mainFrame &&
    guest.getURL() === AMADEUS_PAGE
  )
}

export function secureCompanion(guest: WebContents, parent: () => BaseWindow | undefined): void {
  const session = guest.session
  let microphone = false
  let prompting = false
  guest.setWindowOpenHandler(() => ({ action: 'deny' }))
  guest.on('will-frame-navigate', (event) => event.preventDefault())
  guest.on('will-redirect', (event) => event.preventDefault())
  guest.on('will-attach-webview', (event) => event.preventDefault())
  session.setSpellCheckerEnabled(false)
  session.on('will-download', (event) => event.preventDefault())
  session.setDevicePermissionHandler(() => false)
  session.setDisplayMediaRequestHandler((_request, callback) => callback(null))
  guest.once('destroyed', () => {
    microphone = false
    session.webRequest.onBeforeRequest((_details, callback) => callback({ cancel: true }))
    session.setPermissionCheckHandler(() => false)
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    void session.closeAllConnections().catch(() => {})
    void session.clearStorageData().catch(() => {})
  })
  session.webRequest.onBeforeRequest((details, callback) => {
    const allowed =
      details.resourceType === 'mainFrame'
        ? details.url === AMADEUS_PAGE
        : details.resourceType !== 'subFrame' && allowResource(AMADEUS_ORIGIN, details.url)
    callback({ cancel: !allowed })
  })
  session.setPermissionCheckHandler(
    (contents, permission, origin, details) =>
      microphone &&
      contents === guest &&
      permission === 'media' &&
      details.mediaType === 'audio' &&
      details.isMainFrame &&
      (origin === AMADEUS_ORIGIN || origin === `${AMADEUS_ORIGIN}/`)
  )
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(
      microphone &&
        contents === guest &&
        permission === 'media' &&
        details.isMainFrame &&
        details.requestingUrl === AMADEUS_PAGE &&
        'mediaTypes' in details &&
        details.mediaTypes?.length === 1 &&
        details.mediaTypes[0] === 'audio'
    )
  })

  async function confirm(message: string, detail: string, allow: string): Promise<boolean> {
    const owner = parent()
    if (!owner || owner.isDestroyed() || !owner.isVisible() || isBackgroundLaunch() || prompting) {
      return false
    }
    prompting = true
    try {
      const result = await dialog.showMessageBox(owner, {
        type: 'question',
        title: '아마데우스',
        message,
        detail,
        buttons: ['취소', allow],
        defaultId: 0,
        cancelId: 0,
        noLink: true
      })
      return (
        result.response === 1 &&
        !guest.isDestroyed() &&
        guest.getURL() === AMADEUS_PAGE &&
        owner === parent()
      )
    } catch {
      return false
    } finally {
      prompting = false
    }
  }

  guest.ipc.handle(channels.microphone, async (event) => {
    if (!isCompanionFrame(guest, event)) {
      return false
    }
    if (
      !microphone &&
      (await confirm(
        '아마데우스에 마이크 사용을 허용할까요?',
        '이번 연결 동안 음성 대화에 마이크를 사용해요. 음성은 아마데우스에 설정된 서비스에서 처리될 수 있어요.',
        '이번 연결에 허용'
      ))
    ) {
      microphone = true
    }
    return microphone
  })
  guest.ipc.handle(channels.source, async (event, value: unknown) => {
    const url = allowedSource(value)
    if (!url || !isCompanionFrame(guest, event)) {
      return false
    }
    if (!(await confirm('기본 브라우저에서 출처를 열까요?', new URL(url).origin, '열기'))) {
      return false
    }
    return shell.openExternal(url).then(
      () => true,
      () => false
    )
  })
}
