import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  ExternalLink,
  FolderOpen,
  LoaderCircle,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  Upload,
  UserPlus,
  VenetianMask
} from 'lucide-react'
import { CharacterManifest, Emotion, type AiboClient, type FolderSelection } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { rich } from '@aibo/words/react'
import { Portrait, type Character } from './portrait.tsx'
import { post, workspacePath, RequestError } from './transport.ts'
import { useSpeech } from './speech.ts'
import { Bindings, compatible, complete, emotions, type Catalog } from './studio-bindings.tsx'
import { RuntimeFiles, type StudioPage } from './studio-first.tsx'
import './studio.css'

type Mount = { handle: string; displayName: string; valid: boolean }
type Health = { ready: boolean; voices: string[] }

export function useActiveCharacter(client: AiboClient, workspaceId: string) {
  const [active, set] = useState<Character | null>(null)
  useEffect(() => {
    let run = 0,
      disposed = false
    async function read() {
      const count = ++run
      try {
        const rows = await client.request<Character[]>(workspacePath(workspaceId) + '/characters')
        if (!disposed && count === run) set(rows.find((r) => r.active) ?? null)
      } catch {
        /* keep the local idle loop while the server reconnects */
      }
    }
    set(null)
    void read()
    // Local activation can succeed over HTTP while the socket reconnects.
    const readers = session(client, workspaceId).readers
    readers.add(read)
    const unsubscribe = client.subscribe((evt) => {
      if (evt.type === 'character:active' || evt.type === 'ws:ready') void read()
    })
    return () => {
      disposed = true
      readers.delete(read)
      unsubscribe()
    }
  }, [client, workspaceId])
  return active
}

type Props = {
  client: AiboClient
  workspaceId: string
  canEdit?: boolean
  voiceSetup?: React.ReactNode
  pickModelFolder?: () => Promise<FolderSelection | null>
  openPage?: (page: StudioPage) => void
}
type LocalModel = { file: string; name: string; textures: number; expressions: number; motions: number }
type Proposal = Pick<CharacterManifest, 'displayName' | 'personaPrompt'> & {
  emotionMap: CharacterManifest['emotionMap'] | null
  speechStyle: string
  sample: string
}
type Profile = { manifest: CharacterManifest; line: string }
type Draft = Profile & {
  base: CharacterManifest
  brief: string
  before?: Profile
  creating?: boolean
  maps?: Map<string, CharacterManifest['emotionMap']>
  keptMap?: boolean
}
type Session = { selected?: string; drafts: Map<string, Draft>; readers: Set<() => void> }
// Preserve work when returning from a project. Never put instructions in browser storage.
const sessions = new WeakMap<AiboClient, Map<string, Session>>()
const clients = new WeakMap<AiboClient, number>()
let clientIndex = 0
function session(client: AiboClient, workspace: string) {
  const spaces = sessions.get(client) ?? new Map<string, Session>()
  sessions.set(client, spaces)
  const state = spaces.get(workspace) ?? {
    drafts: new Map<string, Draft>(),
    readers: new Set<() => void>()
  }
  spaces.set(workspace, state)
  return state
}
const styleMarker = '\n\nWay of speaking\n'
const oldMarker = '\n\n말투\n'
function separate(text: string) {
  const marker = text.includes(styleMarker) ? styleMarker : oldMarker
  const idx = text.lastIndexOf(marker)
  return idx === -1 ? [text, ''] : [text.slice(0, idx), text.slice(idx + marker.length)]
}

