import { useEffect, useState } from 'react'
import {
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  AudioLines,
  BookHeart,
  Brush,
  Check,
  Download,
  FolderOpen,
  Mic,
  PencilLine,
  Play,
  Plus,
  RotateCcw,
  Save,
  Square,
  Trash2,
  UserRound
} from 'lucide-react'
import { Badge, Stage, type Model } from '../character/Character'
import { errorText, ipc, Modal, useAction, useDesk } from '../app'
import { Switch } from '../settings/Settings'
import { useVoices } from '../voice'
import { soulDescription } from '../../../shared/bot-soul'
import { parseBotMemoryFacts } from '../../../shared/bot-memory-lines'
import {
  furColors,
  moods,
  profileSchema,
  scarves,
  templates,
  type Asset,
  type Character,
  type Mood,
  type Outfit,
  type Profile,
  type Voice
} from '../../../shared/domain'
import './studio.css'

const tabs = [
  ['look', '모습', Brush],
  ['profile', '성격과 도구', UserRound],
  ['voice', '목소리', AudioLines],
  ['memory', '기억', BookHeart]
] as const
type Tab = (typeof tabs)[number][0]
const looks = { fox: '여우', rabbit: '토끼', bear: '곰', cat: '고양이' }
const outfits = { kerchief: '스카프', bow: '리본', hood: '후드', plain: '기본' }
const scenes = { study: '노을', garden: '숲', night: '밤', paper: '아침' }
import { agentTools as skills } from '../../../shared/guide'
const emotes: Record<Mood, string> = {
  idle: '기본',
  wave: '인사',
  happy: '기쁨',
  think: '고민',
  sleep: '졸림',
  speak: '말하기',
  focus: '집중',
  surprise: '놀람',
  celebrate: '축하',
  listen: '듣기',
  sad: '속상함'
}
const kinds = { image: '이미지', sprite: '스프라이트', live2d: 'Live2D', vrm: 'VRM' }
type Change = (patch: Partial<Profile>) => void
function uniqueName(base: string, characters: Character[]) {
  let name = base,
    index = 1
  while (characters.some((p) => p.name.toLowerCase() === name.toLowerCase()))
    name = base.slice(0, 26) + ' ' + ++index
  return name
}
function ColorChoice({
  value,
  set,
  colors,
  label
}: {
  value: string
  set: (value: string) => void
  colors: string[]
  label: string
}) {
  return (
    <div className="color-palette">
      {colors.map((c) => (
        <button
          aria-label={label + ' ' + c}
          title={c}
          style={{ background: c }}
          className="color-choice"
          key={c}
          onClick={() => set(c)}
          aria-pressed={c === value}
        >
          {c === value && <Check size={15} />}
        </button>
      ))}
      <label title="직접 색 선택">
        <Plus size={16} />
        <input
          type="color"
          aria-label={label + ' 직접 선택'}
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      </label>
    </div>
  )
}
function Slider({
  value,
  set,
  min,
  max,
  step,
  label,
  percent
}: {
  value: number
  set: (n: number) => void
  min: number
  max: number
  step: number
  label: string
  percent?: boolean
}) {
  return (
    <label className="range-setting">
      <span>{label}</span>
      <input
        aria-label={label}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => set(+e.target.value)}
      />
      <output>{percent ? Math.round(value * 100) + '%' : value.toFixed(step === 1 ? 0 : 2)}</output>
    </label>
  )
}
function Choices<T extends string>({
  items,
  value,
  choose
}: {
  items: Record<T, string>
  value: T
  choose: (v: T) => void
}) {
  return (
    <div className="segment">
      {(Object.keys(items) as T[]).map((key) => (
        <button key={key} aria-pressed={value === key} onClick={() => choose(key)}>
          {items[key]}
        </button>
      ))}
    </div>
  )
}
function Look({
  model,
  assets,
  change,
  mood,
  pick,
  reload
}: {
  model: Model
  assets: Asset[]
  change: Change
  mood: Mood
  pick: (sheet: boolean) => void
  reload: () => void
}) {
  const { state, open, run, go, notify } = useDesk()
  const [runtime, setRuntime] = useState(false)
  const look = model.outfit
  const dress = (o: Partial<Outfit>) => change({ outfit: { ...look, ...o } })
  const useAsset = (key: string | null) => change({ assetId: key, bindings: {}, zoom: 1, rise: 0 })
  const selected = model.asset
  const map = (type: 'expression' | 'motion', value: string) =>
    change({
      bindings: {
        ...model.bindings,
        [mood]: { ...model.bindings[mood], [type]: value || undefined }
      }
    })
  return (
    <div className="studio-fields">
      <div className="field">
        <div className="between">
          <label htmlFor="asset">캐릭터 외형</label>
          <button className="link-button" onClick={() => pick(false)}>
            <ArrowUpFromLine size={14} />내 파일 가져오기
          </button>
        </div>
        <div className="row">
          <select
            id="asset"
            className="grow"
            value={model.assetId ?? ''}
            onChange={(e) => useAsset(e.target.value || null)}
          >
            <option value="">기본 캐릭터 꾸미기</option>
            {assets.map((a) => (
              <option key={a.id} value={a.id}>
                {kinds[a.kind]} · {a.label}
              </option>
            ))}
          </select>
          {selected && (
            <button
              className="icon-button"
              title="사용하지 않는 모습 삭제"
              onClick={() =>
                open({
                  type: 'confirm',
                  title: '보관한 모습을 지울까요?',
                  body: '캐릭터가 이미 사용 중인 외형은 지울 수 없어요. 원본 파일은 유지됩니다.',
                  danger: true,
                  accept: '모습 삭제',
                  onConfirm: async () => {
                    await ipc('asset:remove', { id: selected.id })
                    useAsset(null)
                    reload()
                  }
                })
              }
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
        <p className="hint">
          PNG, WebP, GIF, JPG, VRM, Live2D model3.json, pet.json 및 ZIP, .aibo 파일을 받아요.
        </p>
      </div>
      {!selected && (
        <>
          <div className="field">
            동물
            <Choices items={looks} value={look.animal} choose={(animal) => dress({ animal })} />
          </div>
          <div className="field">
            털색
            <ColorChoice
              value={look.fur}
              colors={furColors}
              label="털색"
              set={(fur) => dress({ fur })}
            />
          </div>
          <div className="field">
            <div className="between">
              옷과 장식
              <div className="row">
                <span className="hint">안경</span>
                <Switch
                  label="안경"
                  checked={look.glasses}
                  onChange={(glasses) => dress({ glasses })}
                />
              </div>
            </div>
            <Choices
              items={outfits}
              value={look.accessory}
              choose={(accessory) => dress({ accessory })}
            />
          </div>
          {look.accessory !== 'plain' && (
            <div className="field">
              장식 색
              <ColorChoice
                value={look.scarf}
                colors={scarves}
                label="장식 색"
                set={(scarf) => dress({ scarf })}
              />
            </div>
          )}
        </>
      )}
      <div className="field">
        창밖 풍경
        <Choices items={scenes} value={look.scene} choose={(scene) => dress({ scene })} />
      </div>
      <div className="studio-sliders">
        <Slider
          label="크기"
          min={0.5}
          max={3}
          step={0.05}
          value={model.zoom}
          set={(zoom) => change({ zoom })}
          percent
        />
        <Slider
          label="높이"
          min={-75}
          max={75}
          step={1}
          value={model.rise}
          set={(rise) => change({ rise })}
        />
      </div>
      {!!selected && (!!selected.expressions.length || !!selected.motions.length) && (
        <div className="field">
          <b>{emotes[mood]}에 연결할 동작</b>
          <p className="hint">미리 보기 아래에서 상황을 선택한 뒤 이 모델의 동작을 지정하세요.</p>
          {(['motion', 'expression'] as const).map((type) => {
            const choices = type === 'motion' ? selected.motions : selected.expressions
            if (!choices.length) return null
            return (
              <label key={type}>
                {type === 'motion' ? '움직임' : '표정'}
                <select
                  aria-label={'연결할 ' + type}
                  value={model.bindings[mood]?.[type] ?? ''}
                  onChange={(e) => map(type, e.target.value)}
                >
                  <option value="">자동 선택</option>
                  {choices.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
            )
          })}
        </div>
      )}
      <details
        className="studio-more"
        open={(selected?.kind === 'live2d' && !state.core) || runtime}
        onToggle={(e) => setRuntime(e.currentTarget.open)}
      >
        <summary>Live2D와 스프라이트</summary>
        <p className="hint">
          기기에서 사용할 권한이 있는 Cubism Core 5.1.0과 pixi-live2d-display 0.4.0의 Cubism 4
          어댑터를 함께 선택하세요. 두 파일의 SHA-256을 검사해요. 캐릭터와 실행 파일은 각 라이선스를
          따릅니다.
        </p>
        <p className="hint">live2dcubismcore.min.js · cubism4.min.js</p>
        <div className="row wrap">
          <button
            className="subtle"
            onClick={() =>
              run(async () => {
                if (await ipc('asset:runtime')) notify('검증된 실행 파일을 등록했어요.')
              })
            }
          >
            <FolderOpen size={15} />
            {state.core ? '실행 파일 다시 연결' : '실행 파일 2개 선택'}
          </button>
          <button
            className="link-button"
            onClick={() =>
              go('browser', {
                url: 'https://github.com/smilish67/aibo/blob/aibo/docs/characters.md'
              })
            }
          >
            설치 안내
          </button>
        </div>
        <p className="hint">
          동작별 격자를 지정한 pet.json을 열거나, 투명한 여백으로 나뉜 PNG와 WebP 시트에서 한 동작을
          감지할 수 있어요.
        </p>
        <button className="subtle" onClick={() => pick(true)}>
          스프라이트 시트 불러오기
        </button>
      </details>
    </div>
  )
}
function Identity({ p, change }: { p: Profile; change: Change }) {
  const { go, state } = useDesk()
  return (
    <div className="studio-fields">
      <div className="fields">
        <label>
          이름
          <input maxLength={32} value={p.name} onChange={(e) => change({ name: e.target.value })} />
        </label>
        <label>
          역할
          <input maxLength={44} value={p.role} onChange={(e) => change({ role: e.target.value })} />
        </label>
      </div>
      <label className="field">
        첫인사
        <input
          value={p.greeting}
          onChange={(e) => change({ greeting: e.target.value })}
          maxLength={220}
        />
      </label>
      <label className="field">
        성격과 말투
        <textarea
          rows={5}
          maxLength={4000}
          value={p.soul}
          onChange={(e) => change({ soul: e.target.value })}
          placeholder="어떤 스타일로 이야기하고 무슨 일을 잘하면 좋을까요?"
        />
      </label>
      <div className="field">
        <div className="between">
          <label htmlFor="provider">대화 모델</label>
          <button className="link-button" onClick={() => go('settings', { tab: 'providers' })}>
            모델 연결
          </button>
        </div>
        <select
          id="provider"
          value={p.providerId}
          onChange={(e) => change({ providerId: e.target.value })}
        >
          <option value="local">기본 도우미 · 기기 명령</option>
          {state.providers.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name} · {m.model || m.cli}
            </option>
          ))}
        </select>
        <p className="hint">
          {p.providerId === 'local'
            ? '일정, 계산, 발췌, 체크리스트를 처리해요. 자유 대화와 성격에 맞춘 작문은 모델을 연결하면 사용할 수 있어요.'
            : '모델을 변경해 저장하면 새 대화가 시작됩니다. 최근 메시지, 캐릭터 설정과 승인한 기억을 모델에 전달합니다.'}
        </p>
      </div>
      <div className="field">
        기본 도우미의 협업 역할
        <Choices
          value={p.specialty}
          items={{ partner: '정리', planner: '계획', writer: '초안', reviewer: '검토' }}
          choose={(specialty) => change({ specialty })}
        />
      </div>
      <div className="field">
        사용할 도구
        <div className="studio-tools">
          {(Object.keys(skills) as Profile['tools']).map((t) => (
            <label key={t}>
              <input
                type="checkbox"
                checked={p.tools.includes(t)}
                onChange={(e) =>
                  change({
                    tools: e.target.checked ? [...p.tools, t] : p.tools.filter((v) => v !== t)
                  })
                }
              />
              {skills[t]}
            </label>
          ))}
        </div>
        <p className="hint">
          이 캐릭터가 사용할 아이보 기능이에요. 별도로 연결한 외부 프로그램의 OS 권한은 바뀌지
          않아요.
        </p>
      </div>
    </div>
  )
}

