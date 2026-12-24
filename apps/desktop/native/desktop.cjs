const { dialog, shell } = require('electron')
const { join } = require('node:path')
const { mkdir, stat } = require('node:fs/promises')
const { desktop } = require('./policy.cjs')
const { signFolder, welcome, sessions, childEnv } = require('./local.cjs')
const { installOutside } = require('./outside.cjs')
const { tr } = require('./words.cjs')
function id(v) {
  if (typeof v !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(v)) throw Error('invalid id')
  return encodeURIComponent(v)
}
// What the app itself points to on the web, in the person's own browser.
const pages = {
  tailscale: 'https://tailscale.com/download',
  'tailscale-dns': 'https://login.tailscale.com/admin/dns',
  agy: 'https://antigravity.google/docs/getting-started/?tab=cli',
  codex: 'https://learn.chatgpt.com/docs/codex/cli',
  'live2d-samples': 'https://www.live2d.com/en/learn/sample/',
  pixi: 'https://cdn.jsdelivr.net/npm/pixi.js@6.5.10/dist/browser/pixi.min.js',
  'live2d-core': 'https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js',
  'live2d-display': 'https://cdn.jsdelivr.net/npm/pixi-live2d-display@0.4.0/dist/cubism4.min.js'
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
  wc.ipc.handle('aibo:pc-welcome', async (e, action) => {
    guard(e.senderFrame)
    if (!['status', 'create', 'continue'].includes(action)) return 'unavailable'
    const state = await welcome(action)
    guard(e.senderFrame)
    return state
  })
  wc.ipc.handle('aibo:choose-folder', async (e, purpose) => {
    guard(e.senderFrame)
    const result = await dialog.showOpenDialog(win, {
      properties:
        purpose === 'voice' || purpose === 'model'
          ? ['openDirectory']
          : ['openDirectory', 'createDirectory'],
      title:
        purpose === 'model'
          ? tr('Choose a Live2D model folder')
          : purpose === 'voice'
            ? tr('Choose a Piper voice folder')
            : tr('Choose a work folder')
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
  wc.ipc.handle('aibo:reveal-library', async (e, type, workspaceId) => {
    guard(e.senderFrame)
    if (type === 'memory') {
      const { path } = await own('/api/workspaces/' + id(workspaceId) + '/arcadia/vault/where')
      if (!(await stat(path)).isDirectory()) throw Error('Folder unavailable')
      return !(await shell.openPath(path))
    }
    if (type !== 'characters' && type !== 'voices') throw Error('Unknown library')
    const path = join(profile, 'core', type)
    await mkdir(path, { recursive: true, mode: 0o700 })
    return !(await shell.openPath(path))
  })
  wc.ipc.handle('aibo:open-page', async (e, name) => {
    guard(e.senderFrame)
    if (!Object.hasOwn(pages, name)) throw Error('Unknown page')
    await shell.openExternal(pages[name])
    return true
  })
  require('./web.cjs').installWeb(win, origin)
  const describe = async ({ projectId, areaId, tabId }) => ({
    ...(await own('/api/desktop/terminal/' + [projectId, areaId, tabId].map(id).join('/'))),
    env: childEnv()
  })
  require('./terminal.cjs').installTerminal(win, origin, describe, sessions)
  return { outside: installOutside(win, guard, profile) }
}
module.exports = { installPC }
