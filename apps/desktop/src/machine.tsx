import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  AudioLines,
  Bot,
  Check,
  ChevronRight,
  Drama,
  FolderOpen,
  Languages,
  Smartphone,
  SquareTerminal
} from 'lucide-react'
import { Mark, RequestError } from '@aibo/client'
import type { AgentChoice, DesktopSettings, DesktopStatus } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { agentLabel, Agents, present } from './agents'
import { useAreas } from './areas'
import { LanguageSettings } from './languages'
import { PC, usePC, type Controller, type SettingsPage } from './pc'
import { PhoneSettings } from './phones'
import { VoiceLibrary } from './voice-library'
import { ReadSettings } from './read-access'
import { HandSites } from './hand-sites'
import { Dialog, failure, Group, localReview, updated, useHost } from './shared'

/** Whether there is an agent to talk with. */
export const connected = ({ settings, machines }: DesktopStatus) => present(machines, settings.brain)

export function Machine({ children }: { children: ReactNode }) {
  const { client, root, character, workspace, notify } = useHost()
  const [state, set] = useState<DesktopStatus>()
  // On its way to Core, and shown already.
  const [wanted, want] = useState<Partial<DesktopSettings>>({})
  const [looking, look] = useState(localReview)
  const [error, failed] = useState<string>()
  const [tab, show] = useState<SettingsPage>()
  const path = root + '/desktop'
  const mine = localReview && workspace.role === 'owner'
  const latest = useRef<DesktopStatus>(undefined)
  const index = useRef(0)
  const line = useRef(Promise.resolve())
  /** One after the other, so that an older answer never takes back a newer choice. */
  function take(request: (now?: DesktopStatus) => Promise<DesktopStatus>) {
    const key = index.current
    const turn = line.current.then(async () => {
      if (key !== index.current) return
      const value = await request(latest.current)
      if (key !== index.current) return
      const before = latest.current
      latest.current = value
      set(value)
      failed(undefined)
      if (before && !connected(before) && connected(value)) return value.settings.brain.agent
    })
    line.current = turn.then(
      () => {},
      () => {}
    )
    return turn
  }
  async function load(refresh = false) {
    if (!mine) return look(false)
    const key = index.current
    look(true)
    try {
      const found = await take(() => client.request<DesktopStatus>(path + (refresh ? '?refresh=1' : '')))
      // Whoever has the settings open sees it there.
      if (found && !open.current)
        notify(tr('Found {agent}. You can talk with Aibo now.', { agent: agentLabel(found) }))
    } catch (e) {
      if (key === index.current) failed(failure(e))
    } finally {
      if (key === index.current) look(false)
    }
  }
  /** Applies at once, and is shown at once. Tells whether Core took it. */
  async function change(patch: Partial<DesktopSettings>) {
    const key = index.current
    want((all) => ({ ...all, ...patch }))
    try {
      await take((now) => {
        const { settings, character } = now!
        return client.request<DesktopStatus>(
          path,
          updated('PUT', { settings: { ...settings, ...patch }, character })
        )
      })
      return key === index.current
    } catch (e) {
      if (key !== index.current) return false
      notify(failure(e))
      if (e instanceof RequestError && e.code === 'character_changed') void load()
      return false
    } finally {
      // A newer choice of the same thing is still on its way.
      want((all) =>
        Object.fromEntries(
          Object.entries(all).filter(([name, value]) => value !== patch[name as keyof DesktopSettings])
        )
      )
    }
  }
  useEffect(() => {
    latest.current = undefined
    line.current = Promise.resolve()
    set(undefined)
    want({})
    void load()
    return () => {
      index.current++
    }
  }, [path, character?.id, mine])
  const status = useMemo(
    () => state && { ...state, settings: { ...state.settings, ...wanted } },
    [state, wanted]
  )
  const open = useRef(false)
  open.current = !!tab
  const again = useRef(() => {})
  again.current = () => {
    if (!looking) void load(true)
  }
  // An agent is installed somewhere else, in a terminal. Whoever comes back finds it here.
  const waiting = mine && (tab === 'brain' || tab === 'agents' || (!!state && !connected(state)))
  useEffect(() => {
    if (!waiting) return
    const back = () => again.current()
    window.addEventListener('focus', back)
    return () => window.removeEventListener('focus', back)
  }, [waiting])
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
            status={status}
            saved={JSON.stringify(state!.settings.brain)}
            change={change}
            looking={looking}
            look={() => load(true)}
            close={() => show(undefined)}
          />
        ) : (
          <div className="d-stack">
            <p role="status">
              {looking
                ? tr('Looking for agents on this PC.')
                : error || tr('The first account of this PC can set this.')}
            </p>
            {!looking && <button onClick={() => void load(true)}>{tr('Look again')}</button>}
            {!looking && workspace.role !== 'guest' && <ReadSettings />}
          </div>
        )}
      </Dialog>
    ),
    status,
    engine: state && JSON.stringify(state.settings.brain),
    open: (value = 'brain') => show(value)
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
const tabs = {
  brain: tr('Aibo'),
  agents: tr('Agent for work'),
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
const figures = { bust: tr('Upper body'), full: tr('Full figure'), hidden: tr('Hide') }
/** What is chosen here applies at once. */
function Settings({
  status,
  saved,
  page,
  select,
  change,
  looking,
  look,
  close
}: {
  status: DesktopStatus
  /** The choice Core has stored, which is shown a moment after the one that is pressed. */
  saved: string
  page: SettingsPage
  select: (t: SettingsPage) => void
  change: (patch: Partial<DesktopSettings>) => Promise<boolean>
  looking: boolean
  look: () => Promise<unknown>
  close: () => void
}) {
  const { character, projectId, go } = useHost()
  const { current } = useAreas()
  const { settings, machines, runtime } = status
  const { brain, session, preferredHost } = settings
  const found = { machines, looking, look }
  const figure = settings.portraitVisible ? settings.portraitCrop : 'hidden'
  const name = character?.manifest.displayName ?? tr('Aibo')
  // Started in a tab, an agent asks for the login by itself. It has to be the one Aibo talks through.
  const logIn = (agent: AgentChoice['agent'], host: string) =>
    projectId && current.folder && current.host === host
      ? () => {
          close()
          const session = { id: crypto.randomUUID(), agent, title: agentLabel(agent) }
          window.dispatchEvent(new CustomEvent('aibo:open', { detail: { session, areaId: current.id } }))
        }
      : undefined
  return (
    <div className="pc-settings">
      <div className="pc-cats">
        {(Object.keys(tabs) as SettingsPage[]).map((t) => {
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
        <div className="d-stack" key={page}>
          {page === 'brain' && (
            <Agents
              {...found}
              brain
              title={tr('Agent {name} talks through', { name })}
              note={tr(
                "What you say and a summary of what you select go to this agent's service, on that account's quota."
              )}
              chosen={brain}
              change={({ host, agent, model }) =>
                void change({
                  brain: { host, agent: agent === 'agy' || agent === 'codex' ? agent : 'off', model }
                })
              }
              logIn={logIn}
            >
              <ReadSettings key={saved} />
              <HandSites />
            </Agents>
          )}
          {page === 'agents' && (
            <Agents
              {...found}
              title={tr('Agent Aibo gives longer work to')}
              note={tr('It works in a tab of its own, where you can watch it and take over.')}
              chosen={{ ...session, host: preferredHost }}
              change={({ host, agent, model }) => {
                if (agent !== 'off') void change({ session: { agent, model }, preferredHost: host })
              }}
            />
          )}
          {page === 'appearance' && (
            <>
              <Group
                title={tr('What you see')}
                note={
                  !runtime &&
                  tr('The files that move a character are missing. The character studio takes them in.')
                }
              >
                {(Object.keys(figures) as (keyof typeof figures)[]).map((one) => (
                  <button
                    key={one}
                    type="button"
                    aria-pressed={one === figure}
                    onClick={() =>
                      void change(
                        one === 'hidden'
                          ? { portraitVisible: false }
                          : { portraitVisible: true, portraitCrop: one }
                      )
                    }
                  >
                    {figures[one]}
                    {one === figure && <Check className="d-end" />}
                  </button>
                ))}
              </Group>
              <Group>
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
                    <VoicePort port={settings.voicePort} change={change} />
                  </div>
                </details>
              </Group>
              <Group>
                <button
                  type="button"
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
        </div>
      )}
    </div>
  )
}
/** Where the voice worker answers. It is asked as soon as the port stands. */
function VoicePort({
  port,
  change
}: {
  port: number | null
  change: (patch: Partial<DesktopSettings>) => Promise<boolean>
}) {
  const { client, root } = useHost()
  const [said, tell] = useState<string>()
  const latest = useRef(0)
  async function check() {
    const key = ++latest.current
    tell(tr('Checking…'))
    const health = await client
      .request<{
        workerReady: boolean
        workerSttReady?: boolean
        workerTtsReady?: boolean
        voices: string[]
      }>(root + '/voice/health')
      .catch(() => null)
    if (key !== latest.current) return
    const voices = health?.voices.filter((v) => !/^(Windows|Piper) · /.test(v))
    const dictation = health?.workerSttReady ?? health?.workerReady
    const playback = health?.workerTtsReady ?? health?.workerReady
    tell(
      playback
        ? [
            dictation ? tr('Connected') : tr("Can speak · dictation isn't ready"),
            voices?.length ? voices.join(', ') : tr('There are no speakers to choose from.')
          ].join(' · ')
        : dictation
          ? tr("Can take dictation · speaking isn't ready")
          : tr("The worker isn't ready. Check the port and that it is running.")
    )
    window.dispatchEvent(new Event('aibo-voices-changed'))
  }
  useEffect(() => {
    if (port) void check()
    return () => {
      latest.current++
    }
  }, [])
  async function apply(field: HTMLInputElement) {
    const next = field.value ? Number(field.value) : null
    if (next === port || !field.reportValidity()) return
    if (!(await change({ voicePort: next }))) return
    window.dispatchEvent(new Event('aibo-voices-changed'))
    if (next) return check()
    latest.current++
    tell(undefined)
  }
  return (
    <>
      <label>
        {tr('Local voice port')}
        <input
          key={port}
          type="number"
          min={1024}
          max={65535}
          placeholder={tr('Not connected')}
          defaultValue={port ?? ''}
          onBlur={(e) => void apply(e.target)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void apply(e.currentTarget)
          }}
        />
      </label>
      {said && (
        <div className="pc-state" role="status">
          <span>{said}</span>
          <button type="button" onClick={() => void check()}>
            {tr('Check again')}
          </button>
        </div>
      )}
    </>
  )
}
/** Nothing can answer yet. Say so where the person is about to talk. */
export function ConnectAgent() {
  const { status, open } = usePC()
  const { agent = 'off' } = status?.settings.brain ?? {}
  return (
    <button className="st-working pc-connect" onClick={() => open()}>
      <Bot />
      {agent === 'off'
        ? tr('Connect an agent to talk with')
        : tr("Can't find {name} any more.", { name: agentLabel(agent) })}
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
