import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType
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
type GateProps = { shell: ComponentType<ShellProps> }
function Mark() {
  return (
    <div className="aibo-brand">
      <svg width="34" height="34" viewBox="0 0 32 32" aria-hidden="true" fill="none">
        <path
          d="M3 25 14 5a2 2 0 0 1 4 0l11 20M10 20h12"
          stroke="#a8b5ff"
          strokeWidth="3.6"
          strokeLinecap="round"
        />
        <path d="m24 2 1.25 4L29 7.5l-3.75 1L24 13l-1.4-4.5L19 7.5 22.6 6Z" fill="#7ff6ea" />
      </svg>
      Aibo
    </div>
  )
}
function LoginForm({ enter }: { enter: (me: Login) => void }) {
  const [signup, change] = useState(false)
  const [error, message] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="aibo-access"
      onSubmit={async (e) => {
        e.preventDefault()
        const values = Object.fromEntries(new FormData(e.currentTarget))
        message('')
        setBusy(true)
        try {
          enter(await request<Login>('/api/auth/' + (signup ? 'register' : 'login'), post(values)))
        } catch (e) {
          const status = e instanceof RequestError ? e.status : 0
          message(
            status === 401
              ? '이메일과 비밀번호를 확인하세요.'
              : status === 409
                ? '이미 등록된 이메일입니다.'
                : status === 429
                  ? '잠시 후 다시 시도하세요.'
                  : status === 400
                    ? '입력한 정보를 확인하세요.'
                    : '서버와 연결할 수 없습니다. 주소와 연결을 확인하세요.'
          )
        } finally {
          setBusy(false)
        }
      }}
    >
      <Mark />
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
      {error && <div role="alert">{error}</div>}
      <button type="submit" disabled={busy}>
        {signup ? '계정 만들기' : '로그인'}
        {busy ? <LoaderCircle size={17} /> : <ArrowRight size={17} />}
      </button>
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
      <a
        href="./source.html"
        rel="noopener noreferrer"
        target="_blank"
        style={{ color: 'inherit', fontSize: 13, textAlign: 'center' }}
      >
        소스 코드와 라이선스
      </a>
    </form>
  )
}
function Authenticated({ me, leave, shell: Shell }: { me: Login; leave: () => void } & GateProps) {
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
  if (error || !workspace)
    return (
      <div className="aibo-gate">
        <div className="aibo-access">
          <Mark />
          {error ? '워크스페이스를 불러오지 못했습니다.' : '워크스페이스를 확인하고 있습니다.'}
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
    />
  )
}
function Connected(
  props: Pick<
    ShellProps,
    'workspace' | 'workspaces' | 'user' | 'deviceId' | 'selectWorkspace' | 'logout'
  > & { Shell: ComponentType<ShellProps>; reload: () => Promise<void>; leave: () => void }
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
  if (!projects)
    return (
      <div className="aibo-gate">
        <div className="aibo-access">
          <Mark />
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
export function WorkspaceGate({ shell }: GateProps) {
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
  if (me) return <Authenticated me={me} leave={leave} shell={shell} />
  return (
    <main className="aibo-gate">
      {me === null ? (
        <LoginForm enter={setMe} />
      ) : (
        <div className="aibo-access">
          <Mark />
          {retry ? <button onClick={init}>서버에 다시 연결</button> : '연결 중'}
        </div>
      )}
    </main>
  )
}
