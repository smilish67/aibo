import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { Bell, Copy, Plus, RefreshCw, Smartphone } from 'lucide-react'
import { encode } from 'uqr'
import { post } from '@aibo/client'
import { tr } from '@aibo/words'
import { rich } from '@aibo/words/react'
import { failure, Group, localReview, Status, updated, useHost } from './shared'
import './phones.css'

type Trouble = 'missing' | 'off' | 'https' | 'failed'
type Phones = {
  on: boolean
  /** Goes on for the phone when the window is closed. */
  stay: boolean
  trouble?: Trouble
  address?: string
  /** Phones in the same private network. */
  near: number
  phones: { id: string; name: string; seenAt: string; here: boolean; notified: boolean }[]
  /** Phones that opened the address without a QR code and show a number. */
  knocks: { id: string; name: string; number: string }[]
}
type Store = {
  state?: Phones
  error?: unknown
  refresh: () => void
  change: (data: { on?: boolean; stay?: boolean }) => void
  remove: (phone: Phones['phones'][number]) => void
  answer: (id: string, allow: boolean) => void
  /** Someone is looking at the list right now. */
  look: () => () => void
}
const root = '/api/phone'
const Store = createContext<Store | undefined>(undefined)

export function PhoneStore({ children }: { children: ReactNode }) {
  const { client, workspace, notify } = useHost()
  const [state, set] = useState<Phones>()
  const [error, fail] = useState<unknown>()
  const [looking, look] = useState(0)
  const latest = useRef(0)
  const mine = localReview && workspace.role === 'owner'
  const read = useCallback(
    async (init?: RequestInit, path = root) => {
      const key = ++latest.current
      try {
        const next = await client.request<Phones>(path, init)
        if (latest.current === key) set(next)
        fail(undefined)
      } catch (e) {
        if (init) notify(failure(e))
        else if (latest.current === key) fail(e)
      }
    },
    [client, notify]
  )
  const on = state?.on
  useEffect(() => {
    if (!mine) return
    const again = () => document.visibilityState === 'visible' && void read()
    again()
    document.addEventListener('visibilitychange', again)
    // A phone may knock at any time, but only while the door is open.
    const timer = on || looking ? setInterval(again, looking ? 1500 : 5000) : undefined
    return () => {
      document.removeEventListener('visibilitychange', again)
      clearInterval(timer)
    }
  }, [mine, read, on, !!looking])
  const store = useMemo<Store>(
    () => ({
      state,
      error,
      refresh: () => void read(post(), root + '/retry'),
      change: (data) => void read(updated('PUT', data)),
      remove: (phone) =>
        void client
          .request(root + '/devices/' + encodeURIComponent(phone.id), { method: 'DELETE' })
          .then(
            () => notify(tr('Disconnected {name}', { name: phone.name })),
            (e) => notify(failure(e))
          )
          .finally(() => void read()),
      answer: (id, allow) => void read(post({ id, allow }), root + '/knock/answer'),
      look: () => {
        look((n) => n + 1)
        return () => look((n) => n - 1)
      }
    }),
    [client, notify, read, state, error]
  )
  return <Store.Provider value={mine ? store : undefined}>{children}</Store.Provider>
}

/** Everything that rises over the work for a moment, a phone at the door first of all. */
export function Notices({ children }: { children: ReactNode[] }) {
  const store = useContext(Store)
  const knocks = store?.state?.knocks ?? []
  if (!knocks.length && !children.some(Boolean)) return null
  return (
    <div className="d-notices">
      {children}
      {knocks.map((k) => (
        <div className="d-toast ph-knock" role="alert" key={k.id}>
          <Smartphone size={17} />
          <span>{rich('Does {name} show {number}?', { name: k.name, number: <b>{k.number}</b> })}</span>
          <button className="ph-yes" onClick={() => store!.answer(k.id, true)}>
            {tr('Yes, connect')}
          </button>
          <button onClick={() => store!.answer(k.id, false)}>{tr('No')}</button>
        </div>
      ))}
    </div>
  )
}

function Code({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const { size, data } = encode(text, { ecc: 'M', border: 3 })
    const dots = data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : [])))
    return { size, path: dots.join('') }
  }, [text])
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={tr('QR code to connect')}
    >
      <path d={path} />
    </svg>
  )
}

