import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Share, SquarePlus } from 'lucide-react'
import { post, request, RequestError, WorkspaceGate, type ShellProps } from '@aibo/client'
import { tr } from '@aibo/words'
import { rich } from '@aibo/words/react'
import { App } from './app'
import { Mark } from './mark'

// The way in. The PC gives a key once, by a picture the camera reads. Without one the phone shows
// a number, and whoever sits at the PC says whether it is theirs.
type At = 'opening' | 'away' | 'knock' | 'install' | 'ready' | 'hosted'

/** Opened from the home screen, not in a browser. */
export const installed = () =>
  matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true
const here = 'aibo:in-browser'

export const Splash = ({ children }: { children?: ReactNode }) => (
  <main className="gate" aria-busy={!children}>
    <Mark />
    {children ?? <span className="sr" role="status" children={tr('Opening')} />}
  </main>
)

async function arrive(): Promise<At> {
  if (installed()) {
    history.replaceState(history.state, '', location.pathname + location.hash)
    return 'ready'
  }
  if (localStorage.getItem(here) || !navigator.maxTouchPoints) return 'ready'
  // The app on the home screen starts with nothing from the browser. The address it is made
  // from carries a key of its own.
  const { key } = await request<{ key: string }>('/api/phone/key', post())
  history.replaceState(null, '', location.pathname + '?k=' + key)
  return 'install'
}
async function open(): Promise<At> {
  try {
    await request('/api/phone')
    return await arrive().catch(() => 'ready' as const)
  } catch (error) {
    const status = error instanceof RequestError ? error.status : 0
    if (status === 404) return 'hosted'
    if (status !== 401) return 'away'
  }
  const key = new URLSearchParams(location.search).get('k')
  if (!key) return 'knock'
  try {
    await request('/api/phone/pair', post({ key }))
  } catch (error) {
    return error instanceof RequestError && error.status < 500 ? 'knock' : 'away'
  }
  // Whatever an earlier sign-in left here belongs to nobody any more.
  localStorage.clear()
  return arrive().catch(() => 'ready' as const)
}

export function Gate() {
  const [at, go] = useState<At>('opening')
  const enter = useCallback(() => void open().then(go), [])
  const once = useRef(false)
  useEffect(() => {
    if (once.current) return
    once.current = true
    enter()
  }, [enter])
  useEffect(() => {
    if (at !== 'away') return
    const timer = setInterval(enter, 4000)
    const back = () => document.hidden || enter()
    document.addEventListener('visibilitychange', back)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', back)
    }
  }, [at, enter])
  if (at === 'opening') return <Splash />
  if (at === 'away')
    return (
      <Splash>
        <h1>{tr('Not connected to your PC')}</h1>
        <p>{tr('Check that the PC is on and that Tailscale is connected on this phone.')}</p>
        <button className="soft" onClick={enter}>
          {tr('Reconnect')}
        </button>
      </Splash>
    )
  if (at === 'knock') return <Knock enter={enter} />
  if (at === 'install') return <Install stay={() => go('ready')} />
  if (at === 'hosted') return <WorkspaceGate shell={App} waiting={<Splash />} />
  return <WorkspaceGate shell={Own} waiting={<Splash />} outside={<Outside enter={enter} />} />
}
/** The phone of someone's own PC, with everything that runs there. */
const Own = (props: ShellProps) => <App {...props} pc />

/** Signed out at the PC while the app was open. */
function Outside({ enter }: { enter: () => void }) {
  useEffect(enter, [enter])
  return <Splash />
}

function Knock({ enter }: { enter: () => void }) {
  const [number, show] = useState<string>()
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout>
    async function knock() {
      try {
        const { id, number } = await request<{ id: string; number: string }>('/api/phone/knock', post())
        if (!live) return
        show(number)
        for (;;) {
          await new Promise((next) => (timer = setTimeout(next, 2000)))
          if (!live) return
          const { state } = await request<{ state: string }>('/api/phone/knock/again', post({ id }))
          if (state !== 'ready') continue
          localStorage.clear()
          return enter()
        }
      } catch {
        // The number has run out, or the PC is not there for a moment.
        if (live) timer = setTimeout(knock, 3000)
      }
    }
    void knock()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [enter])
  return (
    <Splash>
      <h1>{tr('Connect from your PC')}</h1>
      <p>{tr('Aibo on your PC shows this number. If it matches, press “Yes, connect”.')}</p>
      <output className="gate-number" aria-live="polite">
        {number ?? '····'}
      </output>
    </Splash>
  )
}

function Install({ stay }: { stay: () => void }) {
  return (
    <Splash>
      <h1>{tr('On the Home Screen it becomes an app')}</h1>
      <ol className="gate-steps">
        <li>
          <Share />
          <span>
            {rich('Tap {part}{part2}', {
              part: <b>{tr('Share')}</b>,
              part2: <small>{tr("If you don't see it, it's in ··· next to the address bar")}</small>
            })}
          </span>
        </li>
        <li>
          <SquarePlus />
          <span>{rich('Choose {part}', { part: <b>{tr('Add to Home Screen')}</b> })}</span>
        </li>
        <li>
          <img src="./icon-180.png" alt="" />
          <span>{rich('Open {part} on the Home Screen', { part: <b>{tr('Aibo')}</b> })}</span>
        </li>
      </ol>
      <button
        className="quiet"
        onClick={() => {
          localStorage.setItem(here, '1')
          stay()
        }}
      >
        {tr('Just use the browser')}
      </button>
    </Splash>
  )
}
