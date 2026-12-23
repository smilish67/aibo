import type { WorkspaceClient } from './transport.ts'

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((done) => {
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', () => (clearTimeout(timer), done()), { once: true })
  })

/** Stays on the line of one conversation and hears what Aibo does in it, wherever it was asked.
 * The line may break or fall asleep with the device: it comes back by itself. */
export function followCompanion(
  client: WorkspaceClient,
  url: string,
  on: {
    hear: (frame: unknown) => void
    link?: (up: boolean) => void
    /** Back on the line, and nothing is going on there. */
    quiet?: () => void
  }
) {
  const life = new AbortController()
  let line = new AbortController()
  let away = 0
  const wake = () => {
    // A line from before the device slept may look open and carry nothing any more.
    if (document.hidden) away = Date.now()
    else if (away && Date.now() - away > 4000) line.abort()
  }
  const cut = () => line.abort()
  async function listen(signal: AbortSignal, heard: () => void) {
    const response = await fetch(url, { signal, cache: 'no-store' })
    if (response.status === 401) await client.request('/api/auth/me')
    if (!response.ok || !response.body) throw Error('unavailable')
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let rest = ''
    let first = true
    let going = false
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      heard()
      const lines = (rest + value).split('\n')
      rest = lines.pop()!
      for (const text of lines) {
        if (text) {
          const frame = JSON.parse(text)
          going ||= frame.type === 'turn'
          try {
            on.hear(frame)
          } catch {
            // A newer Aibo may say things this app does not know yet.
          }
        } else if (first) {
          // Everything that is going on has been told. A turn that is not among it is over.
          first = false
          on.link?.(true)
          if (!going) on.quiet?.()
        }
      }
    }
  }
  async function stay() {
    let failures = 0
    while (!life.signal.aborted) {
      line = new AbortController()
      let silence: ReturnType<typeof setTimeout> | undefined
      const heard = () => {
        failures = 0
        clearTimeout(silence)
        silence = setTimeout(() => line.abort(), 40000)
      }
      heard()
      await listen(line.signal, heard).catch(() => {})
      clearTimeout(silence)
      if (life.signal.aborted) return
      on.link?.(false)
      const woken = line.signal.aborted
      line = new AbortController()
      if (!woken) await pause(Math.min(8000, 400 * 2 ** failures++), line.signal)
    }
  }
  document.addEventListener('visibilitychange', wake)
  window.addEventListener('online', cut)
  void stay()
  return () => {
    life.abort()
    line.abort()
    document.removeEventListener('visibilitychange', wake)
    window.removeEventListener('online', cut)
    on.link?.(false)
  }
}
