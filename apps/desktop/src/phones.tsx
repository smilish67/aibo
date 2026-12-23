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
            () => notify(phone.name + ' 연결을 끊었어요'),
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
          <span>
            {k.name}에 <b>{k.number}</b> 보이나요?
          </span>
          <button className="ph-yes" onClick={() => store!.answer(k.id, true)}>
            네, 연결하기
          </button>
          <button onClick={() => store!.answer(k.id, false)}>아니요</button>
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
      aria-label="연결 QR 코드"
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
          <b>휴대폰에 Tailscale 켜기</b>
          {!state.near && <small>App Store에서 받아 이 PC와 같은 계정으로 로그인하세요.</small>}
        </li>
        <li>
          <b>카메라로 QR 비추기</b>
        </li>
        <li>
          <b>홈 화면에 추가하기</b>
          <small>방법은 휴대폰 화면에 나와요.</small>
        </li>
      </ol>
      <button
        className="ph-address"
        title="주소 복사"
        onClick={() =>
          void navigator.clipboard.writeText('https://' + state.address + '/').then(
            () => notify('주소를 복사했어요'),
            () => notify('주소를 복사하지 못했어요')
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
      text: '휴대폰과 이 PC를 잇는 Tailscale 앱이 필요해요.',
      label: 'Tailscale 받기',
      page: 'tailscale'
    },
    off: { text: '이 PC의 Tailscale이 꺼져 있거나 로그인되어 있지 않아요.' },
    https: {
      text: 'Tailscale 설정에서 HTTPS 인증서를 켜야 해요.',
      label: '설정 열기',
      page: 'tailscale-dns'
    },
    failed: { text: 'Tailscale에서 주소를 받지 못했어요.' }
  }

function since(iso: string) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (minutes < 2) return '방금 봄'
  if (minutes < 60) return minutes + '분 전에 봄'
  if (minutes < 60 * 24) return Math.round(minutes / 60) + '시간 전에 봄'
  return Math.round(minutes / 1440) + '일 전에 봄'
}

export function PhoneSettings() {
  const store = useContext(Store)
  const look = store?.look
  useEffect(() => look?.(), [look])
  const [more, add] = useState(false)
  const count = store?.state?.phones.length ?? 0
  // The new phone is in the list now, and that is what one wants to see.
  useEffect(() => add(false), [count])
  if (!store) return <p>이 PC의 최초 계정에서 설정할 수 있어요.</p>
  const { state, error, refresh, change, remove } = store
  if (!state) return <Status error={error} reload={refresh} />
  const { on, trouble, address, phones, stay } = state
  if (!on)
    return (
      <div className="ph-empty">
        <Smartphone />
        <h3>휴대폰에서도 아이보와</h3>
        <p>밖에서도 이야기하고, 확인하고, 이 PC의 작업을 이어 가요.</p>
        <button className="d-primary" onClick={() => change({ on: true })}>
          켜기
        </button>
      </div>
    )
  const off = (
    <button className="ph-off" onClick={() => change({ on: false })}>
      휴대폰 연결 끄기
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
            다시 확인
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
        <p role="status">휴대폰에서 열 주소를 준비하고 있어요…</p>
      </div>
    )
  return (
    <div className="ph">
      {(more || !phones.length) && <Connect state={state} />}
      {!!phones.length && (
        <Group title="연결된 휴대폰">
          <ul aria-label="연결된 휴대폰">
            {phones.map((p) => (
              <li key={p.id} data-here={p.here || undefined}>
                <Smartphone />
                <span>
                  <b>{p.name}</b>
                  <small>
                    {p.here ? '지금 보는 중' : since(p.seenAt)}
                    {p.notified && (
                      <Bell size={11} role="img" aria-label="알림 켜짐">
                        <title>알림 켜짐</title>
                      </Bell>
                    )}
                  </small>
                </span>
                <button aria-label={p.name + ' 연결 끊기'} onClick={() => remove(p)}>
                  연결 끊기
                </button>
              </li>
            ))}
          </ul>
          {!more && (
            <button onClick={() => add(true)}>
              <Plus />
              휴대폰 더 연결하기
            </button>
          )}
        </Group>
      )}
      <Group note="전원에 꽂혀 있는 동안 이 PC가 잠들지 않아요.">
        <label className="ph-stay">
          <span>창을 닫아도 휴대폰에서 계속 쓰기</span>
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
