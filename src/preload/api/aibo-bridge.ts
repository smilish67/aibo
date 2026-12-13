import { ipcRenderer } from 'electron'
import { parseBrainRequest } from '../../shared/aibo/brain-actions'
import { isAskId, parseBrainAsk } from '../../shared/aibo/brain-ask'
import { parseColleagueFolderInput } from '../../shared/aibo/colleague-folder'
import { channels, type CompanionBridge, type CompanionState } from '../../shared/aibo/companion'
import { handoffRequest } from '../../shared/aibo/companion-handoff'

export const aiboDesktop: CompanionBridge = {
  askBrain: async (input) => {
    const request = process.isMainFrame && parseBrainAsk(input)
    if (!request || !navigator.userActivation?.isActive) {
      return { status: 'unavailable' }
    }
    return ipcRenderer.invoke(channels.askBrain, request)
  },
  cancelBrainAsk: (id) => {
    if (process.isMainFrame && isAskId(id)) {
      ipcRenderer.send(channels.cancelBrainAsk, id)
    }
  },
  brains: async (input) => {
    const request = process.isMainFrame && parseBrainRequest(input)
    if (!request || (request.action !== 'list' && !navigator.userActivation?.isActive)) {
      return { status: 'unavailable' }
    }
    return ipcRenderer.invoke(channels.brains, request)
  },
  colleagueFolder: async (input) => {
    const request = process.isMainFrame && parseColleagueFolderInput(input)
    if (!request || (request.action === 'reveal' && !navigator.userActivation?.isActive)) {
      throw new Error('colleague_folder_unavailable')
    }
    return ipcRenderer.invoke(channels.colleagueFolder, request)
  },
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
