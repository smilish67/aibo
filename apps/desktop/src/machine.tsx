import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AudioLines,
  Bot,
  ChevronRight,
  Drama,
  FolderOpen,
  RefreshCw,
  Settings2,
  Smartphone,
  SquareTerminal,
  X
} from 'lucide-react'
import { Mark, post, RequestError } from '@aibo/client'
import {
  AgentChoice,
  type DesktopSettings,
  type DesktopStatus,
  type ExecutionMachine,
  type FolderSelection
} from '@aibo/protocol'
import { PhoneSettings } from './phones'
import { VoiceLibrary } from './voice-library'
import { ReadSettings } from './read-access'
import { HandSites } from './hand-sites'
import { Dialog, Entry, failure, Group, localReview, updated, useHost } from './shared'

declare global {
  interface Window {
    aiboPC?: {
      pickDirectory: (purpose?: 'voice' | 'model') => Promise<FolderSelection | null>
      revealArea: (workspace: string, project: string, area: string) => Promise<boolean>
      revealLibrary: (type: 'characters' | 'voices' | 'memory', workspaceId?: string) => Promise<boolean>
      /** One of the few pages of the web the app itself points to, in the person's own browser. */
      openPage?: (name: 'tailscale' | 'tailscale-dns') => Promise<boolean>
    }
  }
}
const names = {
  shell: '일반 터미널',
  agy: 'AGY',
  codex: 'Codex',
  opencode: 'OpenCode',
  copilot: 'Copilot',
  claude: 'Claude Code',
  gemini: 'Gemini CLI',
  off: '연결 안 함'
}
export const agentLabel = (id: keyof typeof names) => names[id]
export const modelLabel = (model?: string) =>
  model === 'gemini-4-neon-high' ? 'Gemini Neon (High)' : model
export function brainLabel(status?: DesktopStatus, showHost = false) {
  const brain = status?.settings.brain
  if (!brain || brain.agent === 'off') return
  const machine = status?.machines.find((h) => h.id === brain.host)
  if (!machine?.agents.includes(brain.agent)) return agentLabel(brain.agent) + ' · 설치 확인 필요'
  return [
    agentLabel(brain.agent),
    modelLabel(brain.model) || (showHost ? '기본 모델' : undefined),
    showHost ? machine.name : undefined
  ]
    .filter(Boolean)
    .join(' · ')
}
type Tab = 'brain' | 'agents' | 'appearance' | 'voice' | 'phone'
type Controller = {
  dialog?: ReactNode
  status?: DesktopStatus
  pending: boolean
  error?: string
  open: (tab?: Tab) => void
  refresh: () => void
  save: (s: DesktopSettings) => Promise<void>
}
const PC = createContext<Controller>({
  pending: false,
  open: () => {},
  refresh: () => {},
  save: async () => {}
})
export const usePC = () => useContext(PC)

