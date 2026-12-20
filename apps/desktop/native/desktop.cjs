const { dialog, shell } = require('electron')
const { join } = require('node:path')
const { mkdir, stat } = require('node:fs/promises')
const { desktop } = require('./policy.cjs')
const { signFolder } = require('./local.cjs')
function id(v) {
  if (typeof v !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(v)) throw Error('invalid id')
  return encodeURIComponent(v)
}
function installPC(win, origin, profile) {
  const wc = win.webContents
  function guard(frame) {
    if (
      wc.isDestroyed() ||
      frame !== wc.mainFrame ||
      !desktop(wc.getURL(), origin) ||
      !desktop(frame.url, origin)
    )
      throw Error('Not a desktop frame')
  }
  async function own(path) {
    guard(wc.mainFrame)
    const response = await wc.session.fetch(origin + path, {
      credentials: 'include',
      redirect: 'error',
      cache: 'no-store'
    })
    if (!response.ok) throw Error('Not available')
    const value = await response.json()
    guard(wc.mainFrame)
    return value
  }
  wc.ipc.handle('aibo:choose-folder', async (e, purpose) => {
    guard(e.senderFrame)
    const result = await dialog.showOpenDialog(win, {
      properties:
        purpose === 'voice' || purpose === 'model'
          ? ['openDirectory']
          : ['openDirectory', 'createDirectory'],
      title:
        purpose === 'model'
          ? 'Live2D 모델 폴더 선택'
          : purpose === 'voice'
            ? 'Piper 음성 폴더 선택'
            : '작업 폴더 선택'
    })
    guard(e.senderFrame)
    if (result.canceled || !result.filePaths.length) return null
    const path = result.filePaths[0]
    return { path, signature: signFolder(path) }
  })
  wc.ipc.handle('aibo:reveal-area', async (e, workspaceId, projectId, areaId) => {
    guard(e.senderFrame)
    const list = await own(
      '/api/workspaces/' + id(workspaceId) + '/projects/' + id(projectId) + '/areas'
    )
    const path = list.find((r) => r.id === areaId)?.folder
    if (!path || !(await stat(path)).isDirectory()) throw Error('Folder unavailable')
    return !(await shell.openPath(path))
  })
  wc.ipc.handle('aibo:reveal-library', async (e, type) => {
    guard(e.senderFrame)
    if (type !== 'characters' && type !== 'voices') throw Error('Unknown library')
    const path = join(profile, 'core', type)
    await mkdir(path, { recursive: true, mode: 0o700 })
    return !(await shell.openPath(path))
  })
  require('./web.cjs').installWeb(win, origin)
  require('./terminal.cjs').installTerminal(win, origin, async ({ projectId, areaId, tabId }) => {
    const cmd = await own('/api/desktop/terminal/' + [projectId, areaId, tabId].map(id).join('/'))
    // A new terminal is not nested inside the developer's orchestration session.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !/^(?:ORCA_|AIBO_|ELECTRON_|NODE_OPTIONS$)/i.test(k))
    )
    return { ...cmd, env: { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor' } }
  })
}
module.exports = { installPC }
