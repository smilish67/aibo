import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronRight,
  FolderOpen,
  LoaderCircle,
  Mic2,
  Play,
  Plus,
  Square,
  Upload
} from 'lucide-react'
import { Emotion, type AiboClient, type CharacterManifest } from '@aibo/protocol'
import { Portrait, type Character } from './portrait.tsx'
import { post, workspacePath, RequestError } from './transport.ts'
import { useSpeech } from './speech.ts'
import './studio.css'

type Mount = { handle: string; displayName: string; valid: boolean }
type Health = { ready: boolean; voices: string[] }
const emotions = {
  neutral: '평소',
  thinking: '생각 중',
  alert: '알림',
  happy: '기쁨',
  apologetic: '미안함'
}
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
    const unsubscribe = client.subscribe((evt) => {
      if (evt.type === 'character:active' || evt.type === 'ws:ready') void read()
    })
    return () => {
      disposed = true
      unsubscribe()
    }
  }, [client, workspaceId])
  return active
}

export function CharacterStudio({
  client,
  workspaceId,
  canEdit = true
}: {
  client: AiboClient
  workspaceId: string
  canEdit?: boolean
}) {
  const [characters, setRows] = useState<Character[]>([])
  const [mounts, setMounts] = useState<Mount[]>([])
  const [current, select] = useState<Character | null>(null)
  const [emotion, setEmotion] = useState<Emotion>('neutral')
  const [health, setHealth] = useState<Health>({ ready: false, voices: [] })
  const [line, setLine] = useState('준비됐어요. 어디부터 같이 볼까요?')
  const [busy, setBusy] = useState(false)
  const [notice, notify] = useState('')
  const [dirty, setDirty] = useState(false)
  const chooser = useRef<HTMLInputElement>(null)
  const speech = useSpeech(workspaceId)
  const api = workspacePath(workspaceId) + '/characters'
  const info = useCallback(async () => {
    const [rows, host, voice] = await Promise.all([
      client.request<Character[]>(api),
      canEdit ? client.request<Mount[]>(api + '/mounts').catch(() => []) : Promise.resolve([]),
      client
        .request<Health>(workspacePath(workspaceId) + '/voice/health')
        .catch(() => ({ ready: false, voices: [] }))
    ])
    setRows(rows)
    setMounts(host.filter((m) => !rows.some((r) => r.manifest.handle === m.handle)))
    setHealth(voice)
    return rows
  }, [api, workspaceId, client, canEdit])
  useEffect(() => {
    let gone = false
    select(null)
    setDirty(false)
    void info()
      .then((rows) => {
        if (!gone) select(rows.find((r) => r.active) ?? rows[0] ?? null)
      })
      .catch(() => notify('캐릭터를 불러오지 못했습니다.'))
    const off = client.subscribe((e) => {
      if (e.type === 'character:active' || e.type === 'ws:ready')
        void info()
          .then((rows) => {
            if (!gone)
              select((c) =>
                c ? { ...c, active: !!rows.find((r) => r.id === c.id)?.active } : (rows[0] ?? null)
              )
          })
          .catch(() => {})
    })
    return () => {
      gone = true
      off()
    }
  }, [info, client])
  const pick = (c: Character) => {
    speech.stop()
    select(c)
    setDirty(false)
    setEmotion('neutral')
    notify('')
  }
  function edit(change: Partial<CharacterManifest>) {
    if (current) {
      setDirty(true)
      select({ ...current, manifest: { ...current.manifest, ...change } })
    }
  }
  const m = current?.manifest
  const handlePath = api + '/' + m?.handle
  async function action(task: () => Promise<Character>, ok: string) {
    setBusy(true)
    notify('')
    try {
      const saved = await task()
      pick(saved)
      notify(ok)
      await info()
    } catch (e) {
      notify(
        e instanceof RequestError && e.code === 'mount_exists'
          ? '이미 등록된 폴더입니다. 다른 핸들을 선택하세요.'
          : '처리하지 못했습니다. 마운트 파일과 권한, 입력값을 확인하세요.'
      )
    } finally {
      setBusy(false)
    }
  }
  const register = (input: RequestInit) =>
    action(() => client.request<Character>(api, input), '등록했습니다. 설정을 확인하고 활성화하세요.')
  const save = (activate: boolean) =>
    action(
      async () => {
        let updated = current!
        if (dirty)
          updated = await client.request<Character>(handlePath, {
            method: 'PUT',
            body: JSON.stringify(m)
          })
        return activate ? client.request<Character>(handlePath + '/activate', post()) : updated
      },
      activate ? '이 작업공간의 모든 기기에 적용했습니다.' : '설정을 저장했습니다.'
    )
  function sample() {
    if (speech.playing) {
      speech.stop()
      return
    }
    if (!m) return
    notify('')
    void speech
      .speak({ handle: m.handle, text: line, emotion, voice: m.voice })
      .catch(() => notify('음성 워커를 확인하세요. 설정과 표정 미리보기는 계속 사용할 수 있습니다.'))
  }
  const noEdit = !canEdit || busy
  return (
    <section className="aibo-studio" aria-label="캐릭터 제작소">
      <header>
        <div>
          <h1>캐릭터 제작소</h1>
          <p>이 작업공간에서 함께할 동료와 말투를 정하세요.</p>
        </div>
        {canEdit && (
          <button disabled={busy} onClick={() => chooser.current?.click()}>
            <Upload size={15} />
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
            const form = new FormData()
            form.set('file', file)
            void register({ method: 'POST', body: form })
            e.target.value = ''
          }}
        />
      </header>
      <nav aria-label="등록된 캐릭터">
        {characters.map((c) => (
          <button
            key={c.id}
            aria-pressed={current?.id === c.id}
            disabled={busy}
            onClick={() => {
              if (!dirty || window.confirm('저장하지 않은 설정을 버릴까요?')) pick(c)
            }}
          >
            {c.manifest.displayName}
            {c.active && (
              <small>
                <Check size={12} />
                활성
              </small>
            )}
          </button>
        ))}
      </nav>
      {mounts.length > 0 && (
        <div className="studio-mounts">
          <span>
            <FolderOpen size={16} /> 연결 가능한 폴더
          </span>
          {mounts.map((a) => (
            <button
              key={a.handle}
              disabled={!a.valid || noEdit}
              onClick={() => void register(post({ handle: a.handle }))}
            >
              {a.displayName}
              {a.valid ? <Plus size={14} /> : ' · 파일 확인'}
            </button>
          ))}
        </div>
      )}
      <div role="status">
        {busy ? <LoaderCircle size={14} /> : null}
        {notice}
      </div>
      {current && m ? (
        <div className="studio-editor">
          <aside>
            <Portrait
              workspaceId={workspaceId}
              className="studio-preview"
              studioPreview
              character={current}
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
            <p>{speech.playing ? speech.caption || line : m.displayName + ' · ' + emotions[emotion]}</p>
            <div className="studio-emotes">
              {Emotion.options.map((key) => (
                <button key={key} aria-pressed={emotion === key} onClick={() => setEmotion(key)}>
                  {emotions[key]}
                </button>
              ))}
            </div>
          </aside>
          <div className="studio-fields">
            <fieldset disabled={noEdit}>
              <legend>이름과 성격</legend>
              <label>
                표시 이름
                <input
                  value={m.displayName}
                  maxLength={200}
                  onChange={(e) => edit({ displayName: e.target.value })}
                />
              </label>
              <label>
                대화할 때 지킬 기준
                <textarea
                  rows={4}
                  value={m.personaPrompt}
                  onChange={(e) => edit({ personaPrompt: e.target.value })}
                />
              </label>
            </fieldset>
            <fieldset disabled={noEdit}>
              <legend>목소리</legend>
              <label>
                화자
                <input
                  value={m.voice.voiceId}
                  list="speaker-ids"
                  onChange={(e) => edit({ voice: { ...m.voice, voiceId: e.target.value } })}
                />
              </label>
              <datalist id="speaker-ids">
                {health.voices.map((id) => (
                  <option key={id} value={id} />
                ))}
              </datalist>
              {(['speed', 'pitch'] as const).map((key) => (
                <label key={key}>
                  {key === 'speed' ? '속도' : '음높이'} · {m.voice[key]}
                  <input
                    type="range"
                    min={key === 'speed' ? 0.5 : -12}
                    max={key === 'speed' ? 2 : 12}
                    step={key === 'speed' ? 0.05 : 1}
                    value={m.voice[key]}
                    onChange={(e) => edit({ voice: { ...m.voice, [key]: Number(e.target.value) } })}
                  />
                </label>
              ))}
              <label>
                샘플 문장
                <input value={line} maxLength={512} onChange={(e) => setLine(e.target.value)} />
              </label>
              <button disabled={!line.trim()} onClick={sample}>
                {speech.playing ? <Square size={14} /> : <Play size={14} />}{' '}
                {speech.playing ? '멈추기' : '들어보기'}
              </button>
              {!health.ready && (
                <p>
                  <Mic2 size={14} /> 음성이 준비되지 않았습니다. 표정은 미리 볼 수 있어요.
                </p>
              )}
            </fieldset>
            <fieldset disabled={noEdit}>
              <legend>감정별 표정과 모션</legend>
              {Emotion.options.map((key) => {
                const pair = m.emotionMap[key] ?? m.emotionMap.neutral
                return (
                  <div key={key} className="studio-map">
                    <button onClick={() => setEmotion(key)}>
                      {emotions[key]}
                      <ChevronRight size={12} />
                    </button>
                    {(['expression', 'motion'] as const).map((k) => (
                      <input
                        key={k}
                        aria-label={emotions[key] + (k === 'motion' ? ' 모션' : ' 표정')}
                        value={pair[k]}
                        onFocus={() => setEmotion(key)}
                        onChange={(e) =>
                          edit({
                            emotionMap: { ...m.emotionMap, [key]: { ...pair, [k]: e.target.value } }
                          })
                        }
                      />
                    ))}
                  </div>
                )
              })}
            </fieldset>
            <footer>
              {canEdit ? (
                <>
                  <button disabled={busy || !dirty} onClick={() => void save(false)}>
                    변경 저장
                  </button>
                  <button
                    disabled={busy || (current.active && !dirty)}
                    className="studio-apply"
                    onClick={() => void save(true)}
                  >
                    <Check size={16} />
                    {current.active ? '활성 캐릭터' : '활성 캐릭터로 지정'}
                  </button>
                </>
              ) : (
                <span>작업공간 소유자가 설정을 변경할 수 있습니다.</span>
              )}
            </footer>
          </div>
        </div>
      ) : (
        <div className="studio-empty">
          <FolderOpen size={28} />
          <h2>첫 캐릭터 등록</h2>
          <p>캐릭터 폴더를 연결하거나 manifest.json과 모델 파일이 담긴 ZIP을 올리세요.</p>
          <code>/data/characters/&lt;handle&gt;/</code>
        </div>
      )}
    </section>
  )
}