export function Machine({ children }: { children: ReactNode }) {
  const { client, root, character, workspace, notify } = useHost()
  const [status, set] = useState<DesktopStatus>()
  const [pending, loading] = useState(localReview)
  const [error, failed] = useState<string>()
  const [tab, show] = useState<Tab>()
  const index = useRef(0)
  const path = root + '/desktop'
  function load(refresh = false) {
    if (!localReview || workspace.role !== 'owner') {
      loading(false)
      set(undefined)
      return
    }
    const key = ++index.current
    loading(true)
    failed(undefined)
    client
      .request<DesktopStatus>(path + (refresh ? '?refresh=1' : ''))
      .then(
        (value) => {
          if (index.current === key) set(value)
        },
        (e) => {
          if (index.current === key) failed(failure(e))
        }
      )
      .finally(() => {
        if (index.current === key) loading(false)
      })
  }
  useEffect(() => {
    set(undefined)
    load()
    return () => {
      index.current++
    }
  }, [path, character?.id, workspace.role])
  const control: Controller = {
    dialog: tab && (
      <Dialog title="아이보 설정" close={() => show(undefined)}>
        {!localReview ? (
          <ReadSettings />
        ) : !status && tab === 'phone' ? (
          <PhoneSettings />
        ) : status ? (
          <Settings
            key={status.character}
            page={tab}
            select={show}
            state={status}
            close={() => show(undefined)}
          />
        ) : (
          <div className="d-stack">
            <p role="status">
              {pending
                ? '이 PC에서 에이전트를 찾고 있어요.'
                : error || '이 PC의 최초 계정에서 설정할 수 있어요.'}
            </p>
            {!pending && <button onClick={() => load(true)}>다시 찾기</button>}
            {!pending && workspace.role !== 'guest' && <ReadSettings />}
          </div>
        )}
      </Dialog>
    ),
    status,
    pending,
    error,
    refresh: () => load(true),
    open: (value = 'brain') => show(value),
    save: async (settings) => {
      if (pending || !status) throw new RequestError(409, 'busy')
      const key = ++index.current
      loading(true)
      try {
        const result = await client.request<DesktopStatus>(
          path,
          updated('PUT', { settings, character: status.character })
        )
        if (key !== index.current) return
        set(result)
        failed(undefined)
        notify('이 PC에 설정을 저장했어요.')
      } catch (e) {
        if (key === index.current && e instanceof RequestError && e.code === 'character_changed') {
          notify(failure(e))
          set(undefined)
          load()
        }
        throw e
      } finally {
        if (key === index.current) loading(false)
      }
    }
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        !e.isComposing &&
        (e.ctrlKey || e.metaKey) &&
        e.key === ',' &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault()
        show('brain')
      }
    }
    if (localReview) window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  return <PC.Provider value={control}>{children}</PC.Provider>
}
export function HostSelect({ value, change }: { value: string; change: (id: string) => void }) {
  const list = usePC().status?.machines ?? []
  return (
    <label>
      실행 위치
      <select value={value} onChange={(e) => change(e.target.value)}>
        {list.map((h) => (
          <option key={h.id} value={h.id}>
            {h.name}
          </option>
        ))}
        {!list.some((h) => h.id === value) && (
          <option disabled value={value}>
            {value} · 연결할 수 없음
          </option>
        )}
      </select>
    </label>
  )
}
type ChoiceProps = {
  host: string
  selected: AgentChoice
  change: (v: AgentChoice) => void
  brain?: boolean
  agentOnly?: boolean
  label?: string
  choices?: Map<string, AgentChoice>
  catalogs?: WeakMap<ExecutionMachine, Model[]>
}
type Model = { id: string; name: string }

function BrainCheck({ host, agent, model }: { host: string; agent: 'agy' | 'codex'; model: string }) {
  const { client, root } = useHost()
  const messages = {
    ready:
      agent === 'agy'
        ? 'AGY 연결과 모델 선택을 확인했어요. 답변은 요청하지 않았어요.'
        : 'Codex CLI 로그인을 확인했어요. 모델은 확인하지 않았어요.',
    login_required: `선택한 실행 위치에서 ${names[agent]} CLI에 로그인한 뒤 다시 확인하세요.`,
    unavailable: `${names[agent]}에 연결할 수 없어요. 실행 위치와 네트워크를 확인하세요.`,
    failed: '확인 결과를 받지 못했어요. 네트워크 연결을 확인하고 다시 시도하세요.',
    unsupported_model: '이 모델을 선택할 수 없어요. 모델 ID를 확인하거나 목록을 다시 불러오세요.',
    timeout: '확인 시간이 초과됐어요. 잠시 후 다시 확인하세요.',
    missing_tool: `선택한 실행 위치에 ${names[agent]} CLI를 설치한 뒤 ‘에이전트와 터미널’에서 다시 찾으세요.`,
    busy: '다른 요청을 처리하고 있어요. 잠시 후 다시 확인하세요.'
  }
  type Result = keyof typeof messages
  const [result, setResult] = useState<Result | 'pending'>()
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  async function check() {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setResult('pending')
    const timeout = AbortSignal.timeout(30000)
    try {
      const { status } = await client.request<{ status: Result }>(root + '/desktop/brain/check', {
        ...post({ host, agent, model: agent === 'agy' ? model : undefined }),
        signal: AbortSignal.any([controller.signal, timeout])
      })
      if (!controller.signal.aborted)
        setResult(typeof status === 'string' && Object.hasOwn(messages, status) ? status : 'failed')
    } catch {
      if (!controller.signal.aborted) setResult(timeout.aborted ? 'timeout' : 'failed')
    } finally {
      active.current = null
    }
  }
  return (
    <div className="pc-brain-check">
      <button type="button" aria-disabled={result === 'pending'} onClick={check}>
        {result === 'pending' ? '확인 중…' : result ? '다시 확인' : '연결 확인'}
      </button>
      <small role="status">
        {result && result !== 'pending'
          ? messages[result]
          : agent === 'agy'
            ? '질문은 보내지 않고 연결과 모델만 확인해요.'
            : '로그인만 확인해요. 모델은 확인하지 않아요.'}
      </small>
    </div>
  )
}

