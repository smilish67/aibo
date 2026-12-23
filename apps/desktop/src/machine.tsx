import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AudioLines,
  Bot,
  ChevronRight,
  Drama,
  FolderOpen,
  Languages,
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
import { tr } from '@aibo/words'
import { rich } from '@aibo/words/react'
import { LanguageSettings } from './languages'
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
  shell: tr('Plain terminal'),
  agy: 'AGY',
  codex: 'Codex',
  opencode: 'OpenCode',
  copilot: 'Copilot',
  claude: 'Claude Code',
  gemini: 'Gemini CLI',
  off: tr('Not connected')
}
export const agentLabel = (id: keyof typeof names) => names[id]
export const modelLabel = (model?: string) =>
  model === 'gemini-4-neon-high' ? 'Gemini Neon (High)' : model
export function brainLabel(status?: DesktopStatus, showHost = false) {
  const brain = status?.settings.brain
  if (!brain || brain.agent === 'off') return
  const machine = status?.machines.find((h) => h.id === brain.host)
  if (!machine?.agents.includes(brain.agent))
    return tr("{agentLabel} · check that it's installed", { agentLabel: agentLabel(brain.agent) })
  return [
    agentLabel(brain.agent),
    modelLabel(brain.model) || (showHost ? tr('Default model') : undefined),
    showHost ? machine.name : undefined
  ]
    .filter(Boolean)
    .join(' · ')
}
type Tab = 'brain' | 'agents' | 'appearance' | 'voice' | 'phone' | 'language'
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
      <Dialog title={tr('Aibo settings')} close={() => show(undefined)}>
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
                ? tr('Looking for agents on this PC.')
                : error || tr('The first account of this PC can set this.')}
            </p>
            {!pending && <button onClick={() => load(true)}>{tr('Look again')}</button>}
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
        notify(tr('Saved the settings on this PC.'))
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
      {tr('Where it runs')}
      <select value={value} onChange={(e) => change(e.target.value)}>
        {list.map((h) => (
          <option key={h.id} value={h.id}>
            {h.name}
          </option>
        ))}
        {!list.some((h) => h.id === value) && (
          <option disabled value={value}>
            {tr("{value} · can't connect", { value })}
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
  catalogs?: Catalogs
}
type Model = { id: string; name: string }
/** The agents that say which models they have. */
const lists = (agent: string) => agent === 'agy' || agent === 'codex'
/** The lists that were read, for each agent on each machine. */
type Catalogs = WeakMap<ExecutionMachine, Map<string, Model[]>>
/** Whether a list that was read does not have this model. */
const missing = (catalogs: Catalogs, machine: ExecutionMachine, agent: string, model: string) =>
  catalogs
    .get(machine)
    ?.get(agent)
    ?.some((item) => item.id === model) === false

function BrainCheck({ host, agent, model }: { host: string; agent: 'agy' | 'codex'; model: string }) {
  const { client, root } = useHost()
  const messages = {
    ready:
      agent === 'agy'
        ? tr('AGY is connected and the model is available. No answer was asked for.')
        : tr("Codex CLI is logged in. The model wasn't checked."),
    login_required: tr('Log in to the {names} CLI where it runs, then check again.', {
      names: names[agent]
    }),
    unavailable: tr("Can't connect to {names}. Check where it runs and the network.", {
      names: names[agent]
    }),
    failed: tr('Got no result. Check the network and try again.'),
    unsupported_model: tr("This model can't be used. Check its ID or load the list again."),
    timeout: tr('The check took too long. Try again in a moment.'),
    missing_tool: tr(
      'Install the {names} CLI where it runs, then look again under “Agents and terminals”.',
      { names: names[agent] }
    ),
    busy: tr('It is busy with another request. Try again in a moment.')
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
        {result === 'pending' ? tr('Checking…') : result ? tr('Check again') : tr('Check connection')}
      </button>
      <small role="status">
        {result && result !== 'pending'
          ? messages[result]
          : agent === 'agy'
            ? tr('Checks only the connection and the model, without sending a question.')
            : tr('Checks only the login, not the model.')}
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
  const localCatalogs = useRef<Catalogs>(new WeakMap())
  const known = catalogs ?? localCatalogs.current
  const [loaded, update] = useState<{ of: string; items: Model[] | null }>()
  const [retry, load] = useState(0)
  const agent = selected.agent
  const listed = lists(agent) && agents.includes(agent)
  const agy = listed && agent === 'agy'
  const of = host + '/' + agent
  // A list that came for another choice says nothing about this one.
  const items = loaded?.of === of ? loaded.items : undefined
  // An omitted brain model means Neon in Core, whereas a terminal inherits AGY's own default.
  const model = selected.model ?? (brain && agy ? 'gemini-4-neon-high' : '')
  const stale = listed && !!model && !!machine && missing(known, machine, agent, model)
  const manual =
    brain &&
    listed &&
    items !== undefined &&
    !items?.length &&
    machine &&
    !known.get(machine)?.has(agent)
  const invalid = brain && listed && !!model && !AgentChoice.shape.model.safeParse(model).success
  useEffect(() => {
    update(undefined)
    if (!listed || !machine) return
    const controller = new AbortController()
    const path = root + '/desktop/models?host=' + encodeURIComponent(host) + '&agent=' + agent
    client.request<Model[]>(path, { signal: controller.signal }).then(
      (list) => {
        if (controller.signal.aborted) return
        if (list.length) known.set(machine, new Map(known.get(machine)).set(agent, list))
        update({ of, items: list })
      },
      () => {
        if (!controller.signal.aborted) update({ of, items: null })
      }
    )
    return () => controller.abort()
  }, [client, root, host, agent, listed, retry, machine, known])
  const usual = tr("{names}'s default", { names: listed ? names[agent] : '' })
  return (
    <div className="pc-pair">
      <label>
        {label ?? tr('Agent')}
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
                {tr('Choose an agent')}
              </option>
            )
          ) : (
            <option value="shell">{brain ? tr('Not connected') : tr('Plain terminal')}</option>
          )}
          {agents.map((id) => (
            <option value={id} key={id}>
              {names[id]}
            </option>
          ))}
          {selected.agent !== 'shell' && !agents.includes(selected.agent) && (
            <option value={selected.agent} disabled>
              {tr('{names} · not installed', { names: names[selected.agent] })}
            </option>
          )}
        </select>
      </label>
      {selected.agent !== 'shell' && agents.includes(selected.agent) && (
        <label>
          {rich('Model{note}', {
            note:
              listed && !manual ? (
                <select
                  value={model}
                  ref={(el) => el?.setCustomValidity(stale ? tr('Choose a model from the list.') : '')}
                  onChange={(e) => change({ ...selected, model: e.target.value || undefined })}
                >
                  {(!brain || !agy) && <option value="">{usual}</option>}
                  {model && !items?.some((i) => i.id === model) && (
                    <option value={model} disabled={!!stale}>
                      {modelLabel(model)}
                      {stale ? ' ' + tr('· not in the list') : ''}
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
                  title={tr('Type a model ID that starts with a letter or digit.')}
                  maxLength={120}
                  placeholder={manual ? (agy ? 'Gemini Neon (High)' : usual) : tr("The agent's default")}
                  value={selected.model ?? ''}
                  onChange={(e) => change({ ...selected, model: e.target.value || undefined })}
                />
              )
          })}
        </label>
      )}
      {listed && (
        <button
          type="button"
          className="pc-reload"
          disabled={items === undefined}
          aria-label={tr('Load the models again')}
          title={tr('Load the models again')}
          onClick={() => load((i) => i + 1)}
        >
          <RefreshCw size={15} />
        </button>
      )}
      {listed &&
        (items === undefined ? (
          <small role="status">{tr('Looking for models.')}</small>
        ) : invalid ? (
          <small role="status">
            {tr(
              'Type a model ID that starts with a letter or digit. Only . _ : / - are allowed as signs.'
            )}
          </small>
        ) : manual ? (
          <small role="status">
            {tr('{note} Type a model ID or load the list again.', {
              note: items === null ? tr("Couldn't load the models.") : tr('The list of models is empty.')
            })}
          </small>
        ) : items === null ? (
          <small role="status">
            {tr("Couldn't load the models. Check that {names} is logged in there.", {
              names: names[agent]
            })}
          </small>
        ) : !items.length ? (
          <small role="status">
            {tr('The list of models is empty. Check that {names} is logged in, then load it again.', {
              names: names[agent]
            })}
          </small>
        ) : stale ? (
          <small role="status">
            {tr("The chosen model isn't in the list. Choose another or load the list again.")}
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
  brain: tr('Aibo'),
  agents: tr('Agents and terminals'),
  appearance: tr('Character on screen'),
  voice: tr('Voice§settings'),
  phone: tr('Phone'),
  language: tr('Language')
}
const signs = {
  brain: Mark,
  agents: SquareTerminal,
  appearance: Drama,
  voice: AudioLines,
  phone: Smartphone,
  language: Languages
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
  const catalogs = useRef<Catalogs>(new WeakMap())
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
  const profile = character?.manifest.displayName ?? tr('Aibo')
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
    if (model && missing(catalogs.current, machine, agent, model)) {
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
          {tr('Source code and licences')}
        </a>
      </div>
      {page === 'phone' ? (
        <PhoneSettings />
      ) : page === 'language' ? (
        <LanguageSettings />
      ) : (
        <Entry
          label={tr('Save')}
          submit={async () => {
            // The other settings page is unmounted, so native form validation cannot see it.
            const spoken = brain.model ?? (brainAgent === 'agy' ? 'gemini-4-neon-high' : undefined)
            if (!checkChoice('brain', brain.host, brainAgent, spoken)) return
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
                title={tr('Model {profile} talks with', { profile })}
                note={tr(
                  "What you say and a summary of what you select go to this agent's service, on that account's quota."
                )}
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
                  label={tr('Agent for conversation')}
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
                  {tr('Set up agents for work')}
                  <ChevronRight className="d-end" />
                </button>
              </Group>
            </>
          )}
          {page === 'agents' && (
            <>
              <Group
                title={tr('Agent for new sessions')}
                note={tr('Terminals that are already open stay as they are.')}
              >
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
                  label={tr('Agent for work')}
                />
              </Group>
              <Group
                title={tr('Agents found on this PC')}
                note={
                  !current?.agents.length &&
                  tr("Install an agent's CLI where you want it, then press “Look again”.")
                }
              >
                {state.machines.map((m) => (
                  <div className="pc-found" key={m.id}>
                    <b>{m.name}</b>
                    <span>
                      {m.agents.map(agentLabel).join(' · ') || tr('No agents installed')}
                      {m.git ? ' · Git' : ''}
                    </span>
                  </div>
                ))}
                <button type="button" disabled={pc.pending} onClick={pc.refresh}>
                  <RefreshCw />
                  {pc.pending ? tr('Checking…') : tr('Look again')}
                </button>
              </Group>
              {pc.error && <small role="alert">{pc.error}</small>}
            </>
          )}
          {page === 'appearance' && (
            <>
              <Group note={!state.runtime && tr('This PC needs the Live2D runtime.')}>
                <label>
                  {tr('What you see')}
                  <select
                    aria-label={tr('How the character is shown')}
                    value={draft.portraitVisible ? draft.portraitCrop : 'hidden'}
                    onChange={(e) =>
                      patch({
                        portraitVisible: e.target.value !== 'hidden',
                        portraitCrop: e.target.value === 'full' ? 'full' : 'bust'
                      })
                    }
                  >
                    <option value="bust">{tr('Upper body')}</option>
                    <option value="full">{tr('Full figure')}</option>
                    <option value="hidden">{tr('Hide')}</option>
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    close()
                    go('studio')
                  }}
                >
                  {tr('Open character studio')}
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
                  <summary>{tr('Speech recognition and a separate voice server')}</summary>
                  <div>
                    <p>
                      {tr(
                        'To dictate with the microphone or use another voice model, connect an Aibo voice worker that runs on this PC.'
                      )}
                    </p>
                    <label>
                      {tr('Local voice port')}
                      <input
                        type="number"
                        min={1024}
                        max={65535}
                        placeholder={tr('Not connected')}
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
                                dictation ? tr('Connected') : tr("Can speak · dictation isn't ready"),
                                voices?.length
                                  ? voices.join(', ')
                                  : tr('There are no speakers to choose from.')
                              ].join(' · ')
                            : dictation
                              ? tr("Can take dictation · speaking isn't ready")
                              : tr("The worker isn't ready. Check the port and that it is running.")
                        )
                        window.dispatchEvent(new Event('aibo-voices-changed'))
                      }}
                    >
                      {tr('Check the saved connection')}
                    </button>
                    {voice && <small role="status">{voice}</small>}
                  </div>
                </details>
              </Group>
              {draft.voicePort !== state.settings.voicePort && (
                <small>{tr('Saving the port makes the studio look for speakers again.')}</small>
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
                  {tr('Choose a voice in the character studio')}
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
  if (m?.agents.includes('agy')) return { agent: 'agy', model: 'gemini-4-neon-high' }
  return { agent: m?.agents.includes('codex') ? 'codex' : 'shell' }
}
/** Nothing can answer yet. Say so where the person is about to talk. */
export function ConnectAgent() {
  const { status, open } = usePC()
  if (!localReview || !status || status.settings.brain.agent !== 'off') return null
  return (
    <button className="st-working pc-connect" onClick={() => open()}>
      <Bot />
      {tr('Connect an agent to talk with')}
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
        {tr('Voice models')}
      </button>
      <button type="button" onClick={() => pc.open('brain')}>
        {tr('Model for conversation · {agentLabel}', { agentLabel: agentLabel(brain.agent) })}
      </button>
      {!!window.aiboPC && (
        <button
          type="button"
          onClick={() =>
            void window
              .aiboPC!.revealLibrary('characters')
              .then((opened) => {
                if (!opened) notify(tr("Couldn't open the character folder."))
              })
              .catch(() => notify(tr("Couldn't open the character folder.")))
          }
        >
          <FolderOpen />
          {tr('Open character folder')}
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
            .catch(() => notify(tr("Couldn't choose the folder.")))
        }
      >
        <FolderOpen />
        <span className="d-truncate" title={value?.path}>
          {value?.path ?? tr('Connect an existing folder or Git repository')}
        </span>
      </button>
      {value && (
        <button type="button" title={tr('Clear selection')} onClick={() => change()}>
          <X />
        </button>
      )}
    </div>
  )
}
