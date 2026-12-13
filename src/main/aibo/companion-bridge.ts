import type { BrowserWindow } from 'electron'
import { channels } from '../../shared/aibo/companion'
import { isTrustedUIRendererMainFrame } from '../ipc/ui'
import { CompanionController } from './companion-controller'
import { parseAction, validatedBounds } from './companion-policy'
import { compareImpact, impactModels } from './impact-review'
import { inspectEnvironment } from './setup-environment'

const teardown = new Set<() => Promise<void>>()

export function registerCompanionBridge(owner: BrowserWindow): void {
  const renderer = owner.webContents
  let controller: CompanionController | undefined
  let host: Electron.WebFrameMain | null = null
  let closing: Promise<void> | undefined
  let reviews: AbortController | undefined
  function stopReviews(): void {
    reviews?.abort()
    reviews = undefined
  }
  function close(): Promise<void> {
    stopReviews()
    closing ??= (controller?.dispose() ?? Promise.resolve()).finally(() => teardown.delete(close))
    return closing
  }
  function permitted(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
    return !closing && event.sender === renderer && isTrustedUIRendererMainFrame(event)
  }

  async function trustedRead<T>(
    event: Electron.IpcMainInvokeEvent,
    read: () => Promise<T>
  ): Promise<T> {
    if (!permitted(event)) {
      throw new Error('허용되지 않은 요청이에요.')
    }
    const result = await read()
    if (!permitted(event)) {
      throw new Error('허용되지 않은 요청이에요.')
    }
    return result
  }
  function reviewSignal(): AbortSignal {
    reviews ??= new AbortController()
    return reviews.signal
  }
  renderer.ipc.handle(channels.environment, (event) => trustedRead(event, inspectEnvironment))
  renderer.ipc.handle(channels.impactModels, (event) =>
    trustedRead(event, () => impactModels(reviewSignal()))
  )
  renderer.ipc.handle(channels.compareImpact, (event, value: unknown) =>
    trustedRead(event, () => compareImpact(value, reviewSignal()))
  )
  renderer.ipc.handle(channels.action, (event, value: unknown) => {
    const action = parseAction(value)
    if (!permitted(event) || !action) {
      throw new Error('허용되지 않은 요청이에요.')
    }
    host = event.senderFrame
    controller ??= new CompanionController(
      owner,
      (state) => {
        if (!renderer.isDestroyed()) {
          renderer.send(channels.state, state)
        }
      },
      (text) => {
        if (
          host &&
          !closing &&
          !renderer.isDestroyed() &&
          !host.detached &&
          isTrustedUIRendererMainFrame({ sender: renderer, senderFrame: host })
        ) {
          host.send(channels.handoff, text)
        }
      }
    )
    return controller.run(action)
  })
  renderer.ipc.handle(channels.reply, (event) =>
    permitted(event) ? (controller?.reply() ?? '') : ''
  )
  renderer.ipc.on(channels.viewport, (event, value: unknown, dark: unknown) => {
    if (permitted(event) && typeof dark === 'boolean') {
      controller?.fit(validatedBounds(value), dark)
    }
  })

  teardown.add(close)
  renderer.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) {
      host = null
      stopReviews()
      void controller?.disconnect()
    }
  })
  renderer.on('render-process-gone', () => {
    host = null
    stopReviews()
    void controller?.disconnect()
  })
  renderer.once('destroyed', () => void close())
  owner.once('closed', () => void close())
  owner.once('session-end', () => void close())
}

export async function shutdownCompanion(): Promise<void> {
  await Promise.all([...teardown].map((close) => close()))
}
