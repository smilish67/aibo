import {
  app,
  BrowserWindow,
  Notification,
  screen,
  type WebContents,
  type IpcMainInvokeEvent
} from 'electron'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { addFanoutListeners } from './runtime/events/event-listener-fanout'
import { isTrustedMainRendererSender } from './ipc/renderer-requests/main-renderer-sender-trust'
import { home, rendererPath } from './protocol'
import type { AppEvent, Alert } from '../shared/domain'
import type { Store } from './store'

// A packaged shortcut must still open if the parent process is an Orca terminal.
const testProfile = process.env.AIBO_TEST === '1' && !!process.env.AIBO_PROFILE
export const background =
  testProfile || (!app.isPackaged && process.env.ORCA_BACKGROUND_LAUNCH === '1')
const icon = path.join(rendererPath, process.platform === 'win32' ? 'aibo.ico' : 'aibo.png')
const preload = path.join(__dirname, '../preload/index.cjs')
const webPreferences = {
  ...(testProfile
    ? { backgroundThrottling: false, offscreen: process.env.AIBO_PAINT === '1' }
    : {}),
  preload,
  sandbox: true,
  nodeIntegration: false,
  contextIsolation: true,
  webSecurity: true,
  spellcheck: false,
  webviewTag: false,
  safeDialogs: true,
  allowRunningInsecureContent: false
}
export class Windows {
  main?: BrowserWindow
  mini?: BrowserWindow
  quitting = false
  private permits = new Map<number, number>()
  constructor(
    readonly store: Store,
    readonly release: (s: WebContents) => void,
    readonly suspendAudio: (stopPlayback: boolean) => boolean
  ) {}
  private secure(win: BrowserWindow) {
    const web = win.webContents
    web.setWindowOpenHandler(() => ({ action: 'deny' }))
    web.on('will-navigate', (e) => e.preventDefault())
    web.on('will-attach-webview', (e) => e.preventDefault())
    const key = web.id
    const release = () => {
      this.permits.delete(key)
      this.release(web)
    }
    const off = addFanoutListeners(
      web,
      ['did-start-loading', 'render-process-gone', 'destroyed'],
      release
    )
    web.once('destroyed', off)
    web.on('render-process-gone', (_, details) => {
      if (details.reason !== 'clean-exit' && !this.quitting && !win.isDestroyed())
        void win.loadURL(home)
    })
  }
  open() {
    const { width, height } = screen.getPrimaryDisplay().workAreaSize
    const win = (this.main = new BrowserWindow({
      show: false,
      title: '아이보',
      width: Math.min(1440, width),
      height: Math.min(940, height),
      minWidth: 680,
      minHeight: 540,
      ...(existsSync(icon) ? { icon } : {}),
      backgroundColor: '#faf9f6',
      frame: process.platform === 'darwin',
      titleBarStyle: 'hidden',
      trafficLightPosition: { x: 15, y: 17 },
      autoHideMenuBar: true,
      webPreferences: { ...webPreferences, additionalArguments: ['--aibo-desk'] }
    }))
    this.secure(win)
    win.on('minimize', () => this.endCapture())
    win.on('hide', () => this.endCapture(!!this.mini))
    win.once('ready-to-show', () => {
      if (!background && !this.mini && !win.isDestroyed()) win.show()
    })
    win.once('closed', () => {
      this.main = undefined
      this.quit()
    })
    void win.loadURL(home)
  }
  mode(sender: WebContents): 'desk' | 'companion' | undefined {
    for (const win of [this.main, this.mini]) {
      if (
        !win ||
        win.isDestroyed() ||
        sender !== win.webContents ||
        sender.isDestroyed() ||
        sender.getURL() !== home
      )
        continue
      const paint = webPreferences.offscreen && sender.getType() === 'offscreen'
      if (paint || isTrustedMainRendererSender(sender, win.webContents.id))
        return win === this.main ? 'desk' : 'companion'
    }
  }
  verify(event: IpcMainInvokeEvent) {
    const mode = this.mode(event.sender)
    if (
      !mode ||
      event.senderFrame !== event.sender.mainFrame ||
      event.senderFrame.url !== home ||
      this.quitting
    )
      throw Error('작업실 창에서 다시 실행해 주세요.')
    return mode
  }
  canListen(sender: WebContents) {
    return (
      !this.quitting &&
      !this.mini &&
      this.mode(sender) === 'desk' &&
      !!this.main?.isVisible() &&
      !this.main.isMinimized()
    )
  }
  mic(sender: WebContents) {
    if (!this.canListen(sender)) throw Error('대화 창을 열고 마이크를 다시 눌러 주세요.')
    this.permits.set(sender.id, Date.now() + 30000)
  }
  canRecord(sender: WebContents | null) {
    return !!sender && this.canListen(sender) && (this.permits.get(sender.id) ?? 0) > Date.now()
  }
  finishMic(sender: WebContents) {
    this.permits.delete(sender.id)
  }
  endCapture(keepPlayback = false) {
    this.permits.clear()
    const stopPlayback = this.suspendAudio(!keepPlayback)
    if (!this.quitting && this.main && !this.main.isDestroyed()) {
      const web = this.main.webContents
      if (!web.isDestroyed() && web.getURL() === home)
        web.send('aibo:event', { kind: 'capture', type: 'stop', stopPlayback } satisfies AppEvent)
    }
  }
  voiceLevel(event: Extract<AppEvent, { kind: 'voice-level' }>) {
    if (this.quitting || !this.mini || this.mini.isDestroyed()) return
    const web = this.mini.webContents
    if (!web.isDestroyed() && web.getURL() === home) web.send('aibo:event', event)
  }
  send(event: AppEvent) {
    if (this.quitting) return
    const main = this.main
    if (
      main &&
      !main.isDestroyed() &&
      !main.webContents.isDestroyed() &&
      main.webContents.getURL() === home
    )
      main.webContents.send('aibo:event', event)
    const mini = this.mini
    if (
      mini &&
      !mini.isDestroyed() &&
      !mini.webContents.isDestroyed() &&
      mini.webContents.getURL() === home
    ) {
      let copy: AppEvent | undefined
      if (event.kind === 'refresh') copy = event
      if (event.kind === 'gesture') copy = { kind: 'gesture', owner: event.owner, mood: event.mood }
      if (event.kind === 'reply' && event.message.chatId === this.store.activeChat)
        copy = {
          kind: 'gesture',
          owner: this.store.active,
          mood: event.message.mood ?? 'happy',
          text: '답변을 준비했어요.'
        }
      if (event.kind === 'alert') copy = { kind: 'mini-alert' }
      if (copy) mini.webContents.send('aibo:event', copy)
    }
    if (
      event.kind === 'alert' &&
      this.store.settings.notify &&
      !background &&
      Notification.isSupported() &&
      !this.main?.isFocused()
    ) {
      const n = new Notification({
        title: '아이보',
        body: this.store.settings.workspace.interruptions.privateTitle
          ? '작업실에서 새 알림을 확인해 주세요.'
          : event.alert.title,
        silent: true,
        ...(existsSync(icon) ? { icon } : {})
      })
      n.once('click', () => this.jump(event.alert))
      n.show()
    }
  }
  private jump(alert: Alert) {
    this.restore()
    this.send({ kind: 'go', ...alert.target, owner: alert.owner })
  }
  pop() {
    if (this.mini || !this.main || this.main.isDestroyed()) return
    const size = this.store.settings.companionSize
    const bounds = screen.getDisplayMatching(this.main.getBounds()).workArea
    const width = Math.max(size + 36, 260),
      height = size + 160
    const win = (this.mini = new BrowserWindow({
      title: '아이보',
      width,
      height,
      x: bounds.x + bounds.width - width - 24,
      y: bounds.y + bounds.height - height - 14,
      show: false,
      transparent: true,
      backgroundColor: '#00000000',
      autoHideMenuBar: true,
      frame: false,
      resizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      hasShadow: false,
      ...(existsSync(icon) ? { icon } : {}),
      webPreferences: { ...webPreferences, additionalArguments: ['--aibo-companion'] }
    }))
    // Close the call immediately, including while the companion is still loading.
    this.endCapture(true)
    this.secure(win)
    win.once('ready-to-show', () => {
      if (win.isDestroyed() || this.mini !== win) return
      if (!background) {
        win.showInactive()
        this.main?.hide()
      }
      this.send({ kind: 'refresh' })
    })
    win.once('closed', () => {
      if (this.mini === win) {
        this.mini = undefined
        this.quit()
      }
    })
    void win.loadURL(home)
  }
  restore(focus = false) {
    if (this.quitting) return
    const mini = this.mini
    this.mini = undefined
    if (mini && !mini.isDestroyed()) mini.destroy()
    if (!this.main || this.main.isDestroyed()) return
    if (!background) {
      if (this.main.isMinimized()) this.main.restore()
      this.main.show()
      this.main.focus()
    }
    this.send({ kind: 'refresh' })
    if (focus) this.send({ kind: 'focus-composer' })
  }
  action(op: string, web: WebContents) {
    const w = BrowserWindow.fromWebContents(web)
    if (!w) return
    if (op === 'window:quit') {
      setImmediate(() => this.quit())
      return
    }
    if (op === 'window:minimize') w.minimize()
    else if (op === 'window:zoom' && w === this.main)
      w.isMaximized() ? w.unmaximize() : w.maximize()
    else if (op === 'window:mini') this.pop()
    else if (op === 'window:alerts' && w === this.mini)
      setImmediate(() => {
        this.restore()
        this.send({ kind: 'open-alerts' })
      })
    else if (op === 'window:restore') setImmediate(() => this.restore(true))
    else if (op === 'window:mic') this.mic(web)
    else throw Error('알 수 없는 창 동작이에요.')
  }
  quit() {
    if (this.quitting) return
    this.quitting = true
    app.quit()
  }
}
