/* Adapted from MIT Orca 4bc25c26e6925c18d440acee96522eb1917e4468
 * src/main/window/presentation/window-bounds-validation.ts
 * src/main/window/main-window/main-window-state-lifecycle.ts
 * Copyright (c) 2026 Lovecast Inc. See ORCA-LICENSE.txt.
 */
const { readFileSync, writeFileSync } = require('node:fs')

function rectHasVisibleAreaOnAnyDisplay(screen, rect, minVisibleWidth, minVisibleHeight) {
  return screen.getAllDisplays().some(({ workArea: wa }) => {
    const overlapX = Math.max(0, Math.min(rect.x + rect.width, wa.x + wa.width) - Math.max(rect.x, wa.x))
    const overlapY = Math.max(
      0,
      Math.min(rect.y + rect.height, wa.y + wa.height) - Math.max(rect.y, wa.y)
    )
    // Check the caption as well as the body of the window.
    return rect.y >= wa.y && overlapX >= minVisibleWidth && overlapY >= minVisibleHeight
  })
}

function restore(screen, file) {
  try {
    const { x, y, width, height, maximized } = JSON.parse(readFileSync(file, 'utf8'))
    const bounds = { x, y, width, height }
    if (
      Object.values(bounds).every(Number.isSafeInteger) &&
      width >= 600 &&
      height >= 400 &&
      width <= 32768 &&
      height <= 32768 &&
      rectHasVisibleAreaOnAnyDisplay(screen, bounds, 160, 80)
    ) {
      return { bounds, maximized: maximized === true }
    }
  } catch {
    // First launch, corrupt preferences or a display change.
  }
  const { width, height } = screen.getPrimaryDisplay().workArea
  return { bounds: { width: Math.min(1440, width), height: Math.min(920, height) } }
}

function installLifecycle(win, maximized, file) {
  // A GPU failure can suppress ready-to-show. Reveal once, including on retry.
  let revealed = false
  const fallback = setTimeout(reveal, 10000)
  fallback.unref()
  function reveal() {
    if (revealed || win.isDestroyed()) return
    revealed = true
    clearTimeout(fallback)
    if (maximized) win.maximize()
    win.show()
  }
  win.once('ready-to-show', reveal)
  win.once('closed', () => clearTimeout(fallback))

  // Capture the last window before teardown can emit minimum-size bounds.
  win.once('close', () => {
    if (!revealed || win.isFullScreen() || win.isMinimized()) return
    const bounds = win.getNormalBounds()
    if (bounds.width <= 600 || bounds.height <= 400) return
    try {
      writeFileSync(file, JSON.stringify({ ...bounds, maximized: win.isMaximized() }), { mode: 0o600 })
    } catch {
      // A read-only profile must not prevent exit.
    }
  })
}

module.exports = { restore, installLifecycle }