function Connect({ state }: { state: Phones }) {
  const { client, notify } = useHost()
  const [url, set] = useState<string>()
  const [error, fail] = useState<unknown>()
  const [again, retry] = useState(0)
  const count = state.phones.length
  useEffect(() => {
    // A code lets one phone in, and only for half an hour.
    let gone = false
    const make = () =>
      client.request<{ url: string }>(root + '/key', post()).then(
        (key) => {
          if (gone) return
          set(key.url)
          fail(undefined)
        },
        (e) => !gone && fail(e)
      )
    void make()
    const timer = setInterval(make, 20 * 60000)
    return () => {
      gone = true
      clearInterval(timer)
    }
  }, [client, state.address, count, again])
  return (
    <div className="ph-connect">
      <div className="ph-code">
        {url ? <Code text={url} /> : <Status error={error} reload={() => retry(again + 1)} />}
      </div>
      <ol>
        <li>
          <b>{tr('Turn on Tailscale on the phone')}</b>
          {!state.near && (
            <small>{tr('Get it from the App Store and log in with the same account as this PC.')}</small>
          )}
        </li>
        <li>
          <b>{tr('Point the camera at the QR code')}</b>
        </li>
        <li>
          <b>{tr('Add it to the Home Screen')}</b>
          <small>{tr('The phone shows you how.')}</small>
        </li>
      </ol>
      <button
        className="ph-address"
        title={tr('Copy address')}
        onClick={() =>
          void navigator.clipboard.writeText('https://' + state.address + '/').then(
            () => notify(tr('Copied the address')),
            () => notify(tr("Couldn't copy the address"))
          )
        }
      >
        <span className="d-truncate">{state.address}</span>
        <Copy size={13} />
      </button>
    </div>
  )
}

const troubles: Record<Trouble, { text: string; label?: string; page?: 'tailscale' | 'tailscale-dns' }> =
  {
    missing: {
      text: tr('You need the Tailscale app, which links your phone and this PC.'),
      label: tr('Get Tailscale'),
      page: 'tailscale'
    },
    off: { text: tr('Tailscale on this PC is off or not logged in.') },
    https: {
      text: tr('HTTPS certificates have to be turned on in the Tailscale settings.'),
      label: tr('Open settings'),
      page: 'tailscale-dns'
    },
    failed: { text: tr('Got no address from Tailscale.') }
  }

function since(iso: string) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (minutes < 2) return tr('Seen just now')
  if (minutes < 60) return tr('Seen {minutes}m ago', { minutes })
  if (minutes < 60 * 24) return tr('Seen {round}h ago', { round: Math.round(minutes / 60) })
  return tr('Seen {round}d ago', { round: Math.round(minutes / 1440) })
}

export function PhoneSettings() {
  const store = useContext(Store)
  const look = store?.look
  useEffect(() => look?.(), [look])
  const [more, add] = useState(false)
  const count = store?.state?.phones.length ?? 0
  // The new phone is in the list now, and that is what one wants to see.
  useEffect(() => add(false), [count])
  if (!store) return <p>{tr('The first account of this PC can set this.')}</p>
  const { state, error, refresh, change, remove } = store
  if (!state) return <Status error={error} reload={refresh} />
  const { on, trouble, address, phones, stay } = state
  if (!on)
    return (
      <div className="ph-empty">
        <Smartphone />
        <h3>{tr('Aibo on your phone, too')}</h3>
        <p>{tr("Talk, check in and carry on the work of this PC while you're out.")}</p>
        <button className="d-primary" onClick={() => change({ on: true })}>
          {tr('Turn on')}
        </button>
      </div>
    )
  const off = (
    <button className="ph-off" onClick={() => change({ on: false })}>
      {tr('Turn off the phone connection')}
    </button>
  )
  if (trouble) {
    const { text, label, page } = troubles[trouble]
    return (
      <div className="ph-empty">
        <Smartphone />
        <p role="alert">{text}</p>
        <div className="d-row">
          {page && (
            <button className="d-primary" onClick={() => void window.aiboPC?.openPage?.(page)}>
              {label}
            </button>
          )}
          <button onClick={refresh}>
            <RefreshCw />
            {tr('Check again')}
          </button>
        </div>
        <div className="ph-foot">{off}</div>
      </div>
    )
  }
  if (!address)
    return (
      <div className="ph-empty">
        <Smartphone />
        <p role="status">{tr('Getting the address for your phone ready…')}</p>
      </div>
    )
  return (
    <div className="ph">
      {(more || !phones.length) && <Connect state={state} />}
      {!!phones.length && (
        <Group title={tr('Connected phones')}>
          <ul aria-label={tr('Connected phones')}>
            {phones.map((p) => (
              <li key={p.id} data-here={p.here || undefined}>
                <Smartphone />
                <span>
                  <b>{p.name}</b>
                  <small>
                    {p.here ? tr('Looking now') : since(p.seenAt)}
                    {p.notified && (
                      <Bell size={11} role="img" aria-label={tr('Notifications on')}>
                        <title>{tr('Notifications on')}</title>
                      </Bell>
                    )}
                  </small>
                </span>
                <button aria-label={tr('Disconnect {name}', { name: p.name })} onClick={() => remove(p)}>
                  {tr('Disconnect')}
                </button>
              </li>
            ))}
          </ul>
          {!more && (
            <button onClick={() => add(true)}>
              <Plus />
              {tr('Connect another phone')}
            </button>
          )}
        </Group>
      )}
      <Group note={tr('This PC stays awake while it is plugged in.')}>
        <label className="ph-stay">
          <span>{tr('Keep it available on the phone when the window is closed')}</span>
          <input
            type="checkbox"
            role="switch"
            checked={stay}
            onChange={(e) => change({ stay: e.target.checked })}
          />
        </label>
        {off}
      </Group>
    </div>
  )
}
