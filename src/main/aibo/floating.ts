import { BaseWindow, screen, type WebContentsView, type Point } from 'electron'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { floatingBounds } from './companion-policy'
import type { CompanionSettings } from './companion-settings'

type FloatingOptions = {
  settings: CompanionSettings
  view: WebContentsView
  onClose: () => void
  onSaveFailure: () => void
}

// This is the same WebContentsView that was in the workspace. Recreating it
// would disconnect a call, interrupt playback and lose unsent text.
export class FloatingStage {
  readonly window: BaseWindow
  private timer?: ReturnType<typeof setTimeout>
  private moving = false
  private scale: number
  private grip?: Point
  private ignoring = false
  private checking = false
  private last?: Point
  private closing = false

  constructor(private readonly options: FloatingOptions) {
    const { scale, last } = options.settings.value
    this.scale = scale
    const work = (last ? screen.getDisplayMatching(last) : screen.getPrimaryDisplay()).workArea
    this.window = new BaseWindow({
      ...floatingBounds(work, scale, last),
      show: false,
      title: 'Aibo · Amadeus',
      frame: false,
      resizable: false,
      transparent: true,
      backgroundColor: '#00000000',
      alwaysOnTop: true,
      hasShadow: false,
      skipTaskbar: true,
      maximizable: false,
      fullscreenable: false
    })
    this.window.contentView.addChildView(options.view)
    this.fit()
    options.view.setVisible(true)
    this.window.on('blur', () => this.finish())
    this.window.once('closed', () => {
      this.pause()
      options.view.webContents.off('before-mouse-event', this.wake)
      screen.off('display-removed', this.recover)
      screen.off('display-metrics-changed', this.recover)
      if (!this.closing) {
        this.options.onClose()
      }
    })
    screen.on('display-removed', this.recover)
    screen.on('display-metrics-changed', this.recover)
    if (!isBackgroundLaunch()) {
      options.view.webContents.on('before-mouse-event', this.wake)
      this.window.on('show', this.wake)
      this.window.on('restore', this.wake)
      this.window.on('hide', this.pause)
      this.window.on('minimize', this.pause)
      this.restore()
    }
  }
  private fit(): void {
    const { width, height } = this.window.getContentBounds()
    this.options.view.setBounds({ x: 0, y: 0, width, height })
  }
  restore(): void {
    if (!isBackgroundLaunch() && !this.window.isDestroyed()) {
      if (this.window.isMinimized()) {
        this.window.restore()
      }
      this.window.showInactive()
    }
  }
  private recover = (): void => this.resize(this.scale)
  resize(scale: number): void {
    if (!Number.isFinite(scale) || scale < 0.7 || scale > 1.6 || this.window.isDestroyed()) {
      return
    }
    const last = this.window.getContentBounds()
    const work = screen.getDisplayMatching(last).workArea
    this.window.setBounds(floatingBounds(work, scale, last), false)
    this.fit()
    this.scale = scale
    this.save()
    this.wake()
  }
  private save(): void {
    if (this.window.isDestroyed()) {
      return
    }
    void this.options.settings
      .update({ last: this.window.getContentBounds(), scale: this.scale })
      .catch(this.options.onSaveFailure)
  }
  private finish(): void {
    if (this.grip) {
      this.grip = undefined
      this.save()
      this.wake()
    }
  }
  drag(phase: unknown): void {
    if (this.window.isDestroyed() || isBackgroundLaunch()) {
      return
    }
    if (phase === 'end') {
      this.finish()
      return
    }
    const p = screen.getCursorScreenPoint()
    if (phase === 'begin') {
      const frame = this.window.getContentBounds()
      const x = p.x - frame.x,
        y = p.y - frame.y
      if (x < 0 || x >= frame.width || y < 0 || y >= frame.height) {
        return
      }
      this.grip = { x, y }
      this.ignore(false)
    } else if (phase === 'move' && this.grip) {
      this.window.setPosition(p.x - this.grip.x, p.y - this.grip.y, false)
    }
  }
  private ignore(value: boolean): void {
    if (this.ignoring === value || this.window.isDestroyed() || (this.grip && value)) {
      return
    }
    this.window.setIgnoreMouseEvents(value, { forward: true })
    this.ignoring = value
  }
  private pause = (): void => {
    clearTimeout(this.timer)
    this.moving = false
  }
  private wake = (): void => {
    if (!this.moving && !this.checking && !this.grip && !isBackgroundLaunch()) {
      this.schedule(true)
    }
  }
  // Mouse events resume hit testing on entry. While hovering, the animated
  // model may move beneath a stationary pointer, so check it less frequently.
  private schedule(moving: boolean): void {
    this.pause()
    if (
      this.closing ||
      this.window.isDestroyed() ||
      !this.window.isVisible() ||
      this.window.isMinimized()
    ) {
      return
    }
    this.moving = moving
    this.timer = setTimeout(
      () => {
        this.moving = false
        void this.sample()
      },
      moving ? 40 : 240
    )
  }
  // Keep transparent pixels clickable by the application underneath, without
  // recording or sampling the desktop. The performer supplies its own hit mask.
  private async sample(): Promise<void> {
    const win = this.window
    if (
      this.closing ||
      this.checking ||
      this.grip ||
      win.isDestroyed() ||
      !win.isVisible() ||
      win.isMinimized()
    ) {
      return
    }
    const content = this.options.view.webContents
    if (content.isDestroyed()) {
      return
    }
    const p = screen.getCursorScreenPoint()
    const frame = win.getContentBounds()
    const x = p.x - frame.x,
      y = p.y - frame.y
    if (x < 0 || y < 0 || x >= frame.width || y >= frame.height) {
      this.last = undefined
      this.ignore(false)
      return
    }
    const still = this.last?.x === x && this.last.y === y
    this.last = { x, y }
    this.checking = true
    try {
      const hit: unknown = await content.executeJavaScript(`(() => {
        const x=${x},y=${y}
        const node=document.elementFromPoint(x,y)
        if (document.body.classList.contains('room-dropping')||node?.closest('[data-hit],button,input,a[href],select,textarea'))return true
        if(!node?.closest('[data-character]'))return false
        if(!${still})node.dispatchEvent(new PointerEvent('pointermove',{clientX:x,clientY:y}))
        return window.amadeusCharacterHit?.(x,y)??null
      })()`)
      if (this.closing) {
        return
      }
      if (typeof hit === 'boolean') {
        this.ignore(!hit)
      } else {
        const pixel = await content.capturePage({ x, y, width: 1, height: 1 })
        if (!pixel.isEmpty()) {
          this.ignore(pixel.toBitmap()[3] < 15)
        }
      }
    } catch {
      /* A close or reparent may invalidate the sample. */
    } finally {
      this.checking = false
      this.schedule(!still)
    }
  }
  close(): void {
    this.closing = true
    this.pause()
    this.finish()
    if (!this.window.isDestroyed()) {
      this.window.contentView.removeChildView(this.options.view)
      this.window.destroy()
    }
  }
}