export function AgentPicker({
  host,
  selected,
  change,
  brain,
  label,
  agentOnly,
  choices,
  catalogs
}: ChoiceProps) {
  const { client, root } = useHost()
  const { status } = usePC()
  const machine = status?.machines.find((m) => m.id === host)
  const agents = machine?.agents.filter((id) => !brain || id === 'agy' || id === 'codex') ?? []
  const localChoices = useRef(new Map<string, AgentChoice>())
  const remembered = choices ?? localChoices.current
  const localCatalogs = useRef(new WeakMap<ExecutionMachine, Model[]>())
  const known = catalogs ?? localCatalogs.current
  const [items, update] = useState<Model[] | null>()
  const [retry, load] = useState(0)
  const agy = selected.agent === 'agy' && agents.includes('agy')
  // An omitted brain model means Neon in Core, whereas a terminal inherits AGY's own default.
  const model = selected.model ?? (brain && agy ? 'gemini-4-neon-high' : '')
  const stale =
    agy && !!model && machine && known.get(machine)?.some((item) => item.id === model) === false
  const manual = brain && agy && items !== undefined && !items?.length && machine && !known.has(machine)
  const invalid = brain && agy && !AgentChoice.shape.model.safeParse(model).success
  useEffect(() => {
    update(undefined)
    if (!agy || !machine) return
    const controller = new AbortController()
    const path = root + '/desktop/models?host=' + encodeURIComponent(host)
    client.request<Model[]>(path, { signal: controller.signal }).then(
      (list) => {
        if (controller.signal.aborted) return
        if (list.length) known.set(machine, list)
        update(list)
      },
      () => {
        if (!controller.signal.aborted) update(null)
      }
    )
    return () => controller.abort()
  }, [client, root, host, agy, retry, machine, known])
  return (
    <div className="pc-pair">
      <label>
        {label ?? '에이전트'}
        <select
          value={selected.agent}
          onChange={(e) => {
            const agent = e.target.value as AgentChoice['agent']
            remembered.set(host + '/' + selected.agent, selected)
            change(
              remembered.get(host + '/' + agent) ?? {
                agent,
                model: agent === 'agy' ? 'gemini-4-neon-high' : undefined
              }
            )
          }}
        >
          {agentOnly ? (
            selected.agent === 'shell' && (
              <option value="shell" disabled>
                에이전트 선택
              </option>
            )
          ) : (
            <option value="shell">{brain ? '연결 안 함' : '일반 터미널'}</option>
          )}
          {agents.map((id) => (
            <option value={id} key={id}>
              {names[id]}
            </option>
          ))}
          {selected.agent !== 'shell' && !agents.includes(selected.agent) && (
            <option value={selected.agent} disabled>
              {names[selected.agent]} · 미설치
            </option>
          )}
        </select>
      </label>
      {selected.agent !== 'shell' && agents.includes(selected.agent) && (
        <label>
          모델
          {agy && !manual ? (
            <select
              value={model}
              ref={(el) => el?.setCustomValidity(stale ? '목록에서 사용할 모델을 선택하세요.' : '')}
              onChange={(e) => change({ ...selected, model: e.target.value || undefined })}
            >
              {!brain && <option value="">AGY 기본값</option>}
              {model && !items?.some((i) => i.id === model) && (
                <option value={model} disabled={!!stale}>
                  {modelLabel(model)}
                  {stale ? ' · 목록에 없음' : ''}
                </option>
              )}
              {items?.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          ) : (
            <input
              pattern="[A-Za-z0-9][a-zA-Z0-9._:\/\-]{0,119}"
              title="영문 또는 숫자로 시작하는 모델 ID를 입력하세요."
              maxLength={120}
              placeholder={manual ? 'Gemini Neon (High)' : '에이전트 기본값'}
              value={selected.model ?? ''}
              onChange={(e) => change({ ...selected, model: e.target.value || undefined })}
            />
          )}
        </label>
      )}
      {agy && (
        <button
          type="button"
          className="pc-reload"
          disabled={items === undefined}
          aria-label="모델 목록 다시 불러오기"
          title="모델 목록 다시 불러오기"
          onClick={() => load((i) => i + 1)}
        >
          <RefreshCw size={15} />
        </button>
      )}
      {agy &&
        (items === undefined ? (
          <small role="status">모델을 확인하고 있어요.</small>
        ) : invalid ? (
          <small role="status">
            영문 또는 숫자로 시작하는 모델 ID를 입력하세요. 기호는 . _ : / - 만 사용할 수 있어요.
          </small>
        ) : manual ? (
          <small role="status">
            {items === null ? '모델을 불러오지 못했어요.' : '모델 목록이 비어 있어요.'} 모델 ID를 직접
            입력하거나 목록을 다시 불러오세요.
          </small>
        ) : items === null ? (
          <small role="status">모델을 불러오지 못했어요. 해당 환경에서 AGY 로그인을 확인하세요.</small>
        ) : !items.length ? (
          <small role="status">모델 목록이 비어 있어요. AGY 로그인을 확인한 뒤 다시 불러오세요.</small>
        ) : stale ? (
          <small role="status">
            선택한 모델이 목록에 없어요. 다른 모델을 선택하거나 목록을 다시 불러오세요.
          </small>
        ) : null)}
      {brain &&
        (selected.agent === 'agy' || selected.agent === 'codex') &&
        agents.includes(selected.agent) &&
        !stale &&
        !invalid && (
          <BrainCheck
            key={JSON.stringify([root, host, selected.agent, selected.model, retry])}
            host={host}
            agent={selected.agent}
            model={model}
          />
        )}
    </div>
  )
}
const tabs = {
  brain: '아이보',
  agents: '에이전트와 터미널',
  appearance: '캐릭터 표시',
  voice: '음성',
  phone: '휴대폰'
}
const signs = {
  brain: Mark,
  agents: SquareTerminal,
  appearance: Drama,
  voice: AudioLines,
  phone: Smartphone
}
function Settings({
  state,
  page,
  select,
  close
}: {
  state: DesktopStatus
  page: Tab
  select: (t: Tab) => void
  close: () => void
}) {
  const pc = usePC()
  const { character, go, client, root } = useHost()
  // Untouched defaults follow discovery. Explicit choices belong to this dialog and host.
  const [edits, set] = useState<Partial<DesktopSettings>>({})
  const draft = { ...state.settings, ...edits }
  const brains = useRef(new Map<string, DesktopSettings['brain']>())
  const sessions = useRef(new Map<string, AgentChoice>())
  const brainModels = useRef(new Map<string, AgentChoice>())
  const sessionModels = useRef(new Map<string, AgentChoice>())
  // A successful rescan replaces the machine objects, retiring their model lists.
  const catalogs = useRef(new WeakMap<ExecutionMachine, Model[]>())
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [voice, showVoice] = useState<string>()
  const patch = (data: Partial<DesktopSettings>) => set((s) => ({ ...s, ...data }))
  const brain = draft.brain
  const current = state.machines.find((m) => m.id === draft.preferredHost)
  const brainAgent = brain.agent === 'off' ? 'shell' : brain.agent
  const profile = character?.manifest.displayName ?? '아이보'
  function checkChoice(tab: Tab, host: string, agent: AgentChoice['agent'], model?: string) {
    const machine = state.machines.find((m) => m.id === host)
    if (!machine || (agent !== 'shell' && !machine.agents.includes(agent))) {
      select(tab)
      throw new RequestError(422, machine ? 'missing_tool' : 'host_unavailable')
    }
    if (tab === 'brain' && !AgentChoice.shape.model.safeParse(model).success) {
      select(tab)
      return false
    }
    if (
      agent === 'agy' &&
      model &&
      catalogs.current.get(machine)?.some((item) => item.id === model) === false
    ) {
      select(tab)
      return false
    }
    return true
  }
  return (
    <div className="pc-settings" inert={pc.pending}>
      <div className="pc-cats">
        {(Object.keys(tabs) as Tab[]).map((t) => {
          const Sign = signs[t]
          return (
            <button key={t} aria-pressed={page === t} onClick={() => select(t)}>
              <Sign />
              {tabs[t]}
            </button>
          )
        })}
        <a className="pc-source" href="./source.html" target="_blank" rel="noopener noreferrer">
          소스 코드와 라이선스
        </a>
      </div>
      {page === 'phone' ? (
        <PhoneSettings />
      ) : (
        <Entry
          label="저장"
          submit={async () => {
            // The other settings page is unmounted, so native form validation cannot see it.
            if (!checkChoice('brain', brain.host, brainAgent, brain.model ?? 'gemini-4-neon-high'))
              return
            if (!checkChoice('agents', draft.preferredHost, draft.session.agent, draft.session.model))
              return
            await pc.save(draft)
            if (draft.voicePort !== state.settings.voicePort)
              window.dispatchEvent(new Event('aibo-voices-changed'))
            if (mounted.current) close()
          }}
        >
          {page === 'brain' && (
            <>
              <Group
                title={profile + '의 대화 모델'}
                note="대화와 고른 자료의 요약이 이 에이전트의 서비스로 전달돼요. 사용량도 그 계정에 잡혀요."
              >
                <HostSelect
                  value={brain.host}
                  change={(host) => {
                    brains.current.set(brain.host, brain)
                    patch({ brain: brains.current.get(host) ?? { agent: 'off', host } })
                  }}
                />
                <AgentPicker
                  host={brain.host}
                  brain
                  choices={brainModels.current}
                  catalogs={catalogs.current}
                  selected={{ agent: brainAgent, model: brain.model }}
                  label="대화 에이전트"
                  change={(choice) =>
                    patch({
                      brain: {
                        host: brain.host,
                        agent: choice.agent === 'agy' || choice.agent === 'codex' ? choice.agent : 'off',
                        model: choice.model
                      }
                    })
                  }
                />
              </Group>
              <ReadSettings key={JSON.stringify(state.settings.brain)} />
              <HandSites />
              <Group>
                <button type="button" onClick={() => select('agents')}>
                  작업에 쓸 에이전트 설정
                  <ChevronRight className="d-end" />
                </button>
              </Group>
            </>
          )}
          {page === 'agents' && (
            <>
              <Group title="새로 열 때 쓸 에이전트" note="이미 열린 터미널은 그대로예요.">
                <HostSelect
                  value={draft.preferredHost}
                  change={(host) => {
                    sessions.current.set(draft.preferredHost, draft.session)
                    patch({
                      preferredHost: host,
                      session:
                        sessions.current.get(host) ??
                        defaultSession(state.machines.find((m) => m.id === host))
                    })
                  }}
                />
                <AgentPicker
                  host={draft.preferredHost}
                  selected={draft.session}
                  choices={sessionModels.current}
                  catalogs={catalogs.current}
                  change={(session) => patch({ session, preferredHost: draft.preferredHost })}
                  label="작업 에이전트"
                />
              </Group>
              <Group
                title="이 PC에서 찾은 에이전트"
                note={
                  !current?.agents.length &&
                  '원하는 환경에 에이전트 CLI를 설치한 뒤 ‘다시 찾기’를 누르세요.'
                }
              >
                {state.machines.map((m) => (
                  <div className="pc-found" key={m.id}>
                    <b>{m.name}</b>
                    <span>
                      {m.agents.map(agentLabel).join(' · ') || '설치된 에이전트 없음'}
                      {m.git ? ' · Git' : ''}
                    </span>
                  </div>
                ))}
                <button type="button" disabled={pc.pending} onClick={pc.refresh}>
                  <RefreshCw />
                  {pc.pending ? '확인 중…' : '다시 찾기'}
                </button>
              </Group>
              {pc.error && <small role="alert">{pc.error}</small>}
            </>
          )}
          {page === 'appearance' && (
            <>
              <Group note={!state.runtime && '이 PC에 Live2D 런타임이 필요해요.'}>
                <label>
                  보이는 모습
                  <select
                    aria-label="캐릭터 표시 방식"
                    value={draft.portraitVisible ? draft.portraitCrop : 'hidden'}
                    onChange={(e) =>
                      patch({
                        portraitVisible: e.target.value !== 'hidden',
                        portraitCrop: e.target.value === 'full' ? 'full' : 'bust'
                      })
                    }
                  >
                    <option value="bust">상반신</option>
                    <option value="full">전체 모습</option>
                    <option value="hidden">숨기기</option>
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    close()
                    go('studio')
                  }}
                >
                  캐릭터 제작소 열기
                  <ChevronRight className="d-end" />
                </button>
              </Group>
            </>
          )}
          {page === 'voice' && (
            <>
              <VoiceLibrary />
              <Group>
                <details className="pc-advanced">
                  <summary>음성 인식 및 별도 음성 서버 연결</summary>
                  <div>
                    <p>
                      마이크로 받아쓰거나 다른 음성 모델을 쓸 때 이 PC에서 실행 중인 아이보 음성 워커를
                      연결하세요.
                    </p>
                    <label>
                      로컬 음성 포트
                      <input
                        type="number"
                        min={1024}
                        max={65535}
                        placeholder="연결 안 함"
                        value={draft.voicePort ?? ''}
                        onChange={(e) => {
                          showVoice(undefined)
                          patch({ voicePort: e.target.value ? Number(e.target.value) : null })
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      disabled={state.settings.voicePort !== draft.voicePort || !draft.voicePort}
                      onClick={async () => {
                        const health = await client
                          .request<{
                            workerReady: boolean
                            workerSttReady?: boolean
                            workerTtsReady?: boolean
                            voices: string[]
                          }>(root + '/voice/health')
                          .catch(() => null)
                        const voices = health?.voices.filter((v) => !/^(Windows|Piper) · /.test(v))
                        const dictation = health?.workerSttReady ?? health?.workerReady
                        const playback = health?.workerTtsReady ?? health?.workerReady
                        showVoice(
                          playback
                            ? [
                                dictation ? '연결됨' : '음성 합성 가능 · 받아쓰기 준비 안 됨',
                                voices?.length ? voices.join(', ') : '선택할 화자가 없어요.'
                              ].join(' · ')
                            : dictation
                              ? '받아쓰기 가능 · 음성 합성 준비 안 됨'
                              : '워커가 준비되지 않았어요. 포트와 실행 상태를 확인하세요.'
                        )
                        window.dispatchEvent(new Event('aibo-voices-changed'))
                      }}
                    >
                      저장된 연결 확인
                    </button>
                    {voice && <small role="status">{voice}</small>}
                  </div>
                </details>
              </Group>
              {draft.voicePort !== state.settings.voicePort && (
                <small>포트를 저장하면 제작소에서 화자 목록을 다시 확인해요.</small>
              )}
              <Group>
                <button
                  type="button"
                  disabled={draft.voicePort !== state.settings.voicePort}
                  onClick={() => {
                    close()
                    requestAnimationFrame(() => {
                      const focus = new Event('aibo-select-voice', { cancelable: true })
                      if (window.dispatchEvent(focus)) go('studio')
                    })
                  }}
                >
                  캐릭터 제작소에서 목소리 선택
                  <ChevronRight className="d-end" />
                </button>
              </Group>
            </>
          )}
        </Entry>
      )}
    </div>
  )
}
export function defaultSession(m?: ExecutionMachine): AgentChoice {
  return m?.agents.includes('agy') ? { agent: 'agy', model: 'gemini-4-neon-high' } : { agent: 'shell' }
}
/** Nothing can answer yet. Say so where the person is about to talk. */
export function ConnectAgent() {
  const { status, open } = usePC()
  if (!localReview || !status || status.settings.brain.agent !== 'off') return null
  return (
    <button className="st-working pc-connect" onClick={() => open()}>
      <Bot />
      대화할 에이전트 연결하기
    </button>
  )
}
export function VoiceSetup() {
  const pc = usePC()
  const { notify } = useHost()
  if (!localReview || !pc.status) return null
  const brain = pc.status.settings.brain
  return (
    <div className="pc-setup">
      <button type="button" onClick={() => pc.open('voice')}>
        음성 모델 관리
      </button>
      <button type="button" onClick={() => pc.open('brain')}>
        대화 모델 · {agentLabel(brain.agent)}
      </button>
      {!!window.aiboPC && (
        <button
          type="button"
          onClick={() =>
            void window
              .aiboPC!.revealLibrary('characters')
              .then((opened) => {
                if (!opened) notify('캐릭터 폴더를 열지 못했어요.')
              })
              .catch(() => notify('캐릭터 폴더를 열지 못했어요.'))
          }
        >
          <FolderOpen />
          캐릭터 폴더 열기
        </button>
      )}
    </div>
  )
}
export function FolderPicker({
  value,
  change
}: {
  value?: FolderSelection
  change: (v?: FolderSelection) => void
}) {
  const { notify } = useHost()
  if (!window.aiboPC) return null
  return (
    <div className="d-row">
      <button
        type="button"
        className="d-grow"
        onClick={() =>
          void window
            .aiboPC!.pickDirectory()
            .then((v) => {
              if (v) change(v)
            })
            .catch(() => notify('폴더를 선택하지 못했어요.'))
        }
      >
        <FolderOpen />
        <span className="d-truncate" title={value?.path}>
          {value?.path ?? '기존 폴더 또는 Git 저장소 연결'}
        </span>
      </button>
      {value && (
        <button type="button" title="선택 해제" onClick={() => change()}>
          <X />
        </button>
      )}
    </div>
  )
}
