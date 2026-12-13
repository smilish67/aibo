import { app, shell, type BrowserWindow } from 'electron'
import { channels } from '../../shared/aibo/companion'
import { isTrustedUIRendererMainFrame } from '../ipc/ui'
import { readActiveOrcaProfileId } from '../orca-profiles/profile-index-store'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { colleagueFolder } from './colleague-folder'
import { brainDialog } from './brain-dialog'
import { createBrainAsks } from './brain-ask-dialog'
import { stopBrainRequests } from './brain-delivery'
import { CompanionController } from './companion-controller'
import { parseAction, validatedBounds } from './companion-policy'
import { compareImpact, impactModels } from './impact-review'
import { inspectEnvironment } from './setup-environment'

const teardown = new Set<() => Promise<void>>()

export function registerCompanionBridge(owner: BrowserWindow): void {
  const renderer = owner.webContents
  const backgroundRequests = new Set<Promise<unknown>>()
  let controller: CompanionController | undefined
  let host: Electron.WebFrameMain | null = null
  let closing: Promise<void> | undefined
  let requests: AbortController | undefined
  function stopRequests(): void {
    requests?.abort()
    requests = undefined
  }
  function close(): Promise<void> {
    stopRequests()
    closing ??= (controller?.dispose() ?? Promise.resolve()).finally(async () => {
      await Promise.allSettled(backgroundRequests)
      teardown.delete(close)
    })
    return closing
  }
  function permitted(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
    return !closing && event.sender === renderer && isTrustedUIRendererMainFrame(event)
  }

  async function trustedRequest<T>(
    event: Electron.IpcMainInvokeEvent,
    run: () => Promise<T>
  ): Promise<T> {
    if (!permitted(event)) {
      throw new Error('허용되지 않은 요청이에요.')
    }
    const result = await run()
    if (!permitted(event)) {
      throw new Error('허용되지 않은 요청이에요.')
    }
    return result
  }
  function requestSignal(): AbortSignal {
    requests ??= new AbortController()
    return requests.signal
  }
  const asks = createBrainAsks(owner)
  renderer.ipc.on(channels.cancelBrainAsk, (event, id: unknown) => {
    if (permitted(event)) {
      asks.cancel(id)
    }
  })
  renderer.ipc.handle(channels.askBrain, (event, value: unknown) =>
    trustedRequest(event, () => {
      const request = asks.ask(value, requestSignal(), () => permitted(event))
      backgroundRequests.add(request)
      return request.finally(() => backgroundRequests.delete(request))
    })
  )
  renderer.ipc.handle(channels.brains, (event, value: unknown) =>
    trustedRequest(event, () => {
      const request = brainDialog(owner, value, requestSignal(), () => permitted(event))
      backgroundRequests.add(request)
      return request.finally(() => backgroundRequests.delete(request))
    })
  )
  renderer.ipc.handle(channels.colleagueFolder, (event, value: unknown) =>
    trustedRequest(event, () => {
      const signal = requestSignal()
      const request = colleagueFolder(value, {
        home: () => app.getPath('home'),
        activeProfileId: async () => {
          const profile = await readActiveOrcaProfileId()
          return !signal.aborted && permitted(event) ? profile : undefined
        },
        openFolder: async (folder) => {
          if (isBackgroundLaunch() || !owner.isVisible()) {
            throw new Error('Folder reveal unavailable')
          }
          return shell.openPath(folder)
        }
      })
      backgroundRequests.add(request)
      return request.finally(() => backgroundRequests.delete(request))
    })
  )
  renderer.ipc.handle(channels.environment, (event) => trustedRequest(event, inspectEnvironment))
  renderer.ipc.handle(channels.impactModels, (event) =>
    trustedRequest(event, () => impactModels(requestSignal()))
  )
  renderer.ipc.handle(channels.compareImpact, (event, value: unknown) =>
    trustedRequest(event, () => compareImpact(value, requestSignal()))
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
      stopRequests()
      void controller?.disconnect()
    }
  })
  renderer.on('render-process-gone', () => {
    host = null
    stopRequests()
    void controller?.disconnect()
  })
  renderer.once('destroyed', () => void close())
  owner.once('closed', () => void close())
  owner.once('session-end', () => void close())
}

export async function shutdownCompanion(): Promise<void> {
  stopBrainRequests()
  await Promise.all([...teardown].map((close) => close()))
}
