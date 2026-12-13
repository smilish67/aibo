import { randomUUID } from 'node:crypto'
import type { BrowserWindow } from 'electron'
import {
  restingFace,
  type CompanionAction,
  type CompanionState,
  type Viewport
} from '../../shared/aibo/companion'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { AmadeusFailure } from './amadeus-installation'
import { AmadeusRuntime } from './amadeus-runtime'
import { canSendToCompanion } from './companion-policy'
import { companionSettings } from './companion-settings'
import { CompanionView } from './companion-view'

const disconnected = '아마데우스 연결이 끊어졌어요. 다시 연결해 주세요.'
const saveFailure = '연결 설정을 저장하지 못했어요. Aibo의 저장 권한을 확인해 주세요.'
const readFailure = '연결 설정을 읽지 못했어요. 저장된 승인을 사용할 수 없어요.'
const draftFull = '입력할 수 있는 글자 수를 넘었어요. 기존 초안을 줄인 뒤 다시 시도해 주세요.'

const resetGuest = { face: restingFace, shared: false, token: undefined, error: undefined }

export class CompanionController {
  private readonly settings = companionSettings()
  private ready?: Promise<void>
  private generation = 0
  private readonly lost = (): void => void this.disconnect(disconnected)
  private readonly runtime = new AmadeusRuntime({ onDisconnect: this.lost })
  private attempt?: AbortController
  private fingerprint?: string
  private view?: CompanionView
  private state: CompanionState = {
    phase: 'off',
    revision: 0,
    panel: false,
    ...resetGuest,
    placement: this.settings.value.placement,
    ...this.settings.approval
  }
  private closing?: Promise<void>
  private disposed = false

  constructor(
    private readonly owner: BrowserWindow,
    private readonly publish: (state: CompanionState) => void,
    private readonly handoff: (text: string) => void
  ) {
    this.ready = this.settings.flush().then(() => {
      this.ready = undefined
      this.state = {
        ...this.state,
        ...this.settings.approval,
        placement: this.settings.value.placement,
        error: this.settings.failedToLoad ? readFailure : undefined
      }
    })
  }

  private update(patch: Partial<CompanionState>): void {
    this.state = { ...this.state, ...patch, revision: this.state.revision + 1 }
    if (!this.disposed) {
      this.publish(this.state)
    }
  }

  private async remember(keep: boolean): Promise<void> {
    if (keep && !this.fingerprint) {
      return
    }
    try {
      await this.settings.update({ fingerprint: keep ? this.fingerprint : undefined, keep })
      this.update({ keep, approved: keep, error: undefined })
    } catch {
      this.update({ error: saveFailure })
    }
  }

  private async inspect(): Promise<void> {
    if (this.state.phase !== 'off' && this.state.phase !== 'error') {
      return
    }
    if (process.platform !== 'win32' || isBackgroundLaunch()) {
      this.update({
        phase: 'error',
        panel: true,
        error:
          process.platform !== 'win32'
            ? '이 연결은 아마데우스가 설치된 Windows PC에서 지원해요.'
            : '백그라운드에서는 연결할 수 없어요. Aibo를 직접 열어 주세요.'
      })
      return
    }
    const attempt = new AbortController()
    this.attempt = attempt
    this.update({ phase: 'inspecting', panel: true, error: undefined })
    const status = await this.runtime.inspect(attempt.signal)
    await this.settings.flush()
    if (attempt.signal.aborted) {
      return
    }
    if (!status.available) {
      this.update({
        phase: 'error',
        error:
          '이 PC에서 아마데우스 설치를 확인하지 못했어요. 설치 상태와 WSL을 확인한 뒤 다시 시도해 주세요.'
      })
      return
    }
    this.fingerprint = status.fingerprint
    // Remembering consent never starts WSL or the companion on application startup.
    if (this.settings.value.keep && this.settings.value.fingerprint === status.fingerprint) {
      await this.connect()
    } else {
      this.update({ phase: 'confirm', token: randomUUID(), approved: false, keep: false })
    }
  }

