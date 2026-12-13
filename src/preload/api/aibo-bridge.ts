import { ipcRenderer } from 'electron'
import { channels, type CompanionBridge, type CompanionState } from '../../shared/aibo/companion'
import { handoffRequest } from '../../shared/aibo/companion-handoff'

export const aiboDesktop: CompanionBridge = {
  impactModels: () => ipcRenderer.invoke(channels.impactModels),
  compareImpact: (input) => ipcRenderer.invoke(channels.compareImpact, input),
  inspectEnvironment: () => ipcRenderer.invoke(channels.environment),
  run: (action) => ipcRenderer.invoke(channels.action, action),
  fit: (bounds, dark) => ipcRenderer.send(channels.viewport, bounds, dark),
  reply: () => ipcRenderer.invoke(channels.reply),
  onHandoff: (receive) => {
    if (!process.isMainFrame) {
      return () => {}
    }
    const handler = (_event: Electron.IpcRendererEvent, value: unknown): void => {
      const text = handoffRequest(value)
      if (text) {
        receive(text)
      }
    }
    ipcRenderer.on(channels.handoff, handler)
    return () => {
      ipcRenderer.removeListener(channels.handoff, handler)
    }
  },
  subscribe: (onChange) => {
    const handler = (_event: Electron.IpcRendererEvent, state: CompanionState): void =>
      onChange(state)
    ipcRenderer.on(channels.state, handler)
    return () => {
      ipcRenderer.removeListener(channels.state, handler)
    }
  }
}
