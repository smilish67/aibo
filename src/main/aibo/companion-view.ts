import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { WebContentsView, type BrowserWindow } from 'electron'
import {
  channels,
  maxReplyLength,
  type FaceState,
  type GuestAction,
  type Placement,
  type Viewport
} from '../../shared/aibo/companion'
import { resolveMainBundleDir } from '../worker-threads/worker-thread-entry-path'
import { AMADEUS_PAGE } from './amadeus-runtime'
import { createHandoffFilter } from './companion-handoff'
import { attachedBounds, parseFace } from './companion-policy'
import { isCompanionFrame, secureCompanion } from './companion-sandbox'
import type { CompanionSettings } from './companion-settings'
import { FloatingStage } from './floating'

type ViewEvents = {
  onHandoff: (text: string) => void
  onFace: (face: FaceState) => void
  onDismiss: () => void
  onClose: () => void
  onLost: () => void
  onSaveFailure: () => void
}

export class CompanionView {
  private readonly view = new WebContentsView({
    webPreferences: {
      partition: `aibo-amadeus-${randomUUID()}`,
      preload: join(resolveMainBundleDir(__dirname), 'amadeus-guest-preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      webSecurity: true,
      devTools: false,
      disableDialogs: true,
      spellcheck: false
    }
  })
  private readonly pending = new Map<number, (result?: string) => void>()
  private sequence = 0
  private closed = false
  private dark = false
  private floating?: FloatingStage
  private viewport: Viewport | null = null

  constructor(
    private readonly owner: BrowserWindow,
    private readonly settings: CompanionSettings,
    private readonly events: ViewEvents
  ) {
    const view = this.view
    const guest = view.webContents
    view.setBackgroundColor('#00000000')
    view.setVisible(false)
    view.setBounds({ x: 0, y: 0, width: 360, height: 540 })
    secureCompanion(guest, () =>
      !this.closed && view.getVisible() ? (this.floating?.window ?? owner) : undefined
    )
    const filterHandoff = createHandoffFilter()
    guest.ipc.on(channels.guestHandoff, (event, value: unknown) => {
      if (this.closed || !isCompanionFrame(guest, event) || !view.getVisible()) {
        return
      }
      const text = filterHandoff(value, performance.now())
      if (text) {
        events.onHandoff(text)
      }
    })
    guest.ipc.on(channels.feedback, (event, value: unknown) => {
      if (this.closed || !isCompanionFrame(guest, event)) {
        return
      }
      const face = parseFace(value)
      if (face) {
        events.onFace(face)
      }
    })
    guest.ipc.on(channels.response, (event, id: unknown, success: unknown, value: unknown) => {
      if (this.closed || !isCompanionFrame(guest, event) || typeof id !== 'number') {
        return
      }
      const result =
        success === true && typeof value === 'string' && value.length <= maxReplyLength
          ? value
          : undefined
      this.pending.get(id)?.(result)
    })
    guest.ipc.on(channels.gesture, (event, kind: unknown, value: unknown) => {
      if (this.closed || !isCompanionFrame(guest, event) || !view.getVisible()) {
        return
      }
      if (kind === 'close') {
        events.onClose()
      } else if (kind === 'minimize') {
        if (this.floating) {
          this.floating.window.minimize()
        } else {
          events.onDismiss()
        }
      } else if (kind === 'scale' && typeof value === 'number') {
        this.floating?.resize(value)
      } else {
        this.floating?.drag(kind)
      }
    })
    const lost = () => {
      if (!this.closed) {
        events.onLost()
      }
    }
    guest.once('render-process-gone', lost)
    guest.once('destroyed', lost)
    owner.contentView.addChildView(view)
  }

  async load(placement: Placement): Promise<void> {
    const guest = this.view.webContents
    const timeout = setTimeout(() => {
      if (!this.closed && !guest.isDestroyed()) {
        guest.stop()
      }
    }, 30000)
    try {
      await guest.loadURL(AMADEUS_PAGE)
      if (this.closed || guest.isDestroyed() || guest.getURL() !== AMADEUS_PAGE) {
        throw new Error('Unexpected companion document')
      }
      await this.place(placement, true)
    } finally {
      clearTimeout(timeout)
    }
  }

  request(action: GuestAction): Promise<string> {
    const guest = this.view.webContents
    if (this.closed || guest.isDestroyed() || this.pending.size >= 16) {
      return Promise.reject(new Error('Companion unavailable'))
    }
    if (action.kind === 'previewGesture') {
      const host = this.floating?.window ?? this.owner
      if (
        !this.view.getVisible() ||
        host.isDestroyed() ||
        !host.isVisible() ||
        host.isMinimized() ||
        guest.getURL() !== AMADEUS_PAGE
      ) {
        return Promise.reject(new Error('No visible local performer'))
      }
    }
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(), 5000)
      const finish = (result?: string) => {
        clearTimeout(timer)
        this.pending.delete(id)
        if (result === undefined) {
          reject(new Error('Companion request failed'))
        } else {
          resolve(result)
        }
      }
      this.pending.set(id, finish)
      try {
        guest.send(channels.request, id, action)
      } catch {
        finish()
      }
    })
  }

  async place(placement: Placement, initial = false): Promise<void> {
    const view = this.view
    if (this.closed || this.owner.isDestroyed()) {
      throw new Error('Companion window closed')
    }
    if (placement === 'floating' && !this.floating) {
      this.owner.contentView.removeChildView(view)
      view.webContents.setZoomFactor(1)
      this.floating = new FloatingStage({
        view,
        settings: this.settings,
        onClose: this.events.onClose,
        onSaveFailure: this.events.onSaveFailure
      })
    } else if (placement === 'attached' && this.floating) {
      view.setVisible(false)
      this.floating.close()
      this.floating = undefined
      this.owner.contentView.addChildView(view)
    }
    this.resize()
    await this.request({ kind: 'layout', placement, dark: this.dark, initial })
  }

  private resize(): void {
    if (this.closed || this.floating || this.owner.isDestroyed()) {
      return
    }
    const bounds = attachedBounds(
      this.viewport,
      this.owner.getContentBounds(),
      this.owner.webContents.getZoomFactor()
    )
    if (bounds) {
      this.view.setBounds(bounds)
      this.view.webContents.setZoomFactor(Math.min(1, bounds.width / 320))
    }
    this.view.setVisible(!!bounds)
  }

  fit(bounds: Viewport | null, dark: boolean): void {
    this.viewport = bounds
    this.resize()
    if (this.dark !== dark) {
      this.dark = dark
      const placement = this.floating ? 'floating' : 'attached'
      void this.request({ kind: 'layout', placement, dark, initial: false }).catch(() => {})
    }
  }

  dismiss(): void {
    this.viewport = null
    this.resize()
  }

  restore(): void {
    this.floating?.restore()
  }

  close(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    for (const finish of this.pending.values()) {
      finish()
    }
    this.floating?.close()
    if (!this.owner.isDestroyed()) {
      this.owner.contentView.removeChildView(this.view)
    }
    const guest = this.view.webContents
    if (!guest.isDestroyed()) {
      guest.close({ waitForBeforeUnload: false })
    }
  }
}