function Sound({ model, change }: { model: Model; change: Change }) {
  const { speak, stop, speaking, go } = useDesk()
  const choices = useVoices()
  const v = model.voice
  const sample =
    v.engine === 'amadeus'
      ? v.language.startsWith('ja')
        ? '今日は何から始めましょうか。'
        : 'Where should we start today?'
      : model.greeting || '오늘은 어떤 이야기를 들려줄 건가요?'
  const [line, set] = useState(sample)
  useEffect(() => set(sample), [sample])
  const update = (values: Partial<Voice>) => change({ voice: { ...v, ...values } })
  const current = choices.findIndex((item) => item.id === v.voice && item.engine === v.engine)
  return (
    <div className="studio-fields">
      <div className="between">
        <b>답변 자동 읽기</b>
        <Switch
          label="답변 자동 읽기"
          checked={v.enabled}
          onChange={(enabled) => update({ enabled })}
        />
      </div>
      <label className="field">
        목소리
        <select
          value={current}
          onChange={(e) => {
            const item = choices[+e.target.value]
            update({
              voice: item?.id ?? '',
              language: item?.lang ?? 'ko-KR',
              engine: item?.engine ?? 'system'
            })
          }}
        >
          <option value={-1}>한국어 · 기기 기본값</option>
          {choices.map((c, i) => (
            <option key={c.id + i} value={i}>
              {c.label} · {c.lang}
            </option>
          ))}
        </select>
      </label>
      <p className="hint">
        {v.engine === 'amadeus'
          ? '화면에는 원래 답을 남기고 모델이 만든 짧은 음성 문장을 읽어요. 언어가 맞지 않거나 음성 문장이 없으면 읽기를 건너뛰어요.'
          : '이 컴퓨터에 설치된 목소리를 사용해요. 운영체제의 언어 설정에서 다른 음성을 추가할 수 있어요.'}
      </p>
      <div className="studio-sliders">
        <Slider
          value={v.rate}
          set={(rate) => update({ rate })}
          label="속도"
          min={0.5}
          max={1.7}
          step={0.05}
        />
        <Slider
          value={v.pitch}
          set={(pitch) => update({ pitch })}
          label="높낮이"
          min={0.5}
          max={1.6}
          step={0.05}
        />
        <Slider
          value={v.volume}
          set={(volume) => update({ volume })}
          label="음량"
          min={0}
          max={1}
          step={0.05}
          percent
        />
      </div>
      <label className="field">
        미리 들어볼 문장
        <textarea rows={3} maxLength={400} value={line} onChange={(e) => set(e.target.value)} />
      </label>
      <div className="between">
        <button
          className="subtle"
          disabled={!line.trim()}
          onClick={() => (speaking ? stop() : speak(line, v))}
        >
          {speaking ? (
            <>
              <Square size={14} />
              중단
            </>
          ) : (
            <>
              <Play size={14} />
              미리 듣기
            </>
          )}
        </button>
        <button className="link-button" onClick={() => go('settings', { tab: 'voice' })}>
          <Mic size={15} />
          마이크 설정
        </button>
      </div>
    </div>
  )
}
function Memory({ person }: { person?: Character }) {
  const { open, run, notify } = useDesk()
  const [text, set] = useState('')
  if (!person)
    return (
      <div className="empty">
        <BookHeart size={32} />
        캐릭터를 만든 뒤 기억을 추가할 수 있어요.
      </div>
    )
  const list = parseBotMemoryFacts(person.memory)
  const update = async (action: 'add' | 'forget' | 'edit', line?: number, value?: string) => {
    await ipc('character:memory', { id: person.id, rev: person.rev, action, line, value })
    notify('기억을 업데이트했어요.')
  }
  return (
    <div className="studio-fields">
      <div className="column">
        <h3>{person.name}의 기억</h3>
        <p className="hint">
          직접 저장하거나 대화 중 승인한 내용만 남아요. 기억 도구가 켜져 있으면 최근 50줄을 연결한
          모델에 전달합니다. 캐릭터를 내보낼 때는 모두 제외해요.
        </p>
      </div>
      <label className="field">
        기억할 내용
        <textarea
          rows={3}
          maxLength={480}
          value={text}
          onChange={(e) => set(e.target.value)}
          placeholder="예를 들면 ‘수요일에는 오후 3시 이후에만 통화해요.’"
        />
      </label>
      <div className="between">
        <span className="fine">{list.length}개 저장됨</span>
        <button
          className="subtle"
          disabled={!text.trim() || !person.tools.includes('memory')}
          onClick={() =>
            run(async () => {
              await update('add', undefined, text)
              set('')
            })
          }
        >
          <Plus size={15} />
          기억 추가
        </button>
      </div>
      {!person.tools.includes('memory') && (
        <p className="error-note">기억 도구가 꺼져 있어요. 성격과 도구에서 바꿀 수 있어요.</p>
      )}
      {list.map((f) => (
        <div className="memory-line" key={f.line}>
          <div className="grow">
            <p>{f.text}</p>
            <small className="fine">{f.date}</small>
          </div>
          <button
            className="icon-button"
            title="기억 수정"
            onClick={() =>
              open({
                type: 'text',
                title: '기억 수정',
                initial: f.text,
                onSave: (value) => update('edit', f.line, value)
              })
            }
          >
            <PencilLine size={15} />
          </button>
          <button
            className="icon-button"
            title="기억 삭제"
            onClick={() =>
              open({
                type: 'confirm',
                title: '이 기억을 지울까요?',
                body: f.text,
                danger: true,
                accept: '잊기',
                onConfirm: () => update('forget', f.line)
              })
            }
          >
            <Trash2 size={15} />
          </button>
        </div>
      ))}
    </div>
  )
}
function ExportPack({ p, done }: { p: Character; done: () => void }) {
  const { busy, act } = useAction()
  const [art, setArt] = useState(false)
  const [error, set] = useState('')
  const { notify } = useDesk()
  return (
    <Modal
      title={p.name + ' 내보내기'}
      onClose={done}
      actions={
        <>
          <button className="subtle" onClick={done}>
            취소
          </button>
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              act(async () => {
                try {
                  if (await ipc('asset:export', { id: p.id, art })) {
                    done()
                    notify('캐릭터 꾸러미를 저장했어요.')
                  }
                } catch (e) {
                  set(errorText(e))
                }
              })
            }
          >
            <Download size={15} />
            내보내기
          </button>
        </>
      }
    >
      <p>
        저장한 외형 설정, 이름, 첫인사, 성격, 도구 선택, 목소리의 높낮이와 속도를 .aibo 파일에
        담아요.
      </p>
      <p className="hint">
        대화 내역, 기억, 파일 보관함, 기기 음성 이름, 모델 연결과 실행 파일은 포함되지 않아요.
        성격과 첫인사에 개인정보를 적었는지 먼저 확인하세요.
      </p>
      {p.asset && (
        <label className="consent">
          <input type="checkbox" checked={art} onChange={(e) => setArt(e.target.checked)} />
          추가한 외형 파일({p.asset.label})을 배포할 권한이 있으며, 공유 파일에 포함합니다.
        </label>
      )}
      {error && <p className="error-note">{error}</p>}
    </Modal>
  )
}