  private async connect(keep?: boolean): Promise<void> {
    const revision = this.settings.approvalRevision
    const signal = this.attempt?.signal
    const fingerprint = this.fingerprint
    if (!signal || signal.aborted || !fingerprint) {
      return
    }
    this.update({ phase: 'loading', token: undefined, error: undefined })
    try {
      const connection = await this.runtime.start(fingerprint)
      if (signal.aborted) {
        return
      }
      const view = new CompanionView(this.owner, this.settings, {
        onHandoff: (text) => {
          if (!signal.aborted && this.view === view && this.state.phase === 'connected') {
            this.handoff(text)
          }
        },
        onFace: (face) => {
          if (!signal.aborted && this.view === view) {
            this.update({ face })
          }
        },
        onClose: () => void this.disconnect(),
        onDismiss: () => this.dismiss(),
        onLost: this.lost,
        onSaveFailure: () => this.update({ error: saveFailure })
      })
      this.view = view
      await view.load(this.state.placement)
      if (signal.aborted) {
        return
      }
      // Never re-grant consent revoked during startup.
      if (keep !== undefined && revision === this.settings.approvalRevision) {
        await this.remember(keep)
        if (signal.aborted) {
          return
        }
      }
      this.update({ phase: 'connected', shared: !connection.owned })
    } catch (error) {
      if (!signal.aborted) {
        await this.disconnect(
          error instanceof AmadeusFailure
            ? error.message
            : '아마데우스 화면을 열지 못했어요. 설치 버전을 확인한 뒤 다시 연결해 주세요.'
        )
      }
    }
  }

  private dismiss(): void {
    this.view?.dismiss()
    this.update({ panel: false })
  }

  disconnect(error?: string): Promise<void> {
    if (this.closing) {
      return this.closing
    }
    this.generation++
    this.attempt?.abort()
    this.attempt = undefined
    this.fingerprint = undefined
    const view = this.view
    this.view = undefined
    const closing = this.runtime.stop().finally(async () => {
      // Closing the floating window may queue a final position save.
      await this.settings.flush()
      this.closing = undefined
      this.update({
        phase: error ? 'error' : 'off',
        panel: !!error,
        error,
        ...this.settings.approval
      })
    })
    this.closing = closing
    this.update({ phase: 'closing', ...resetGuest })
    view?.close()
    return closing
  }

  async dispose(): Promise<void> {
    this.disposed = true
    await Promise.all([this.disconnect(), this.runtime.dispose()])
  }

  fit(bounds: Viewport | null, dark: boolean): void {
    if (this.state.phase === 'connected') {
      this.view?.fit(this.state.panel ? bounds : null, dark)
    }
  }

  async reply(): Promise<string> {
    if (!this.view || this.state.phase !== 'connected' || !this.state.face.hasReply) {
      return ''
    }
    return this.view.request({ kind: 'reply' })
  }

  async run(action: CompanionAction): Promise<CompanionState> {
    if (this.disposed || this.state.phase === 'closing') {
      return this.state
    }
    if (action.kind === 'forget') {
      await this.remember(false)
      return this.state
    }
    if (action.kind === 'disconnect' || (action.kind === 'dismiss' && this.ready)) {
      await this.disconnect()
      return this.state
    }
    if (this.ready) {
      const generation = this.generation
      await this.ready
      if (this.disposed || generation !== this.generation) {
        return this.state
      }
    }
    const view = this.view
    const connected = this.state.phase === 'connected'
    switch (action.kind) {
      case 'status':
        break
      case 'open':
        await this.inspect()
        break
      case 'approve':
        if (this.state.phase === 'confirm' && this.state.token === action.token) {
          await this.connect(action.keep)
        }
        break
      case 'dismiss':
        if (connected) {
          this.dismiss()
        } else {
          await this.disconnect()
        }
        break
      case 'restore':
        this.update({ panel: true })
        view?.restore()
        break
      case 'auto':
        if (connected) {
          await this.remember(action.keep)
        }
        break
      case 'place':
        if (!view || !connected || action.placement === this.state.placement) {
          break
        }
        try {
          await view.place(action.placement)
          if (view !== this.view) {
            break
          }
          this.update({ placement: action.placement, panel: true, error: undefined })
          await this.settings
            .update({ placement: action.placement })
            .catch(() => this.update({ error: saveFailure }))
        } catch {
          if (view === this.view) {
            await this.disconnect(disconnected)
          }
        }
        break
      case 'collapse':
      case 'compose':
      case 'draft':
      case 'files':
      case 'previewGesture':
      case 'sound':
      case 'stop':
      case 'tab':
      case 'voice': {
        if (!view || !canSendToCompanion(this.state, action)) {
          break
        }
        try {
          const result = await view.request(action)
          if (view === this.view) {
            this.update({ error: result === 'full' ? draftFull : undefined })
          }
        } catch {
          if (view === this.view) {
            this.update({ error: '아마데우스에서 요청을 처리하지 못했어요. 다시 시도해 주세요.' })
          }
        }
      }
    }
    return this.state
  }
}
