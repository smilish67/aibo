import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode
} from 'react'
import type { Project, User, Workspace } from '@aibo/protocol'
import { ArrowRight, LoaderCircle } from 'lucide-react'
import {
  WorkspaceClient,
  type NetState,
  RequestError,
  post,
  request,
  workspacePath
} from './transport.ts'
import { useActiveCharacter } from './studio.tsx'
import type { Character } from './portrait.tsx'
import { Mark } from './mark.tsx'
import './session.css'

export interface ShellProps {
  client: WorkspaceClient
  user: User
  deviceId: string
  workspace: Workspace
  workspaces: Workspace[]
  projects: Project[]
  projectId: string | null
  character: Character | null
  network: NetState
  queued: number
  selectWorkspace: (id: string) => void
  selectProject: (id: string) => void
  refresh: () => Promise<void>
  createProject: (input: {
    name: string
    keyPrefix?: string
    description?: string
    area?: { host?: string; directory?: { path: string; signature: string } }
  }) => Promise<Project>
  logout: () => Promise<void>
}
type Login = { user: User; deviceId: string }
type GateProps = {
  shell: ComponentType<ShellProps>
  /** Shown instead of words while something is still being read. */
  waiting?: ReactNode
  /** Shown to someone who is not signed in, instead of the form for an email and a password. */
  outside?: ReactNode
}
function Brand() {
  return (
    <div className="aibo-brand">
      <Mark />
      아이보
    </div>
  )
}
type PcWelcome = (action: 'status' | 'create' | 'continue') => Promise<string>
function LoginForm({ enter }: { enter: (me: Login) => void }) {
  const pc = (window as Window & { aiboPC?: { welcome?: PcWelcome } }).aiboPC?.welcome
  const [mode, setMode] = useState(pc ? 'checking' : 'unavailable')
  const [email, setEmail] = useState(false)
  const [signup, change] = useState(false)
  const [error, message] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!pc) return
    let current = true
    void pc('status')
      .catch(() => 'error')
      .then((state) => {
        if (current) setMode(state)
      })
    return () => {
      current = false
    }
  }, [pc])
  // On the owner's own PC there is nothing to log in to. Open the room directly
  // and only show a form when that fails or a hosted server asks for one.
  const [direct, openDirectly] = useState(true)
  const enterPC = useCallback(async () => {
    if (!pc) return
    setBusy(true)
    message('')
    try {
      const state = await pc(mode === 'new' ? 'create' : 'continue')
      if (state !== 'ready') throw Error()
      enter(await request<Login>('/api/auth/me'))
    } catch {
      setMode(await pc('status').catch(() => 'error'))
      message('이 PC의 작업실을 열지 못했어요. 다시 시도해 주세요.')
      openDirectly(false)
    } finally {
      setBusy(false)
    }
  }, [pc, mode, enter])
  const entering = direct && (mode === 'new' || mode === 'returning')
  const attempted = useRef(false)
  useEffect(() => {
    if (!entering || attempted.current) return
    attempted.current = true
    void enterPC()
  }, [entering, enterPC])
  const available = mode === 'new' || mode === 'returning'
  const local = available && !email
  if (mode === 'checking' || entering) return <div role="status" aria-label="여는 중" />
  return (
    <form
      className="aibo-access"
      onSubmit={async (e) => {
        e.preventDefault()
        if (busy) return
        message('')
        setBusy(true)
        if (local && pc) return enterPC()
        const values = Object.fromEntries(new FormData(e.currentTarget))
        try {
          enter(await request<Login>('/api/auth/' + (signup ? 'register' : 'login'), post(values)))
        } catch (e) {
          const status = e instanceof RequestError ? e.status : 0
          message(
            status === 401
              ? '이메일과 비밀번호를 확인하세요.'
              : status === 409
                ? '이미 등록된 이메일이에요.'
                : status === 429
                  ? '잠시 후 다시 시도하세요.'
                  : status === 400
                    ? '입력한 정보를 확인하세요.'
                    : '서버와 연결할 수 없어요. 주소와 연결을 확인하세요.'
          )
        } finally {
          setBusy(false)
        }
      }}
    >
      <Brand />
      {local ? (
        <div style={{ color: 'var(--soft)', wordBreak: 'keep-all' }}>자료는 이 PC에만 저장돼요.</div>
      ) : (
        <>
          <h1>{signup ? '내 계정 만들기' : '로그인'}</h1>
          {signup && (
            <label>
              이름
              <input name="name" autoComplete="name" required maxLength={200} />
            </label>
          )}
          <label>
            이메일
            <input name="email" type="email" autoComplete="email" required maxLength={254} />
          </label>
          <label>
            비밀번호
            <input
              name="password"
              type="password"
              autoComplete={signup ? 'new-password' : 'current-password'}
              placeholder={signup ? '8자 이상' : ''}
              minLength={8}
              required
              maxLength={1024}
            />
          </label>
        </>
      )}
      {error && <div role="alert">{error}</div>}
      {!error && mode === 'error' && (
        <div role="alert">
          이 PC의 로그인 정보를 읽지 못했어요. 처음 사용한 운영체제 계정으로 앱을 다시 열어 주세요.
        </div>
      )}
      <button type="submit" disabled={busy} data-pc-welcome={local ? 'open' : undefined}>
        {local ? '작업실 열기' : signup ? '계정 만들기' : '로그인'}
        {busy ? <LoaderCircle size={17} /> : <ArrowRight size={17} />}
      </button>
      {available && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setEmail(!email)
            change(false)
            message('')
          }}
        >
          {local ? '이메일로 로그인' : '이 PC의 작업실로 돌아가기'}
        </button>
      )}
      {!local && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            change(!signup)
            message('')
          }}
        >
          {signup ? '기존 계정으로 로그인' : '처음이신가요? 계정 만들기'}
        </button>
      )}
      <a
        href="/source.html"
        rel="noopener noreferrer"
        target="_blank"
        style={{ color: 'inherit', fontSize: 13, textAlign: 'center' }}
      >
        소스 코드와 라이선스
      </a>
    </form>
  )
}
function Authenticated({
  me,
  leave,
  shell: Shell,
  waiting
}: { me: Login; leave: () => void } & GateProps) {
  const [workspaces, setSpaces] = useState<Workspace[]>([])
  const [workspaceId, switchTo] = useState<string | null>(null)
  const [error, show] = useState(false)
  const workspace = workspaces.find((w) => w.id === workspaceId)
  const reload = useCallback(async () => {
    try {
      const values = await request<Workspace[]>('/api/workspaces')
      setSpaces(values)
      const preferred = localStorage.getItem('aibo:space:' + me.user.id)
      // A shared link may point into a different workspace. Only select a
      // workspace returned for the current principal. Never join via a link.
      const linked = new URLSearchParams(location.search).get('workspace')
      switchTo(
        (id) =>
          [id, linked, preferred].find((k) => values.some((w) => w.id === k)) ?? values[0]?.id ?? null
      )
      show(false)
    } catch (e) {
      if (e instanceof RequestError && e.status === 401) leave()
      else show(true)
    }
  }, [me.user.id, leave])
  useEffect(() => {
    void reload()
  }, [reload])
  const logout = useCallback(async () => {
    await request('/api/auth/logout', post())
    leave()
  }, [leave])
  const selectWorkspace = useCallback(
    (id: string) => {
      localStorage.setItem('aibo:space:' + me.user.id, id)
      switchTo(id)
    },
    [me.user.id]
  )
  if (waiting && !error && !workspace) return waiting
  if (error || !workspace)
    return (
      <div className="aibo-gate">
        <div className="aibo-access">
          <Brand />
          {error ? '워크스페이스를 불러오지 못했어요.' : '워크스페이스를 확인하고 있어요.'}
          <button onClick={reload}>다시 연결</button>
          <button onClick={logout}>로그아웃</button>
        </div>
      </div>
    )
  return (
    <Connected
      key={workspace.id}
      {...me}
      Shell={Shell}
      workspace={workspace}
      workspaces={workspaces}
      selectWorkspace={selectWorkspace}
      logout={logout}
      reload={reload}
      leave={leave}
      waiting={waiting}
    />
  )
}
function Connected(
  props: Pick<
    ShellProps,
    'workspace' | 'workspaces' | 'user' | 'deviceId' | 'selectWorkspace' | 'logout'
  > & {
    Shell: ComponentType<ShellProps>
    reload: () => Promise<void>
    leave: () => void
    waiting?: ReactNode
  }
) {
  const { workspace, workspaces, selectWorkspace, logout, user, deviceId, Shell, reload, leave } = props
  const client = useMemo(() => new WorkspaceClient(workspace.id, user.id), [workspace.id, user.id])
  const key = 'aibo:project:' + user.id + ':' + workspace.id
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [id, choose] = useState<string | null>(() => localStorage.getItem(key))
  const [error, show] = useState(false)
  const revision = useRef(0)
  const character = useActiveCharacter(client, workspace.id)
  const network = useSyncExternalStore(client.watch, () => client.state)
  const queued = useSyncExternalStore(client.watch, () => client.queued)
  useEffect(() => {
    if (network === 'expired') leave()
  }, [network, leave])
  const refresh = useCallback(async () => {
    const n = ++revision.current
    try {
      const rows = await client.request<Project[]>(workspacePath(workspace.id) + '/projects')
      if (n !== revision.current) return
      const current = rows.filter((p) => !p.archivedAt)
      setProjects(current)
      choose((id) => current.find((p) => p.id === id)?.id ?? current[0]?.id ?? null)
      show(false)
    } catch (e) {
      if (e instanceof RequestError && e.status === 403) await reload()
      else show(true)
    }
  }, [client, workspace.id, reload])
  useEffect(() => {
    void refresh()
    const off = client.subscribe((e) => {
      if (e.type === 'ws:ready' || e.type === 'project:changed') void refresh()
    })
    client.start()
    return () => {
      off()
      client.stop()
      revision.current++
    }
  }, [client, refresh])
  const selectProject = useCallback(
    (id: string) => {
      localStorage.setItem(key, id)
      choose(id)
    },
    [key]
  )
  const createProject = useCallback(
    async (input: Parameters<ShellProps['createProject']>[0]) => {
      const p = await client.request<Project>(workspacePath(workspace.id) + '/projects', post(input))
      await refresh()
      selectProject(p.id)
      return p
    },
    [client, workspace.id, refresh, selectProject]
  )
  if (!projects && !error && props.waiting) return props.waiting
  if (!projects)
    return (
      <div className="aibo-gate">
        <div className="aibo-access">
          <Brand />
          {error ? (
            <button onClick={() => void refresh()}>연결 다시 시도</button>
          ) : (
            '프로젝트 불러오는 중'
          )}
        </div>
      </div>
    )
  return (
    <Shell
      {...{
        client,
        user,
        deviceId,
        workspace,
        workspaces,
        projects,
        character,
        network,
        queued,
        selectWorkspace,
        selectProject,
        refresh,
        createProject,
        logout
      }}
      projectId={id}
    />
  )
}
export function WorkspaceGate({ shell, waiting, outside }: GateProps) {
  const [me, setMe] = useState<Login | null>()
  const [retry, show] = useState(false)
  const leave = useCallback(() => setMe(null), [])
  const init = useCallback(async () => {
    try {
      setMe(await request<Login>('/api/auth/me'))
    } catch (e) {
      if (e instanceof RequestError && e.status === 401) setMe(null)
      else show(true)
    }
  }, [])
  useEffect(() => {
    void init()
  }, [init])
  if (me) return <Authenticated me={me} leave={leave} shell={shell} waiting={waiting} />
  if (me === null && outside) return outside
  if (me === undefined && waiting && !retry) return waiting
  return (
    <main className="aibo-gate">
      {me === null ? (
        <LoginForm enter={setMe} />
      ) : (
        <div className="aibo-access">
          <Brand />
          {retry ? <button onClick={init}>서버에 다시 연결</button> : '연결 중'}
        </div>
      )}
    </main>
  )
}
