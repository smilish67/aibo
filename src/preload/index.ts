import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AiboBridge } from '../shared/bridge'
async function request(channel: string, ...args: unknown[]) {
  const result = await ipcRenderer.invoke(channel, ...args)
  if (!result?.ok) throw new Error(result?.error || '작업을 완료하지 못했어요.')
  return result.value
}
const api: AiboBridge = {
  platform: process.platform,
  mode: process.argv.includes('--aibo-companion') ? 'companion' : 'desk',
  invoke(op, args) {
    return request('aibo:invoke', op, args)
  },
  drop(owner, files) {
    if (!Array.isArray(files) || files.length < 1 || files.length > 100)
      return Promise.reject(new Error('파일을 1개에서 100개까지 옮길 수 있어요.'))
    const names = files.map((f) => webUtils.getPathForFile(f))
    if (names.some((p) => !p))
      return Promise.reject(new Error('컴퓨터에 저장된 파일을 끌어 주세요.'))
    return request('aibo:drop', owner, names)
  },
  on(listener) {
    const callback = (_: unknown, event: Parameters<typeof listener>[0]) => listener(event)
    ipcRenderer.on('aibo:event', callback)
    return () => {
      ipcRenderer.removeListener('aibo:event', callback)
    }
  }
}
contextBridge.exposeInMainWorld('aibo', api)
