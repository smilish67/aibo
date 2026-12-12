import { randomUUID, createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { win32 as path } from 'node:path'
import { z } from 'zod'
import { readInstallation, locateAmadeus, readRelative, type AmadeusLocation } from './location'
import { adapters, type Assets } from '../assets'
import { readLiveModel } from '../assets/character'
import { maxBundle } from '../assets/bundle'
import type { Hearing } from '../hearing'
import type { Providers } from '../providers'
import type { Store } from '../store'
import { shortName, templates, type Character, type Profile } from '../../shared/domain'
import type { ProviderInfo } from '../../shared/providers'
import type { AmadeusPreview, AmadeusStatus } from '../../shared/amadeus'

const setup = z.strictObject({
  token: z.uuid(),
  name: shortName,
  appearance: z.boolean(),
  agent: z.boolean(),
  microphone: z.boolean(),
  speaker: z.enum(['off', 'ja', 'en']),
  approved: z.literal(true)
})
const stale = '설치나 설정이 달라졌어요. 다시 확인해 주세요.'
const base = 'static/performer/'
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
type Installation = NonNullable<Awaited<ReturnType<typeof readInstallation>>>
type Review = {
  view: AmadeusPreview
  expires: number
  config: Installation
  fingerprint?: string
  rev?: number
  source?: string
}

async function artwork(config: Installation) {
  const entries = await readdir(path.join(config.workspace, base))
  const candidates = entries.filter((f) => f.toLowerCase().endsWith('.model3.json'))
  if (candidates.length !== 1) return null
  const name = candidates[0]
  const file = await readRelative(config, base + name, 4 * 1024 * 1024)
  const core = await readRelative(config, base + 'runtime/live2dcubismcore.min.js', 2 * 1024 * 1024)
  const adapter = await readRelative(
    config,
    base + 'runtime/pixi-live2d-display-cubism4.min.js',
    2 * 1024 * 1024
  )
  if (sha(core) !== adapters['core.js'] || sha(adapter) !== adapters['adapter.js']) return null
  const imported = await readLiveModel(name, file, (part) =>
    readRelative(config, base + part, maxBundle)
  )
  const hash = createHash('sha256')
  for (const [key, value] of imported.parts) hash.update(key).update(sha(value))
  return { name, imported, core, adapter, digest: hash.digest('hex') }
}

export async function authorizedVoice(store: Store): Promise<AmadeusLocation | null> {
  const fingerprint = store.get('amadeus')?.fingerprint
  if (!fingerprint) return null
  const location = await locateAmadeus()
  return location &&
    location.fingerprint === fingerprint &&
    store.get('amadeus')?.fingerprint === fingerprint
    ? location
    : null
}

export function migratedProfile(
  name: string,
  providerId: string,
  assetId: string | null,
  speaker: 'off' | 'ja' | 'en',
  previous?: Character
): Profile {
  const original = previous ?? templates[0]
  return {
    ...original,
    name,
    providerId,
    assetId,
    ...(!previous && {
      role: '개인 비서',
      greeting: '다시 만났네요. 오늘은 어디서부터 시작할까요?',
      soul: '호기심이 많고 관찰이 예리한 연구자이자 다정한 개인 비서. 필요할 때 짧은 농담을 섞고, 추측과 사실을 구분해요. 사용자의 계획에 의견을 보태고 다음에 할 일을 하나씩 함께 풀어 가요.',
      outfit: { ...original.outfit, scene: 'night' as const }
    }),
    voice:
      speaker === 'off'
        ? original.voice
        : {
            ...original.voice,
            engine: 'amadeus' as const,
            voice: speaker === 'ja' ? 'Amadeus · 일본어' : 'Amadeus · 영어',
            language: speaker === 'ja' ? 'ja-JP' : 'en-US',
            enabled: previous?.voice.enabled ?? false,
            pitch: 1,
            rate: 1
          }
  }
}

/** Explicit local setup. Does not open the former app, its databases or a network listener. */
export class AmadeusLink {
  private review?: Review
  private applying = false
  constructor(
    private store: Store,
    private assets: Assets,
    private providers: Providers,
    private hearing: Hearing,
    private stop: () => void
  ) {}
  private linked() {
    const id = this.store.get('amadeus')?.id
    return id ? this.store.find('characters', id) : undefined
  }
  private async status(): Promise<AmadeusStatus> {
    const character = this.linked()
    return {
      present: !!(await readInstallation()),
      voiceEnabled: !!this.store.get('amadeus')?.fingerprint,
      profile: character?.id,
      name: character?.name
    }
  }
  private async prepare() {
    this.review = undefined
    const config = await readInstallation()
    if (!config) throw Error('이 PC에서 아마데우스 설치를 찾을 수 없어요.')
    const [voice, model, agent] = await Promise.all([
      locateAmadeus(),
      artwork(config).catch(() => null),
      this.providers.installedAgy()
    ])
    if (voice && voice.workspace !== config.workspace) throw Error(stale)
    const view: AmadeusPreview = {
      token: randomUUID(),
      distribution: config.distribution,
      avatar: model?.name ?? null,
      speech: !!voice,
      agent: !!agent
    }
    this.review = {
      view,
      config,
      source: model?.digest,
      fingerprint: voice?.fingerprint,
      expires: Date.now() + 180000,
      rev: this.linked()?.rev
    }
    return view
  }
  private async apply(input: unknown) {
    const req = setup.parse(input)
    const review = this.review
    this.review = undefined
    if (!review || review.view.token !== req.token || review.expires < Date.now())
      throw Error(stale)
    const speaking = req.speaker !== 'off'
    if (!req.agent && !req.appearance && !speaking && !req.microphone)
      throw Error('가져올 항목을 선택해 주세요.')
    const config = await readInstallation()
    if (
      !config ||
      review.config.workspace !== config.workspace ||
      (req.appearance && !review.view.avatar) ||
      (req.agent && !review.view.agent) ||
      ((speaking || req.microphone) && !review.view.speech)
    )
      throw Error(stale)
    const [voice, model, target] = await Promise.all([
      speaking || req.microphone ? locateAmadeus() : null,
      req.appearance ? artwork(config) : null,
      req.agent ? this.providers.installedAgy() : null
    ])
    if (
      ((speaking || req.microphone) && (!voice || voice.fingerprint !== review.fingerprint)) ||
      (req.appearance && (!model || model.digest !== review.source)) ||
      (req.agent && !target)
    )
      throw Error(stale)
    const last = this.store.get('amadeus')
    const previous = this.linked()
    if (previous?.rev !== review.rev) throw Error(stale)
    if (previous?.archived) throw Error('캐릭터 제작소에서 보관한 캐릭터를 먼저 복원해 주세요.')
    const people = this.store.list('characters')
    if (
      people.some(
        (p) =>
          p.id !== previous?.id &&
          p.name.normalize().toLowerCase() === req.name.normalize().toLowerCase()
      )
    )
      throw Error('사용 중인 이름이에요. 다른 이름을 적어 주세요.')
    if (!previous && people.length >= 80) throw Error('작업실의 캐릭터 수를 확인해 주세요.')
    let providerId = previous?.providerId ?? 'local'
    let registered = false
    if (target) {
      if (target.existing) providerId = target.existing
      else {
        const connections = this.providers.list()
        let name = 'Amadeus · Antigravity'
        for (let suffix = 2; connections.some((p) => p.name === name); suffix++)
          name = 'Amadeus · Antigravity ' + suffix
        const connected = (await this.providers.invoke('provider:save', {
          kind: 'acp',
          name,
          cli: 'agy',
          ticket: target.ticket,
          approved: true
        })) as ProviderInfo
        providerId = connected.id
        registered = true
      }
    }
    let character: Character
    try {
      if (this.linked()?.rev !== review.rev) throw Error(stale)
      this.stop()
      character = this.store.tx(() => {
        let assetId = previous?.assetId ?? null
        if (model) {
          this.assets.installBytes([model.core, model.adapter])
          if (last?.artHash === model.digest && last.artId && this.store.find('assets', last.artId))
            assetId = last.artId
          else assetId = this.assets.saveImport(model.imported).asset!.id
        }
        const profile = migratedProfile(req.name, providerId, assetId, req.speaker, previous)
        const result = previous
          ? this.store.saveProfile({ ...previous, ...profile })
          : this.store.newProfile(profile)
        this.store.set('amadeus', {
          id: result.id,
          fingerprint: voice?.fingerprint ?? last?.fingerprint ?? '',
          artHash: model?.digest ?? last?.artHash,
          artId: model ? (assetId ?? undefined) : last?.artId
        })
        this.store.activate(
          result.id,
          previous && providerId !== previous.providerId
            ? this.store.createChat(result.id).id
            : undefined
        )
        return result
      })
    } catch (error) {
      this.assets.loadRuntime()
      if (registered)
        await this.providers.invoke('provider:remove', { id: providerId }).catch(() => {})
      throw error
    }
    let warning = ''
    if (req.microphone) {
      try {
        await this.hearing.invoke('hearing:save', {
          mode: 'amadeus',
          language: 'ko',
          approved: true
        })
      } catch {
        warning = '캐릭터는 준비됐어요. 음성 입력 설정에서 아마데우스 연결을 다시 확인해 주세요.'
      }
    }
    return { id: character.id, warning }
  }
  async invoke(op: string, data: unknown) {
    if (op === 'amadeus:status') return this.status()
    if (this.applying) throw Error('아마데우스를 연결하는 중이에요.')
    if (op === 'amadeus:prepare') return this.prepare()
    if (op === 'amadeus:cancel') {
      this.review = undefined
      return
    }
    this.applying = true
    try {
      if (op === 'amadeus:apply') return await this.apply(data)
      if (op === 'amadeus:disconnect-voice') {
        z.strictObject({ approved: z.literal(true) }).parse(data)
        this.review = undefined
        this.stop()
        const last = this.store.get('amadeus')
        if (last) this.store.set('amadeus', { ...last, fingerprint: '' })
        await this.hearing.disconnectAmadeus()
        this.store.tx(() => {
          for (const profile of this.store.list('characters'))
            if (profile.voice.engine === 'amadeus') {
              this.store.saveProfile({
                ...profile,
                voice: { ...templates[0].voice, enabled: false }
              })
            }
        })
        return
      }
      throw Error('지원하지 않는 연결 작업이에요.')
    } finally {
      this.applying = false
    }
  }
}
