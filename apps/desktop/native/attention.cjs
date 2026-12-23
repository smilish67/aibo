// Two moments when the app speaks through the computer itself: a session needs someone who is
// looking elsewhere, and the app closes while agents are in the middle of something.
function attention({ BrowserWindow, Notification, dialog, sessions, name, staying, reopen }) {
  const open = () => BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed())
  // Without a reference a notification is collected before anyone clicks it.
  const shown = new Map()

  function notice({ target, title, body }) {
    const windows = open()
    // Whoever looks at Aibo sees it in the list, and Aibo says it.
    if (windows.length ? windows.some((win) => win.isFocused()) : !staying()) return
    const [win] = windows
    win?.flashFrame(true)
    win?.once('focus', () => win.flashFrame(false))
    if (!Notification.isSupported()) return
    const { tabId } = target
    shown.get(tabId)?.close()
    const note = new Notification({
      title: String(title).slice(0, 120),
      body: String(body).slice(0, 240)
    })
    shown.set(tabId, note)
    note.on('close', () => shown.get(tabId) === note && shown.delete(tabId))
    note.on('click', () => {
      shown.delete(tabId)
      if (!win || win.isDestroyed()) return reopen()
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
      sessions.emit('show', tabId, win.webContents)
    })
    note.show()
  }

  const atWork = () => sessions.list().filter((s) => s.state === 'working' || s.state === 'blocked')
  let asking = false
  /** Resolves with the chosen button. A second question while one is open gets no answer. */
  async function sure(busy, buttons, win) {
    if (asking) return
    asking = true
    const question = {
      type: 'question',
      title: '아이보',
      message:
        busy.length > 1
          ? '세션 ' + busy.length + '개가 일하고 있어요'
          : '‘' + (name(busy[0].target.tabId) ?? '세션') + '’ 일을 하고 있어요',
      detail: '끄면 거기서 멈춰요. 대화는 남아 있어서 다음에 이어서 열 수 있어요.',
      buttons,
      defaultId: 0,
      cancelId: buttons.length > 2 ? 2 : 0,
      noLink: true
    }
    try {
      return (await dialog.showMessageBox(...(win ? [win, question] : [question]))).response
    } finally {
      asking = false
    }
  }
  const agreed = new WeakSet()
  function closing(win, event) {
    // With a phone connected the work goes on without a window.
    if (staying() || agreed.has(win) || open().some((other) => other !== win)) return
    const busy = atWork()
    if (!busy.length) return
    event.preventDefault()
    void sure(busy, ['창만 내리고 계속하기', '멈추고 끄기', '취소'], win).then((choice) => {
      if (win.isDestroyed()) return
      if (choice === 0) win.minimize()
      if (choice !== 1) return
      agreed.add(win)
      win.close()
    })
  }
  /** Whoever ends the app where it has no window is asked the same. */
  async function mayQuit() {
    const busy = atWork()
    return !busy.length || (await sure(busy, ['계속 켜 두기', '멈추고 끄기'])) === 1
  }
  return { notice, closing, mayQuit }
}

module.exports = { attention }