type Draft = { base?: string; rev?: number; profile: Profile; tab: Tab; unsaved: boolean }
const pending = new Map<string, Draft>()
export default function Studio() {
  const { state, route, who, open, notify, activate, motion, speaking, level, stop } = useDesk()
  const preset = (index: number) => ({
    ...templates[index],
    name: uniqueName(templates[index].name, state.profiles)
  })
  const baseId = route.studioId ?? who.id
  const [draft, set] = useState<Draft>(() =>
    route.tab === 'new'
      ? { profile: preset(3), tab: 'profile', unsaved: true }
      : (pending.get(baseId) ?? {
          base: baseId,
          rev: (state.profiles.find((p) => p.id === baseId) ?? who).rev,
          profile: profileSchema.parse(state.profiles.find((p) => p.id === baseId) ?? who),
          tab: tabs.find((t) => t[0] === route.tab)?.[0] ?? 'look',
          unsaved: false
        })
  )
  const [assets, list] = useState<Asset[]>(
    state.profiles.flatMap((p) => (p.asset ? [p.asset] : []))
  )
  const [exporting, toggleExport] = useState(false)
  const [error, fail] = useState('')
  const [mood, pose] = useState<Mood>('idle')
  const [nonce, restart] = useState(0)
  const { busy, act } = useAction()
  const p = state.profiles.find((p) => p.id === draft.base)
  useEffect(() => {
    if (p && draft.rev !== p.rev && !draft.unsaved)
      set((d) => ({ ...d, profile: profileSchema.parse(p), rev: p.rev }))
  }, [p?.id, p?.rev, draft.unsaved])
  const profile = draft.profile
  const model: Model = { ...profile }
  model.asset =
    assets.find((a) => a.id === profile.assetId) ??
    (p?.asset?.id === profile.assetId ? p.asset : undefined)
  const reload = () => {
    void ipc<Asset[]>('asset:list')
      .then(list)
      .catch((e) => notify(errorText(e)))
  }
  useEffect(() => {
    reload()
    return stop
  }, [stop])
  useEffect(() => {
    if (draft.unsaved) pending.set(baseId, draft)
    else pending.delete(baseId)
  }, [draft, baseId])
  const change: Change = (patch) => {
    set((d) => ({ ...d, profile: { ...d.profile, ...patch }, unsaved: true }))
    fail('')
  }
  const move = (next: Draft) => {
    stop()
    pose('idle')
    set(next)
    fail('')
    pending.delete(baseId)
  }
  const switching = (job: () => void) => {
    if (!draft.unsaved) job()
    else
      open({
        type: 'confirm',
        title: '수정하던 내용을 내려놓을까요?',
        body: '저장하지 않은 변경은 사라져요.',
        accept: '계속',
        onConfirm: job
      })
  }
  const pick = (sheet = false) =>
    act(async () => {
      try {
        const result = await ipc<{ asset?: Asset; profile?: Profile } | null>('asset:import', {
          sheet
        })
        if (!result) return
        const { asset, profile: pack } = result
        if (asset) list((old) => [asset, ...old])
        if (pack) {
          switching(() =>
            move({
              tab: 'profile',
              unsaved: true,
              profile: { ...pack, name: uniqueName(pack.name, state.profiles) }
            })
          )
          notify('받은 캐릭터의 성격과 도구를 확인하고 저장해 주세요.')
        } else if (asset) {
          change({ assetId: asset.id, zoom: 1, rise: 0, bindings: {} })
          set((d) => ({ ...d, tab: 'look' }))
        }
      } catch (e) {
        fail(errorText(e))
      }
    })
  const save = () =>
    act(async () => {
      try {
        const parsed = profileSchema.safeParse(profile)
        if (!parsed.success) {
          fail('이름, 역할, 성격을 확인해 주세요. 이름에 @, /, <, > 기호를 쓸 수 없어요.')
          return
        }
        const c = await ipc<Character>('character:save', {
          id: p?.id,
          rev: draft.rev,
          profile: parsed.data
        })
        set({
          base: c.id,
          rev: c.rev,
          profile: profileSchema.parse(c),
          unsaved: false,
          tab: draft.tab
        })
        pending.delete(baseId)
        fail('')
        notify(c.name + (p ? '의 설정을 저장했어요.' : ' 캐릭터를 만들었어요.'), {
          label: '대화하기',
          do: () => void activate(c.id)
        })
      } catch (e) {
        fail(errorText(e))
      }
    })
  const choose = (c: Character) =>
    switching(() =>
      move({ base: c.id, rev: c.rev, profile: profileSchema.parse(c), tab: 'look', unsaved: false })
    )
  const archive = (c: Character) =>
    open({
      type: 'confirm',
      title: c.archived ? '캐릭터를 복원할까요?' : '캐릭터를 보관할까요?',
      body: '대화와 파일, 기억은 유지돼요. 보관한 캐릭터는 다시 꺼낼 수 있어요.',
      accept: c.archived ? '복원' : '보관',
      onConfirm: async () => {
        await ipc('character:archive', { id: c.id })
        const next = c.archived ? c : state.profiles.find((p) => !p.archived && p.id !== c.id)!
        move({
          base: next.id,
          rev: next.rev,
          profile: profileSchema.parse(next),
          tab: 'look',
          unsaved: false
        })
      }
    })
  const hidden = state.profiles.filter((p) => p.archived)
  return (
    <div className="studio">
      <div className="studio-top">
        <div className="row wrap">
          <h1>캐릭터 제작소</h1>
          <button
            className="subtle"
            onClick={() =>
              switching(() => move({ profile: preset(3), tab: 'profile', unsaved: true }))
            }
          >
            <Plus size={16} />새 캐릭터
          </button>
        </div>
        <div className="row">
          <button
            className="icon-button"
            title="캐릭터 가져오기"
            aria-label="캐릭터 가져오기"
            onClick={() => pick()}
          >
            <ArrowUpFromLine size={17} />
          </button>
          {p && (
            <button
              className="icon-button"
              disabled={draft.unsaved}
              title="캐릭터 내보내기"
              aria-label="캐릭터 내보내기"
              onClick={() => toggleExport(true)}
            >
              <ArrowDownToLine size={17} />
            </button>
          )}
          <button className="primary" disabled={busy || !draft.unsaved} onClick={save}>
            <Save size={15} />
            {p ? '변경 저장' : '캐릭터 만들기'}
          </button>
        </div>
      </div>
      <div className="studio-roster">
        {state.profiles
          .filter((q) => !q.archived)
          .map((c) => (
            <button key={c.id} aria-pressed={p?.id === c.id} onClick={() => choose(c)}>
              <Badge who={c} size={29} />
              {c.name}
            </button>
          ))}
        {!p && (
          <button aria-pressed="true">
            <Badge who={model} size={29} />
            {profile.name || '새 캐릭터'} *
          </button>
        )}
        {!!hidden.length && (
          <select
            value=""
            aria-label="보관한 캐릭터"
            onChange={(e) => {
              const c = hidden.find((p) => p.id === e.target.value)
              if (c) archive(c)
            }}
          >
            <option value="">보관됨 · {hidden.length}</option>
            {hidden.map((c) => (
              <option value={c.id} key={c.id}>
                {c.name} 복원
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="studio-grid">
        <section className="preview-area">
          <div className="studio-stage">
            <Stage
              model={model}
              mood={speaking ? 'speak' : mood}
              {...{ motion, nonce }}
              core={state.core}
              voiceLevel={level}
              pat={() => {
                pose('happy')
                restart((v) => v + 1)
              }}
            />
          </div>
          <div className="between">
            <div className="studio-name">
              <b>{profile.name || '새 캐릭터'}</b>
              <span>{profile.role}</span>
            </div>
            {p && (
              <button
                className="link-button"
                disabled={draft.unsaved}
                onClick={() => void activate(p.id)}
              >
                대화하기
              </button>
            )}
          </div>
          <div className="mood-grid">
            {moods.map((m) => (
              <button
                key={m}
                onClick={() => {
                  pose(m)
                  restart((v) => v + 1)
                }}
                aria-pressed={mood === m}
              >
                {emotes[m]}
              </button>
            ))}
          </div>
          {model.asset && (
            <p className="hint">
              가져온 모델에 맞는 동작만 재생돼요. 표정과 동작을 따로 연결할 수 있어요.
            </p>
          )}
          {!motion && <p className="hint">움직임을 줄이는 설정이 적용됐어요.</p>}
        </section>
        <section className="studio-controls">
          <div className="studio-tabs">
            {tabs.map(([key, label, I]) => (
              <button
                key={key}
                aria-pressed={draft.tab === key}
                onClick={() => set((d) => ({ ...d, tab: key }))}
              >
                <I size={15} />
                {label}
              </button>
            ))}
          </div>
          {error && (
            <p className="error-note" role="alert">
              {error}
            </p>
          )}
          {!p && draft.tab !== 'memory' && (
            <div className="template-line">
              <span>시작 설정</span>
              {templates.map((t, i) => (
                <button
                  key={i}
                  aria-label={t.name + ' 설정으로 시작'}
                  title={soulDescription(t.soul) ?? t.role}
                  onClick={() => {
                    change(preset(i))
                    pose('wave')
                  }}
                >
                  <Badge who={t} size={28} />
                </button>
              ))}
            </div>
          )}
          {draft.tab === 'look' ? (
            <Look model={model} {...{ assets, change, mood, pick, reload }} />
          ) : draft.tab === 'voice' ? (
            <Sound {...{ model, change }} />
          ) : draft.tab === 'memory' ? (
            <Memory person={p} />
          ) : (
            <Identity p={profile} change={change} />
          )}
          <div className="between studio-end">
            {p && (
              <button className="light" onClick={() => archive(p)}>
                <Archive size={15} />
                보관하기
              </button>
            )}
            {draft.unsaved && (
              <button
                className="light"
                onClick={() => {
                  const c = p ?? who
                  move({
                    profile: profileSchema.parse(c),
                    base: c.id,
                    rev: c.rev,
                    unsaved: false,
                    tab: draft.tab
                  })
                }}
              >
                <RotateCcw size={15} />
                변경 취소
              </button>
            )}
          </div>
        </section>
      </div>
      {exporting && p && <ExportPack p={p} done={() => toggleExport(false)} />}
    </div>
  )
}