function message(e: unknown) {
  const errors: Record<string, string> = {
    mount_exists: tr(
      'This model or package is already installed. Refresh the list and choose the existing one.'
    ),
    already_registered: tr('This folder is already registered. Refresh the list.'),
    unknown_binding: tr(
      'The model has no such expression or motion. Choose from the list or ask for a new draft.'
    ),
    invalid_studio_draft: tr(
      'The draft had the wrong format. Your text is still here, so try asking again.'
    ),
    studio_unavailable: tr("Couldn't reach the agent. Check the connection or edit it yourself below."),
    cannot_share_model: tr(
      "Couldn't link the model. Check that it is on the same disk and that the disk supports hard links."
    ),
    mount_not_writable: tr('Check that the character folder can be written to.'),
    unsafe_archive_entry: tr("A ZIP with scripts, links or unsupported files can't be added."),
    invalid_archive: tr(
      'Check manifest.json at the top of the ZIP, the model path and the texture files.'
    ),
    invalid_mount: tr("Can't read the model files. Check manifest.json and the files it points to."),
    choose_folder: tr('Please choose the folder again.'),
    folder_missing: tr("Can't open that folder. Choose the one with the model files again."),
    invalid_model: tr('Check the files the model refers to and choose again.'),
    invalid_model_folder: tr("Can't read the model folder. Check the folder and its permissions."),
    model_too_large: tr('The model files are over the size limit.'),
    too_many_references: tr('The model refers to too many files.'),
    insufficient_storage: tr('Check the free space on the disk where Aibo is installed.'),
    unsafe_mount: tr("Can't copy the model. Choose a real folder without links."),
    operator_only: tr('Only the first account of this PC can do this.'),
    forbidden: tr('Check your access to the workspace and try again.'),
    asset_missing: tr(
      'A file the model refers to is missing. Check the file names and folders in the package.'
    ),
    invalid_asset: tr('A model file is empty or too large.'),
    character_not_found: tr("Couldn't find that character. Refresh the list."),
    owner_only: tr('Only the workspace owner can change this.'),
    conflict: tr(
      'The settings were changed somewhere else. Save as a new character, or undo your edits and start again.'
    )
  }
  if (e instanceof RequestError) {
    if (errors[e.code]) return errors[e.code]
    if (e.status === 413) return tr('A ZIP can be up to 32 MB, and 128 MB unpacked.')
  }
  return tr("That didn't work. Check the connection, permissions and what you entered, then try again.")
}

