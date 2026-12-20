import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  FolderOpen,
  LoaderCircle,
  Mic2,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  Upload,
  UserPlus
} from 'lucide-react'
import { CharacterManifest, Emotion, type AiboClient, type FolderSelection } from '@aibo/protocol'
import { Portrait, type Character } from './portrait.tsx'
import { post, workspacePath, RequestError } from './transport.ts'
import { useSpeech } from './speech.ts'
import { Bindings, compatible, complete, emotions, type Catalog } from './studio-bindings.tsx'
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
const styleMarker = '\n\n말투\n'
function separate(text: string) {
  const idx = text.lastIndexOf(styleMarker)
  return idx === -1 ? [text, ''] : [text.slice(0, idx), text.slice(idx + styleMarker.length)]
}

function message(e: unknown) {
  const errors: Record<string, string> = {
    mount_exists: '이미 설치된 모델이나 패키지입니다. 목록을 새로고침한 뒤 기존 항목을 선택하세요.',
    already_registered: '등록된 폴더입니다. 목록을 새로고침하세요.',
    unknown_binding: '모델에 없는 표정이나 모션입니다. 목록에서 다시 선택하거나 초안을 다시 요청하세요.',
    invalid_studio_draft: '초안 형식이 맞지 않습니다. 입력을 유지했으니 다시 요청해 보세요.',
    studio_unavailable: '에이전트에 연결하지 못했습니다. 연결을 확인하거나 아래에서 직접 편집하세요.',
    cannot_share_model: '모델을 연결하지 못했습니다. 같은 디스크에서 하드 링크를 지원하는지 확인하세요.',
    mount_not_writable: '캐릭터 폴더의 쓰기 권한을 확인하세요.',
    unsafe_archive_entry: '스크립트, 링크, 지원하지 않는 파일이 담긴 ZIP은 등록할 수 없습니다.',
    invalid_archive: 'ZIP 맨 위의 manifest.json과 모델 경로, 텍스처 파일을 확인하세요.',
    invalid_mount: '모델 파일을 읽을 수 없습니다. manifest.json과 연결된 파일을 확인하세요.',
    choose_folder: '폴더를 다시 선택해 주세요.',
    folder_missing: '해당 폴더를 열 수 없습니다. 모델 파일이 있는 폴더를 다시 골라 주세요.',
    invalid_model: '모델이 참조하는 파일을 확인한 뒤 다시 선택하세요.',
    invalid_model_folder: '모델 폴더를 읽을 수 없습니다. 폴더와 권한을 확인하세요.',
    model_too_large: '모델의 파일 크기가 설치 한도를 넘습니다.',
    too_many_references: '모델에 연결된 파일이 너무 많습니다.',
    insufficient_storage: '아이보 설치 폴더의 여유 공간을 확인하세요.',
    unsafe_mount: '모델을 복사할 수 없습니다. 링크가 없는 실제 폴더를 선택하세요.',
    operator_only: '이 PC의 최초 계정에서만 사용할 수 있습니다.',
    forbidden: '워크스페이스 접근 권한을 확인한 뒤 다시 시도하세요.',
    asset_missing: '모델이 참조하는 파일이 없습니다. 패키지의 파일 이름과 폴더를 확인하세요.',
    invalid_asset: '모델 파일이 비어 있거나 크기 제한을 넘습니다.',
    character_not_found: '등록된 캐릭터를 찾지 못했습니다. 목록을 새로고침하세요.',
    owner_only: '워크스페이스 소유자만 변경할 수 있습니다.',
    conflict: '다른 곳에서 설정을 변경했습니다. 새 캐릭터로 저장하거나 편집을 되돌리고 다시 시작하세요.'
  }
  if (e instanceof RequestError) {
    if (errors[e.code]) return errors[e.code]
    if (e.status === 413) return 'ZIP은 32MB 이하, 압축을 푼 파일은 총 128MB 이하로 준비하세요.'
  }
  return '처리하지 못했습니다. 연결과 권한, 입력값을 확인하고 다시 시도하세요.'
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
function WorkspaceStudio({ client, workspaceId, canEdit = true, voiceSetup, pickModelFolder }: Props) {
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
                ? '이 기기의 관리자만 폴더를 찾을 수 있습니다. ZIP으로 등록하세요.'
                : '폴더를 찾지 못했습니다. 연결을 확인하고 새로고침하세요.'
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
      if (latest()) warn('캐릭터 목록을 불러오지 못했습니다. 다시 새로고침하세요.')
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
                ? '이 서버에서는 모델 검사를 사용할 수 없습니다.'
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
  function register(input: RequestInit) {
    void run('패키지 검사 중', async () => {
      accept(await client.request<Character>(api, input))
      notify('등록했습니다. 설정을 확인하고 활성화하세요.')
    })
  }
  async function importModel(directory: FolderSelection, file: string) {
    const saved = await client.request<Character>(api + '/local/import', post({ directory, file }))
    offer(undefined)
    accept(saved)
    notify('모델을 가져왔습니다. 이름과 성격을 정한 뒤 활성화하세요.')
  }
  function readFolder() {
    if (!pickModelFolder) return
    void run('모델 확인 중', async () => {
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
            ? '모델을 열 수 없습니다. .moc3와 텍스처 등 연결된 파일이 있는지 확인하세요.'
            : '.model3.json 파일이 있는 폴더를 선택하세요.'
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
    void run('초안을 작성하고 있습니다', async () => {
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
    void run('저장 중', async () => {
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
        notify('새 캐릭터로 저장했습니다. 원래 캐릭터는 그대로입니다.')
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
        notify('설정을 저장했습니다.')
      }
      if (mode === 'activate') {
        accept(await client.request<Character>(handlePath + '/activate', post()))
        notify('이 워크스페이스의 활성 캐릭터로 지정했습니다.')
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
        if (sampleId.current === token) setSampleState('재생이 끝났습니다.')
      },
      () => {
        if (sampleId.current === token) {
          setSampleState('재생하지 못했습니다. 화자 목록과 음성 연결을 확인하고 다시 들어 보세요.')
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
  return (
    <section className="aibo-studio" aria-label="캐릭터 제작소">
      <header>
        <h1>캐릭터 제작소</h1>
        <div className="studio-row">
          <button disabled={!!busy || reading} onClick={reload}>
            <RefreshCw size={14} />
            새로고침
          </button>
          {canEdit && pickModelFolder && (
            <button disabled={!!busy} onClick={readFolder}>
              <FolderOpen size={14} /> Live2D 폴더 가져오기
            </button>
          )}
          {canEdit && (
            <button disabled={!!busy} onClick={() => chooser.current?.click()}>
              <Upload size={14} />
              ZIP 등록
            </button>
          )}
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
        <div className="studio-mounts" role="group" aria-label="가져올 모델 선택">
          <strong>가져올 모델 선택</strong>
          {local.found.map((model) => (
            <button
              key={model.file}
              disabled={!!busy}
              title={model.file}
              onClick={() =>
                void run('모델 가져오는 중', () => importModel(local.directory, model.file))
              }
            >
              {model.name} · 표정 {model.expressions} · 모션 {model.motions}
            </button>
          ))}
          {local.skipped > 0 && <small>읽을 수 없는 모델 {local.skipped}개를 제외했습니다.</small>}
          <button disabled={!!busy} onClick={() => offer(undefined)}>
            취소
          </button>
        </div>
      )}
      <nav aria-label="등록된 캐릭터">
        {rows.map((c) => (
          <button key={c.id} aria-pressed={id === c.id} disabled={!!busy} onClick={() => pick(c)}>
            {c.manifest.displayName}
            {rows.some((r) => r.id !== c.id && r.manifest.displayName === c.manifest.displayName) && (
              <small>{c.manifest.handle}</small>
            )}
            {invalid.has(c.manifest.handle) && <small>파일 확인</small>}
            {c.active && (
              <small>
                <Check size={12} />
                활성
              </small>
            )}
            {drafts.get(c.id)?.manifest !== drafts.get(c.id)?.base && <small>편집 중</small>}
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
            <UserPlus size={14} />새 캐릭터
          </button>
        )}
      </nav>
      {available.length > 0 && (
        <div className="studio-mounts">
          <span>
            <FolderOpen size={15} />
            연결 가능한 폴더
          </span>
          {available.map((a) => (
            <button
              key={a.handle}
              disabled={!a.valid || disabled}
              onClick={() => register(post({ handle: a.handle }))}
            >
              {a.displayName}
              {a.valid ? <Plus size={14} /> : ' · 파일 확인'}
            </button>
          ))}
        </div>
      )}
      {hostError && <p>{hostError}</p>}
      {available.some((m) => !m.valid) && (
        <p>
          파일 확인이 필요한 폴더는 manifest.json, 모델 경로, 텍스처와 모션 파일을 확인한 뒤
          새로고침하세요.
        </p>
      )}
      {canEdit && (
        <details className="studio-guide" open={!loading && !m}>
          <summary>{m ? '다른 모델 설치 방법' : '첫 캐릭터 등록'}</summary>
          {pickModelFolder && (
            <p>
              사용 권한이 있는 모델의 .model3.json 파일이 놓인 폴더를 선택하세요. 아이보가 필요한 파일을
              복사하고 캐릭터 설정을 만듭니다. 원본 폴더는 그대로 유지됩니다.
            </p>
          )}
          <p>
            아이보용 ZIP은 맨 위에 manifest.json을 두고 모델 정의, .moc3, 텍스처와 연결 파일을 함께
            넣으세요. ZIP은 최대 32MB입니다.
          </p>
          {pickModelFolder ? (
            <p>
              런타임 파일은 아이보 설정에서 캐릭터 폴더를 열고 <code>runtime</code>에 따로 설치하세요.
            </p>
          ) : (
            <>
              <p>
                폴더로 연결하려면 서버의 캐릭터 경로 <code>/data/characters/&lt;handle&gt;/</code> 아래에
                같은 파일을 두고 새로고침하세요. 폴더 이름은 manifest.json의 handle과 같아야 합니다.
              </p>
              <p>
                관리자가 <code>/data/characters/runtime/</code>에 pixi.min.js, live2dcubismcore.min.js,
                pixi-live2d-display-cubism4.min.js를 별도로 설치합니다. ZIP에 실행 파일이나 스크립트를
                넣지 마세요.
              </p>
            </>
          )}
        </details>
      )}
      {(busy || loading || notice || error) && (
        <div className="studio-feedback">
          {(busy || loading || notice) && (
            <span role="status">
              {(busy || loading) && <LoaderCircle size={14} />}
              {busy || (loading ? '불러오는 중' : notice)}
            </span>
          )}
          {error && <span role="alert">{error}</span>}
        </div>
      )}
      {!canEdit && <p>워크스페이스 소유자가 설정을 변경할 수 있습니다.</p>}
      {canEdit && voiceSetup}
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
                : (m.displayName || '이름 미정') + ' · ' + emotions[emotion]}
            </p>
            {catalog && (
              <p>
                표정 {pair.expression} · 모션 {pair.motion}
                {(!catalog.expressions.includes(pair.expression) ||
                  !catalog.motions.includes(pair.motion)) &&
                  ' · 모델에 없는 이름은 재생을 확인할 수 없습니다.'}
              </p>
            )}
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
              <div className="studio-compatibility">
                <p>Live2D · 텍스처 {catalog.textures}개 · 참조 파일 확인</p>
                {!!catalog.missingRuntime.length && (
                  <p>런타임 설치 필요 · {catalog.missingRuntime.join(', ')}</p>
                )}
              </div>
            )}
            {check?.error && <p role="alert">{check.error}</p>}
          </aside>
          <div className="studio-fields">
            {creating && (
              <div className="studio-creating">
                {rows.length > 1 ? (
                  <label>
                    새 캐릭터의 모델
                    <select
                      aria-label="새 캐릭터의 모델"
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
                    이름과 목소리는 유지됩니다. 표정과 모션은 모델마다 따로 편집할 수 있습니다.
                  </label>
                ) : (
                  <p>{current.manifest.displayName} 모델로 새 캐릭터를 만듭니다.</p>
                )}
              </div>
            )}
            {canEdit && (
              <fieldset disabled={disabled} className="studio-agent">
                <legend>
                  <Sparkles size={15} />
                  에이전트와 만들기
                </legend>
                <label>
                  원하는 성격과 말투
                  <textarea
                    ref={description}
                    aria-label="원하는 성격과 말투"
                    rows={3}
                    maxLength={1600}
                    value={brief}
                    onChange={(e) => patch({ brief: e.target.value })}
                    placeholder="어떤 일을 함께하고, 어떻게 이야기하면 좋을까요?"
                  />
                </label>
                <div className="studio-row">
                  <button disabled={!brief.trim() || !catalog} onClick={generate}>
                    <Sparkles size={14} />
                    {draft?.before ? '초안 다시 만들기' : '초안 만들기'}
                  </button>
                  {draft?.before && (
                    <button
                      onClick={() => {
                        patch({ ...draft.before!, before: undefined, keptMap: false })
                        preview('neutral', true)
                      }}
                    >
                      요청 전으로
                    </button>
                  )}
                </div>
                <p>
                  {draft?.keptMap
                    ? '제안한 표정이나 모션이 이 모델에 없어 기존 감정 설정을 유지했습니다. 아래에서 직접 고를 수 있습니다.'
                    : draft?.before
                      ? '초안을 검토하세요. 이름과 말투, 감정 설정을 고치거나 새 캐릭터로 저장할 수 있습니다.'
                      : '입력한 요청과 표정·모션 이름을 연결된 에이전트에 보냅니다. 저장 전까지 현재 캐릭터는 유지됩니다.'}
                </p>
              </fieldset>
            )}
            <fieldset disabled={disabled}>
              <legend>이름과 성격</legend>
              <label>
                표시 이름
                <input
                  ref={heading}
                  value={m.displayName}
                  maxLength={200}
                  onChange={(e) => edit({ displayName: e.target.value })}
                />
              </label>
              <label>
                대화할 때 지킬 기준
                <textarea
                  aria-label="대화할 때 지킬 기준"
                  rows={4}
                  value={persona}
                  onChange={(e) =>
                    edit({ personaPrompt: e.target.value + (style ? styleMarker + style : '') })
                  }
                />
              </label>
              <label>
                말투
                <textarea
                  aria-label="말투"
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
            <fieldset disabled={disabled}>
              <legend>
                <Mic2 size={15} />
                목소리
              </legend>
              <p>
                {healthFailed
                  ? '화자 목록을 읽지 못했습니다. 연결을 확인하고 다시 불러오세요.'
                  : !health
                    ? '화자를 확인하고 있습니다.'
                    : !health.ready
                      ? '음성 서비스가 준비되지 않았습니다. 음성 없이도 대화와 표정 설정을 사용할 수 있습니다.'
                      : !health.voices.length
                        ? '선택할 수 있는 화자가 없습니다. 음성 모델을 준비하고 목록을 새로고침하세요.'
                        : !installed
                          ? '설정한 화자가 설치 목록에 없습니다. 사용 가능한 화자를 선택하세요.'
                          : '설치된 화자를 사용합니다.'}
              </p>
              {canEdit && (
                <button
                  disabled={reading}
                  onClick={() => {
                    stopSample()
                    void readVoices()
                  }}
                >
                  <RefreshCw size={14} />
                  화자 목록 새로고침
                </button>
              )}
              <label>
                화자
                <select
                  ref={speaker}
                  aria-label="화자"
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
                    <option value={m.voice.voiceId}>{m.voice.voiceId} · 패키지 설정</option>
                  )}
                  {health?.voices.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <p>
                패키지의 화자 이름만으로는 음성이 설치되지 않습니다. 직접 준비한 음성은 사용 권한을
                확인하세요.
              </p>
              {(['speed', 'pitch'] as const).map((key) => (
                <label key={key}>
                  {key === 'speed' ? '속도' : '음높이'} · {m.voice[key]}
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
              <label>
                샘플 문장
                <input
                  value={line}
                  placeholder="미리 듣고 싶은 문장을 입력하세요"
                  maxLength={512}
                  onChange={(e) => {
                    stopSample()
                    patch({ line: e.target.value })
                  }}
                />
              </label>
              {canEdit && <p>샘플 문장은 미리보기에만 사용합니다.</p>}
              <button
                disabled={!speech.playing && (!line.trim() || !health?.ready || !installed || reading)}
                onClick={sample}
              >
                {speech.playing ? <Square size={14} /> : <Play size={14} />}
                {speech.playing ? '멈추기' : '들어보기'}
              </button>
              <p role="status">
                {speech.playing
                  ? speech.frame
                    ? '재생 중 · ' + speech.caption
                    : '음성을 준비하고 있습니다…'
                  : sampleState ||
                    (installed && !line.trim() ? '샘플 문장을 입력하면 들어볼 수 있습니다.' : '')}
              </p>
            </fieldset>
            {canEdit && (
              <footer>
                {dirty && (
                  <p>
                    {!valid
                      ? '이름과 감정별 설정, 성격 길이를 확인하세요.'
                      : creating
                        ? '저장한 캐릭터는 목록에서 선택하고 활성화할 수 있습니다.'
                        : '변경 저장 시 ' +
                          current.manifest.displayName +
                          ' 설정이 바뀝니다. 다른 이름으로 새 캐릭터를 저장하면 같은 모델을 공유합니다.'}
                  </p>
                )}
                {dirty &&
                  valid &&
                  catalog &&
                  !canCreate &&
                  rows.some((c) => c.manifest.displayName === m.displayName.trim()) && (
                    <p>새 캐릭터에는 등록된 이름과 다른 이름을 사용하세요.</p>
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
                    {creating ? '새 캐릭터 취소' : '편집 되돌리기'}
                  </button>
                )}
                {!creating && (
                  <button disabled={!!busy || !dirty || !editable} onClick={() => save('edit')}>
                    변경 저장
                  </button>
                )}
                <button
                  disabled={!!busy || !canCreate}
                  className={canCreate ? 'studio-apply' : ''}
                  onClick={() => save('create')}
                >
                  <UserPlus size={15} />새 캐릭터로 저장
                </button>
                {!creating && (
                  <button
                    disabled={!!busy || current.active || !editable}
                    className={dirty ? '' : 'studio-apply'}
                    onClick={() => save('activate')}
                  >
                    <Check size={15} />
                    {current.active
                      ? '활성 캐릭터'
                      : dirty
                        ? '저장 후 활성 캐릭터로 지정'
                        : '활성 캐릭터로 지정'}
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