export function CharacterStudio(props: Props) {
  if (!clients.has(props.client)) clients.set(props.client, ++clientIndex)
  return (
    <WorkspaceStudio
      key={[clients.get(props.client), props.workspaceId, props.canEdit].join('/')}
      {...props}
    />
  )
}
function WorkspaceStudio({
  client,
  workspaceId,
  canEdit = true,
  voiceSetup,
  pickModelFolder,
  openPage
}: Props) {
  const api = workspacePath(workspaceId) + '/characters'
  const [memory] = useState<Session>(() =>
    canEdit ? session(client, workspaceId) : { drafts: new Map(), readers: new Set<() => void>() }
  )
  const [rows, setRows] = useState<Character[]>([])
  const [mounts, setMounts] = useState<Mount[]>([])
  const [local, offer] = useState<{ directory: FolderSelection; found: LocalModel[]; skipped: number }>()
  const [hostError, setHostError] = useState('')
  const [selected, select] = useState(memory.selected)
  const [drafts, setDrafts] = useState(memory.drafts)
  const [health, setHealth] = useState<Health>()
  const [healthFailed, setHealthFailed] = useState(false)
  const [inspection, inspect] = useState<{
    path: string
    catalog?: Catalog
    error?: string
    unsupported?: boolean
  }>()
  const [revision, refresh] = useState(0)
  const [replay, redraw] = useState(0)
  const [emotion, setEmotion] = useState<Emotion>('neutral')
  const [busy, setBusy] = useState('')
  const [notice, notify] = useState('')
  const [error, warn] = useState('')
  const [loading, setLoading] = useState(true)
  const chooser = useRef<HTMLInputElement>(null)
  const description = useRef<HTMLTextAreaElement>(null)
  const heading = useRef<HTMLInputElement>(null)
  const speech = useSpeech(workspaceId)
  const current = rows.find((c) => c.id === selected) ?? rows.find((c) => c.active) ?? rows[0]
  const id = current?.id
  const draft = drafts.get(id)
  const dirty = !!draft && draft.base !== draft.manifest
  const m = dirty ? draft.manifest : current?.manifest
  const creating = draft?.creating
  const line = draft?.line ?? ''
  const brief = draft?.brief ?? ''
  const [persona, style] = separate(m?.personaPrompt ?? '')
  const handlePath = api + '/' + m?.handle
  const check = inspection?.path === handlePath ? inspection : undefined
  const catalog = check?.catalog
  const invalid = new Set(mounts.filter((mount) => !mount.valid).map((mount) => mount.handle))
  const model = rows.find((row) => row.manifest.handle === m?.handle)
  const pair = m && (m.emotionMap[emotion] ?? m.emotionMap.neutral)
  const speaker = useRef<HTMLSelectElement>(null)
  const stage = useRef<HTMLElement>(null)
  const [sampleState, setSampleState] = useState('')
  const sampleId = useRef(0)
  function stopSample() {
    sampleId.current++
    setSampleState('')
    speech.stop()
  }
  const disabled = !canEdit || !!busy
  const valid = !!m && CharacterManifest.safeParse(m).success
  const known = !!catalog && !!m && compatible(m.emotionMap, catalog)
  // Older packs may bind parameters outside the generator's name allowlist.
  // Keep the original mapping usable after inspection, never accept a new unknown name.
  const editable =
    valid && (known || check?.unsupported || (catalog && m.emotionMap === current.manifest.emotionMap))
  const canCreate = valid && known && !rows.some((c) => c.manifest.displayName === m.displayName.trim())
  const [reading, setReading] = useState(false)
  const count = useRef(0)
  const voiceRevision = useRef(0)
  const readVoices = useCallback(async () => {
    const token = ++voiceRevision.current
    setReading(true)
    try {
      const value = await client.request<Health>(workspacePath(workspaceId) + '/voice/health')
      if (token !== voiceRevision.current) return
      setHealth(value)
      setHealthFailed(false)
    } catch {
      if (token !== voiceRevision.current) return
      setHealth(undefined)
      setHealthFailed(true)
    } finally {
      if (token === voiceRevision.current) setReading(false)
    }
  }, [client, workspaceId])
  useEffect(() => {
    const focus = (event: Event) => {
      event.preventDefault()
      speaker.current?.focus()
    }
    window.addEventListener('aibo-voices-changed', readVoices)
    window.addEventListener('aibo-select-voice', focus)
    return () => {
      voiceRevision.current++
      window.removeEventListener('aibo-voices-changed', readVoices)
      window.removeEventListener('aibo-select-voice', focus)
    }
  }, [readVoices])
  const update = useCallback(async () => {
    const token = ++count.current
    const latest = () => token === count.current
    if (canEdit) {
      void client
        .request<Mount[]>(api + '/mounts')
        .then((list) => {
          if (latest()) {
            setMounts(list)
            setHostError('')
          }
        })
        .catch((e) => {
          if (latest()) {
            setMounts([])
            setHostError(
              e instanceof RequestError && e.code === 'operator_only'
                ? tr('Only the administrator of this device can look for folders. Add a ZIP instead.')
                : tr("Couldn't find the folder. Check the connection and refresh.")
            )
          }
        })
    }
    void readVoices()
    try {
      const list = await client.request<Character[]>(api)
      if (latest()) {
        setRows(list)
        select((old) =>
          list.some((c) => c.id === old) ? old : (list.find((c) => c.active) ?? list[0])?.id
        )
      }
    } catch {
      if (latest()) warn(tr("Couldn't load the characters. Please refresh."))
    } finally {
      if (latest()) setLoading(false)
    }
  }, [api, readVoices, client, canEdit])
  useEffect(() => {
    void update()
    const off = client.subscribe((e) => {
      if (e.type === 'character:active' || e.type === 'ws:ready') void update()
    })
    return () => {
      off()
      count.current++
    }
  }, [update, client])
  useEffect(() => {
    if (!canEdit || !id) return
    let gone = false
    void client
      .request<Catalog>(handlePath + '/studio')
      .then((catalog) => {
        if (!gone) inspect({ path: handlePath, catalog })
      })
      .catch((e) => {
        if (!gone)
          inspect({
            path: handlePath,
            unsupported:
              e instanceof RequestError && e.status === 404 && e.code !== 'character_not_found',
            error:
              e instanceof RequestError && e.status === 404 && e.code !== 'character_not_found'
                ? tr("This server can't check models.")
                : message(e)
          })
      })
    return () => {
      gone = true
    }
  }, [client, canEdit, handlePath, id, revision])
  function remember(next?: Draft, target = id) {
    // A slow response from a closed editor must not overwrite a later visit.
    if (!chooser.current || memory.drafts !== drafts) return
    const cache = new Map(memory.drafts)
    cache.delete(id)
    if (next) cache.set(target, next)
    memory.drafts = cache
    setDrafts(cache)
  }
  function patch(change: Partial<Draft>) {
    remember({
      ...draft,
      base: dirty ? draft.base : current.manifest,
      manifest: m,
      line,
      brief,
      ...change
    })
    if (heading.current) memory.selected = id
    notify('')
    warn('')
  }
  function edit(change: Partial<CharacterManifest>) {
    patch({ manifest: { ...m, ...change } })
  }
  function preview(key: Emotion, again = false) {
    stopSample()
    setEmotion(key)
    if (again) redraw((v) => v + 1)
  }
  function pick(c: Character) {
    preview('neutral')
    if (chooser.current) memory.selected = c.id
    select(c.id)
    notify('')
    warn('')
  }
  async function run(label: string, fn: () => Promise<void>) {
    if (busy) return
    setBusy(label)
    notify('')
    warn('')
    stopSample()
    try {
      await fn()
    } catch (e) {
      warn(message(e))
    } finally {
      setBusy('')
    }
  }
  function accept(saved: Character) {
    if (saved.active) for (const read of memory.readers) read()
    ++count.current
    setRows((old) => [
      saved,
      ...old.filter((c) => c.id !== saved.id).map((c) => (saved.active ? { ...c, active: false } : c))
    ])
    pick(saved)
    void update()
  }
  /** The first one there is has nobody to replace, so it comes on right away. */
  async function add(saved: Character) {
    const first = !rows.length
    accept(saved)
    if (first)
      accept(await client.request<Character>(api + '/' + saved.manifest.handle + '/activate', post()))
    notify(
      first
        ? tr('Here it is. You can change its name and personality any time.')
        : tr('Added. Check the settings and make it active.')
    )
  }
  function register(input: RequestInit) {
    void run(tr('Checking the package'), async () => add(await client.request<Character>(api, input)))
  }
  async function importModel(directory: FolderSelection, file: string) {
    const saved = await client.request<Character>(api + '/local/import', post({ directory, file }))
    offer(undefined)
    await add(saved)
  }
  function readFolder() {
    if (!pickModelFolder) return
    void run(tr('Checking the model'), async () => {
      const directory = await pickModelFolder()
      if (!directory) return
      offer(undefined)
      const { found, skipped } = await client.request<{ found: LocalModel[]; skipped: number }>(
        api + '/local/inspect',
        post(directory)
      )
      if (!found.length) {
        warn(
          skipped
            ? tr("Can't open the model. Check that .moc3, the textures and the other files are there.")
            : tr('Choose the folder that has a .model3.json file.')
        )
      } else if (found.length === 1 && !skipped) {
        await importModel(directory, found[0].file)
      } else {
        offer({ directory, found, skipped })
      }
    })
  }
  function changeModel(handle: string) {
    const next = rows.find((row) => row.manifest.handle === handle)?.manifest
    if (!creating || !next) return
    const maps = new Map(draft.maps)
    maps.set(m.handle, m.emotionMap)
    patch({
      maps,
      manifest: {
        ...m,
        handle,
        live2d: next.live2d,
        emotionMap: maps.get(handle) ?? next.emotionMap
      },
      before: undefined,
      keptMap: false
    })
    preview('neutral')
  }
  function generate() {
    void run(tr('Writing a draft'), async () => {
      const proposal = await client.request<Proposal>(
        handlePath + '/studio/draft',
        post({ brief, allowTextOnly: true })
      )
      const { displayName, personaPrompt, speechStyle, sample, emotionMap } = proposal
      patch({
        manifest: {
          ...m,
          displayName,
          personaPrompt: personaPrompt + styleMarker + speechStyle,
          emotionMap: emotionMap ?? m.emotionMap
        },
        keptMap: !emotionMap,
        line: sample,
        before: { manifest: m, line }
      })
      preview('neutral', true)
      requestAnimationFrame(() => heading.current?.focus())
    })
  }
  function save(mode: 'edit' | 'activate' | 'create') {
    void run(tr('Saving'), async () => {
      if (mode === 'create') {
        const { displayName, voice, personaPrompt, emotionMap } = m
        const created = await client.request<Character>(
          handlePath + '/studio/create',
          post({ displayName, voice, personaPrompt, emotionMap: complete(emotionMap) })
        )
        remember({ base: created.manifest, manifest: created.manifest, line, brief: '' }, created.id)
        // The server just revalidated and linked this model. Keep the
        // activation control usable while the new handle is inspected.
        inspect({ path: api + '/' + created.manifest.handle, catalog })
        accept(created)
        notify(tr('Saved as a new character. The original is unchanged.'))
        return
      }
      let saved = current
      if (dirty) {
        const latest = await client.request<Character[]>(api)
        setRows(latest)
        if (JSON.stringify(latest.find((c) => c.id === id)?.manifest) !== JSON.stringify(draft.base))
          throw new RequestError(409, 'conflict')
        saved = await client.request<Character>(handlePath, { method: 'PUT', body: JSON.stringify(m) })
        remember({ base: saved.manifest, manifest: saved.manifest, line, brief: '' })
        accept(saved)
        notify(tr('Settings saved.'))
      }
      if (mode === 'activate') {
        accept(await client.request<Character>(handlePath + '/activate', post()))
        notify(tr('This is now the active character of the workspace.'))
      }
    })
  }
  function sample() {
    if (speech.playing) {
      stopSample()
      return
    }
    warn('')
    const token = ++sampleId.current
    setSampleState('')
    void speech.speak({ handle: m.handle, text: line, emotion, voice: m.voice }).then(
      () => {
        if (sampleId.current === token) setSampleState(tr('Playback finished.'))
      },
      () => {
        if (sampleId.current === token) {
          setSampleState(
            tr("Couldn't play it. Check the speakers and the voice connection, then listen again.")
          )
          void readVoices()
        }
      }
    )
  }
  const available = mounts.filter((a) => !rows.some((r) => r.manifest.handle === a.handle))
  const installed = !!m && health?.voices.includes(m.voice.voiceId)
  const reload = () => {
    warn('')
    notify('')
    stopSample()
    inspect(undefined)
    refresh((v) => v + 1)
    redraw((v) => v + 1)
    void update()
  }
  const parts = canEdit && openPage && (
    <RuntimeFiles
      client={client}
      path={api + '/local/runtime'}
      open={openPage}
      complete={() => {
        window.dispatchEvent(new Event('aibo-runtime'))
        reload()
      }}
    />
  )
  const importButtons = canEdit && (
    <>
      {pickModelFolder && (
        <button className={m ? undefined : 'studio-apply'} disabled={!!busy} onClick={readFolder}>
          <FolderOpen size={14} /> {tr('Import a Live2D folder')}
        </button>
      )}
      <button
        className={m || pickModelFolder ? undefined : 'studio-apply'}
        disabled={!!busy}
        onClick={() => chooser.current?.click()}
      >
        <Upload size={14} />
        {tr('Add a ZIP')}
      </button>
    </>
  )
  const guide = canEdit && (
    <details className="studio-guide">
      <summary>{pickModelFolder ? tr('What a ZIP needs') : tr('Preparing a ZIP or a folder')}</summary>
      <p>
        {tr(
          'A ZIP for Aibo has manifest.json at the top, together with the model definition, .moc3, textures and linked files. Up to 32 MB.'
        )}
      </p>
      {!pickModelFolder && (
        <>
          <p>
            {rich(
              'To connect a folder, put the same files under {part} on the server and refresh. The folder name has to match the handle in manifest.json.',
              { part: <code>/data/characters/&lt;handle&gt;/</code> }
            )}
          </p>
          <p>
            {rich(
              "An administrator puts pixi.min.js, live2dcubismcore.min.js and pixi-live2d-display-cubism4.min.js into {part}. Don't put programs or scripts into the ZIP.",
              { part: <code>/data/characters/runtime/</code> }
            )}
          </p>
        </>
      )}
    </details>
  )
  return (
    <section className="aibo-studio" aria-label={tr('Character studio§title')}>
      <header>
        <h1>{tr('Character studio§title')}</h1>
        <div className="studio-row">
          <button
            className="studio-quiet"
            aria-label={tr('Refresh')}
            title={tr('Refresh')}
            disabled={!!busy || reading}
            onClick={reload}
          >
            <RefreshCw size={16} />
          </button>
          {m && importButtons}
          <input
            ref={chooser}
            type="file"
            hidden
            accept=".zip,application/zip"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (!file) return
              e.target.value = ''
              const form = new FormData()
              form.set('file', file)
              register({ method: 'POST', body: form })
            }}
          />
        </div>
      </header>
      {local && canEdit && pickModelFolder && (
        <div className="studio-mounts" role="group" aria-label={tr('Choose a model to import')}>
          <strong>{tr('Choose a model to import')}</strong>
          {local.found.map((model) => (
            <button
              key={model.file}
              disabled={!!busy}
              title={model.file}
              onClick={() =>
                void run(tr('Importing the model'), () => importModel(local.directory, model.file))
              }
            >
              {tr(
                '{name} · {expressions} {expressions/expression/expressions} · {motions} {motions/motion/motions}',
                { name: model.name, expressions: model.expressions, motions: model.motions }
              )}
            </button>
          ))}
          {local.skipped > 0 && (
            <small>
              {tr("Left out {skipped} {skipped/model/models} that can't be read.", {
                skipped: local.skipped
              })}
            </small>
          )}
          <button disabled={!!busy} onClick={() => offer(undefined)}>
            {tr('Cancel')}
          </button>
        </div>
      )}
      <nav aria-label={tr('Your characters')}>
        {rows.map((c) => (
          <button key={c.id} aria-pressed={id === c.id} disabled={!!busy} onClick={() => pick(c)}>
            {c.manifest.displayName}
            {rows.some((r) => r.id !== c.id && r.manifest.displayName === c.manifest.displayName) && (
              <small>{c.manifest.handle}</small>
            )}
            {invalid.has(c.manifest.handle) && <small>{tr('Check files')}</small>}
            {c.active && <small className="studio-active">{tr('Active')}</small>}
            {drafts.get(c.id)?.manifest !== drafts.get(c.id)?.base && <small>{tr('Editing')}</small>}
          </button>
        ))}
        {canEdit && m && catalog && !dirty && (
          <button
            disabled={disabled}
            onClick={() => {
              patch({
                creating: true,
                before: undefined,
                keptMap: false,
                manifest: { ...m, displayName: '', personaPrompt: '' },
                line: ''
              })
              preview('neutral')
              requestAnimationFrame(() => description.current?.focus())
            }}
          >
            <UserPlus size={14} />
            {tr('New character')}
          </button>
        )}
      </nav>
      {available.length > 0 && (
        <div className="studio-mounts">
          <span>
            <FolderOpen size={15} />
            {tr('Folders you can connect')}
          </span>
          {available.map((a) => (
            <button
              key={a.handle}
              disabled={!a.valid || disabled}
              onClick={() => register(post({ handle: a.handle }))}
            >
              {a.displayName}
              {a.valid ? <Plus size={14} /> : tr(' · Check files')}
            </button>
          ))}
        </div>
      )}
      {hostError && <p>{hostError}</p>}
      {available.some((m) => !m.valid) && (
        <p>
          {tr(
            'For folders marked “Check files”, look at manifest.json, the model path, textures and motions, then refresh.'
          )}
        </p>
      )}
      {(busy || loading || notice || error) && (
        <div className="studio-feedback">
          {(busy || loading || notice) && (
            <span role="status">
              {(busy || loading) && <LoaderCircle size={14} />}
              {busy || (loading ? tr('Loading') : notice)}
            </span>
          )}
          {error && <span role="alert">{error}</span>}
        </div>
      )}
      {!canEdit && <p>{tr('The workspace owner can change the settings.')}</p>}
      {canEdit && !m && !loading && (
        <div className="studio-first">
          <VenetianMask />
          <h2>{tr('Bring in your first character')}</h2>
          <p>
            {pickModelFolder
              ? tr(
                  'Choose the folder of a Live2D model you are allowed to use. Aibo copies it and brings it to life.'
                )
              : tr('Add a Live2D model you are allowed to use, packed as a ZIP for Aibo.')}
          </p>
          <div className="studio-row">{importButtons}</div>
          {openPage && (
            <button className="studio-link" onClick={() => openPage('live2d-samples')}>
              {tr('No model yet? Start with an official Live2D sample')}
              <ExternalLink size={14} />
            </button>
          )}
          {parts}
          {guide}
        </div>
      )}
      {current && m && (
        <div className="studio-editor">
          <aside ref={stage}>
            <Portrait
              key={m.handle + '-' + replay}
              workspaceId={workspaceId}
              className="studio-preview"
              studioPreview
              character={{ ...(model ?? current), manifest: m }}
              frame={
                speech.frame ?? {
                  type: 'voice:frame',
                  sessionId: 'preview',
                  tsMs: 0,
                  seq: 0,
                  rms: 0,
                  emotion,
                  viseme: '',
                  captionDelta: ''
                }
              }
            />
            <p>
              {speech.playing
                ? speech.caption || line
                : (m.displayName || tr('No name yet')) + ' · ' + emotions[emotion]}
            </p>
            <div className="studio-emotes">
              {Emotion.options.map((key) => (
                <button
                  key={key}
                  aria-pressed={emotion === key}
                  onClick={() => preview(key, emotion === key)}
                >
                  {emotions[key]}
                </button>
              ))}
            </div>
            {line && !speech.playing && <blockquote>{line}</blockquote>}
            {catalog && (
              <small>
                {tr('Expression {expression} · Motion {motion}{note}', {
                  expression: pair.expression,
                  motion: pair.motion,
                  note:
                    (!catalog.expressions.includes(pair.expression) ||
                      !catalog.motions.includes(pair.motion)) &&
                    tr(' · not in this model')
                })}
              </small>
            )}
            {parts ||
              (!!catalog?.missingRuntime.length && (
                <p>
                  {tr('Runtime needed · {missingRuntime}', {
                    missingRuntime: catalog.missingRuntime.join(', ')
                  })}
                </p>
              ))}
            {check?.error && <p role="alert">{check.error}</p>}
          </aside>
          <div className="studio-fields">
            {creating && (
              <div className="studio-creating">
                {rows.length > 1 ? (
                  <label>
                    {tr('Model of the new character')}
                    <select
                      aria-label={tr('Model of the new character')}
                      value={m.handle}
                      disabled={disabled}
                      onChange={(e) => changeModel(e.target.value)}
                    >
                      {rows.map(({ id, manifest }) => (
                        <option key={id} value={manifest.handle} disabled={invalid.has(manifest.handle)}>
                          {manifest.displayName} · {manifest.handle}
                        </option>
                      ))}
                    </select>
                    {tr(
                      'Name and voice are kept. Expressions and motions can be edited for each model.'
                    )}
                  </label>
                ) : (
                  <p>
                    {tr('Makes a new character from the model of {displayName}.', {
                      displayName: current.manifest.displayName
                    })}
                  </p>
                )}
              </div>
            )}
            {canEdit && (
              <fieldset disabled={disabled} className="studio-agent">
                <legend>
                  <Sparkles size={15} />
                  {tr('Create with an agent')}
                </legend>
                <label>
                  {tr('Personality and way of speaking')}
                  <textarea
                    ref={description}
                    aria-label={tr('Personality and way of speaking')}
                    rows={3}
                    maxLength={1600}
                    value={brief}
                    onChange={(e) => patch({ brief: e.target.value })}
                    placeholder={tr('What will you do together, and how should it talk?')}
                  />
                </label>
                <div className="studio-row">
                  <button disabled={!brief.trim() || !catalog} onClick={generate}>
                    <Sparkles size={14} />
                    {draft?.before ? tr('Write another draft') : tr('Write a draft')}
                  </button>
                  {draft?.before && (
                    <button
                      onClick={() => {
                        patch({ ...draft.before!, before: undefined, keptMap: false })
                        preview('neutral', true)
                      }}
                    >
                      {tr('Back to before')}
                    </button>
                  )}
                </div>
                <p>
                  {draft?.keptMap
                    ? tr(
                        "The draft had an expression or motion this model doesn't have, so the old moods were kept. You can choose them below."
                      )
                    : draft?.before
                      ? tr(
                          'Look over the draft. You can change the name, the way of speaking and the moods, or save it as a new character.'
                        )
                      : tr(
                          'What you write goes to the connected agent. Nothing changes until you save.'
                        )}
                </p>
              </fieldset>
            )}
            <fieldset disabled={disabled}>
              <legend>{tr('Name and personality')}</legend>
              <label>
                {tr('Display name')}
                <input
                  ref={heading}
                  value={m.displayName}
                  maxLength={200}
                  onChange={(e) => edit({ displayName: e.target.value })}
                />
              </label>
              <label>
                {tr('Rules it keeps when it talks')}
                <textarea
                  aria-label={tr('Rules it keeps when it talks')}
                  rows={4}
                  value={persona}
                  onChange={(e) =>
                    edit({ personaPrompt: e.target.value + (style ? styleMarker + style : '') })
                  }
                />
              </label>
              <label>
                {tr('Way of speaking')}
                <textarea
                  aria-label={tr('Way of speaking')}
                  rows={2}
                  value={style}
                  onChange={(e) =>
                    edit({
                      personaPrompt: persona + (e.target.value ? styleMarker + e.target.value : '')
                    })
                  }
                />
              </label>
            </fieldset>
            <fieldset disabled={disabled}>
              <legend>{tr('Voice')}</legend>
              {!(health?.ready && installed) && (
                <p>
                  {healthFailed
                    ? tr("Couldn't read the speakers. Check the connection and load them again.")
                    : !health
                      ? tr('Looking for speakers.')
                      : !health.ready
                        ? tr(
                            "The voice service isn't ready. Conversation and expressions work without a voice."
                          )
                        : !health.voices.length
                          ? tr(
                              'There are no speakers to choose from. Set up a voice model and refresh the list.'
                            )
                          : tr("The chosen speaker isn't installed. Choose one that is available.")}
                </p>
              )}
              <div className="studio-voice">
                <label>
                  {tr('Speaker')}
                  <select
                    ref={speaker}
                    aria-label={tr('Speaker')}
                    value={m.voice.voiceId}
                    onChange={(e) => {
                      stopSample()
                      const voiceId = e.target.value
                      const provider = voiceId.startsWith('Windows · ')
                        ? 'windows'
                        : voiceId.startsWith('Piper · ')
                          ? 'piper'
                          : current.manifest.voice.voiceId === voiceId
                            ? current.manifest.voice.provider
                            : 'local-tts'
                      edit({ voice: { ...m.voice, voiceId, provider } })
                    }}
                  >
                    {!installed && (
                      <option value={m.voice.voiceId}>
                        {tr('{voiceId} · from the package', { voiceId: m.voice.voiceId })}
                      </option>
                    )}
                    {health?.voices.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                {canEdit && (
                  <button
                    className="studio-quiet"
                    aria-label={tr('Refresh speakers')}
                    title={tr('Refresh speakers')}
                    disabled={reading}
                    onClick={() => {
                      stopSample()
                      void readVoices()
                    }}
                  >
                    <RefreshCw size={16} />
                  </button>
                )}
              </div>
              <div className="studio-dials">
                {(['speed', 'pitch'] as const).map((key) => (
                  <label key={key}>
                    {key === 'speed' ? tr('Speed') : tr('Pitch')} · {m.voice[key]}
                    <input
                      type="range"
                      min={key === 'speed' ? 0.25 : -24}
                      max={key === 'speed' ? 4 : 24}
                      step={key === 'speed' ? 0.05 : 1}
                      value={m.voice[key]}
                      onChange={(e) => {
                        stopSample()
                        edit({ voice: { ...m.voice, [key]: Number(e.target.value) } })
                      }}
                    />
                  </label>
                ))}
              </div>
              <div className="studio-voice">
                <label>
                  {tr('Sample line')}
                  <input
                    value={line}
                    placeholder={tr('Type a line you want to hear')}
                    maxLength={512}
                    onChange={(e) => {
                      stopSample()
                      patch({ line: e.target.value })
                    }}
                  />
                </label>
                <button
                  disabled={!speech.playing && (!line.trim() || !health?.ready || !installed || reading)}
                  onClick={sample}
                >
                  {speech.playing ? <Square size={14} /> : <Play size={14} />}
                  {speech.playing ? tr('Stop') : tr('Listen')}
                </button>
              </div>
              <p role="status">
                {speech.playing
                  ? speech.frame
                    ? tr('Playing · {caption}', { caption: speech.caption })
                    : tr('Getting the voice ready…')
                  : sampleState}
              </p>
            </fieldset>
            <Bindings
              key={m.handle}
              manifest={m}
              catalog={catalog}
              disabled={disabled}
              emotion={emotion}
              preview={(key, replay, reveal) => {
                preview(key, replay)
                if (reveal && stage.current && getComputedStyle(stage.current).position !== 'sticky')
                  stage.current.scrollIntoView({ block: 'nearest' })
              }}
              edit={(emotionMap) => edit({ emotionMap })}
            />
            {canEdit && (
              <div className="studio-more">
                {voiceSetup}
                {guide}
              </div>
            )}
            {canEdit && (
              <footer>
                {dirty && (
                  <p>
                    {!valid
                      ? tr('Check the name, the moods and the length of the personality.')
                      : creating
                        ? tr('A saved character can be chosen from the list and made active.')
                        : tr(
                            'Saving changes {displayName}. A new character saved under another name shares the same model.',
                            { displayName: current.manifest.displayName }
                          )}
                  </p>
                )}
                {dirty &&
                  valid &&
                  catalog &&
                  !canCreate &&
                  rows.some((c) => c.manifest.displayName === m.displayName.trim()) && (
                    <p>{tr("Give a new character a name that isn't taken.")}</p>
                  )}
                {dirty && (
                  <button
                    disabled={!!busy}
                    onClick={() => {
                      remember()
                      pick(current)
                      redraw((v) => v + 1)
                    }}
                  >
                    {creating ? tr('Discard new character') : tr('Undo edits')}
                  </button>
                )}
                {!creating && (
                  <button disabled={!!busy || !dirty || !editable} onClick={() => save('edit')}>
                    {tr('Save changes')}
                  </button>
                )}
                <button
                  disabled={!!busy || !canCreate}
                  className={canCreate ? 'studio-apply' : ''}
                  onClick={() => save('create')}
                >
                  <UserPlus size={15} />
                  {tr('Save as new character')}
                </button>
                {!creating && (
                  <button
                    disabled={!!busy || current.active || !editable}
                    className={dirty ? '' : 'studio-apply'}
                    onClick={() => save('activate')}
                  >
                    <Check size={15} />
                    {current.active
                      ? tr('Active character')
                      : dirty
                        ? tr('Save and make active')
                        : tr('Make active')}
                  </button>
                )}
              </footer>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
