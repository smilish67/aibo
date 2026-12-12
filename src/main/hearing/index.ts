import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { HearingFile, HearingStatus, Installation } from '../../shared/hearing'
import { ENGINE_FILES, MODELS } from './assets'
import {
  chooseFile,
  fileSchema,
  HearingFault,
  inspect,
  validateFile,
  type FileRole,
  type HearingAsset
} from './files'
import { install, kitPath, modelName, verifyEngine } from './install'
import { DownloadFault } from '../providers/download'
import type { AmadeusSpeech } from '../amadeus/speech'
import { disconnected, SpeechFault } from '../amadeus/pipe'
import { fromCli, fromServer, serverEndpoint, transcript, wav } from './recognize'

const language = z.enum(['ko', 'en', 'ja', 'auto'])
const kit = z.enum(['base', 'small'])
const serverFields = {
  endpoint: z.string().trim().max(128),
  model: z
    .string()
    .trim()
    .max(128)
    .regex(/^[a-z0-9._:/-]*$/i)
}
const configSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('off') }),
  z.strictObject({ mode: z.literal('amadeus'), language }),
  z.strictObject({
    mode: z.literal('cli'),
    language,
    program: fileSchema,
    model: fileSchema,
    kit: kit.optional()
  }),
  z.strictObject({ mode: z.literal('server'), language, ...serverFields })
])
type Config = z.infer<typeof configSchema>
const draft = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('off') }),
  z.strictObject({ mode: z.literal('amadeus'), language, approved: z.literal(true) }),
  z.strictObject({
    mode: z.literal('server'),
    language,
    ...serverFields,
    approved: z.literal(true)
  }),
  z.strictObject({
    mode: z.literal('cli'),
    language,
    program: z.uuid().optional(),
    model: z.uuid().optional(),
    approved: z.literal(true)
  })
])
const installInput = z.strictObject({
  language,
  kit,
  approved: z.literal(true),
  cache: z.boolean().optional()
})
const pick = z.strictObject({ part: z.enum(['program', 'model']) })
const withId = z.strictObject({ id: z.uuid() })
const sample = withId.extend({ pcm: z.instanceof(Uint8Array) })
const changed = '음성 인식 설정이 바뀌었어요. 다시 시작해 주세요.'
const inactive = '설정에서 음성 인식 모델이나 로컬 서버를 먼저 연결해 주세요.'
const readError = '음성 인식 설정을 읽지 못했어요. 설정에서 다시 연결해 주세요.'

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const value = schema.safeParse(input)
  if (!value.success) throw new HearingFault('음성 인식 입력값과 동의 여부를 확인해 주세요.')
  return value.data
}

type Capture = {
  id: string
  controller: AbortController
  timer: NodeJS.Timeout
  config: Exclude<Config, { mode: 'off' }>
  processing: boolean
}

export class Hearing {
  private readonly folder: string
  private readonly file: string
  private config: Config = { mode: 'off' }
  private readonly tickets = new Map<
    string,
    { part: FileRole; asset: HearingAsset; expires: number }
  >()
  private readonly lifetime = new AbortController()
  private capture?: Capture
  private installing?: AbortController
  private progress?: Installation
  private damaged = false
  private approved = false
  private revision = 0

  constructor(
    root: string,
    private readonly pickFile: typeof chooseFile = chooseFile,
    private readonly speech?: AmadeusSpeech
  ) {
    this.folder = join(root, 'hearing')
    this.file = join(this.folder, 'settings.json')
    try {
      const status = lstatSync(this.file, { throwIfNoEntry: false })
      if (!status) return
      if (!status.isFile() || status.size > 65536) throw new Error()
      const config = configSchema.parse(JSON.parse(readFileSync(this.file, 'utf8')))
      if (config.mode === 'server') config.endpoint = serverEndpoint(config.endpoint)
      this.config = config
    } catch {
      this.damaged = true
    }
  }

  private status(): HearingStatus {
    const c = this.config
    return {
      mode: c.mode,
      language: c.mode === 'off' ? 'ko' : c.language,
      windowsInstaller: process.platform === 'win32' && process.arch === 'x64',
      ...(this.approved && { amadeus: true }),
      ...(c.mode === 'amadeus' && !this.approved && { warning: disconnected }),
      ...(c.mode === 'cli' && { program: c.program.path, model: c.model.path, kit: c.kit }),
      ...(c.mode === 'server' && { endpoint: c.endpoint, model: c.model }),
      ...(this.progress && { progress: { ...this.progress } }),
      ...(this.damaged && { warning: readError })
    }
  }

  private async checkSpeech() {
    const revision = this.revision
    const ok = await this.speech?.available()
    if (revision !== this.revision || this.lifetime.signal.aborted) throw new HearingFault(changed)
    this.approved = !!ok
    return this.approved
  }

  private commit(config: Config): HearingStatus {
    this.lifetime.signal.throwIfAborted()
    const temp = join(this.folder, '.settings-' + randomUUID())
    try {
      mkdirSync(this.folder, { mode: 0o700, recursive: true })
      writeFileSync(temp, JSON.stringify(configSchema.parse(config)), {
        flag: 'wx',
        mode: 0o600,
        flush: true
      })
      renameSync(temp, this.file)
    } catch {
      try {
        rmSync(temp, { force: true })
      } catch {
        /* do not expose paths */
      }
      throw new HearingFault('음성 인식 설정을 저장하지 못했어요. 저장 공간과 권한을 확인하세요.')
    }
    this.cancel()
    this.revision++
    this.config = config
    this.tickets.clear()
    this.damaged = false
    return this.status()
  }

  private async choose(part: FileRole): Promise<HearingFile | null> {
    const path = await this.pickFile(part)
    if (!path) return null
    const asset = await inspect(part, path, this.lifetime.signal)
    this.lifetime.signal.throwIfAborted()
    const ticket = randomUUID()
    if (this.tickets.size >= 16) this.tickets.delete(this.tickets.keys().next().value!)
    this.tickets.set(ticket, { asset, part, expires: Date.now() + 15 * 60_000 })
    return { ticket, name: asset.path }
  }

  private selected(part: FileRole, ticket?: string): HearingAsset {
    if (!ticket && this.config.mode === 'cli') return this.config[part]
    const row = ticket && this.tickets.get(ticket)
    if (!row || row.part !== part || row.expires < Date.now())
      throw new HearingFault('실행 파일과 모델 파일을 다시 선택해 주세요.')
    return row.asset
  }

  private async save(raw: unknown): Promise<HearingStatus> {
    if (this.installing) throw new HearingFault('설치가 끝날 때까지 기다리거나 설치를 취소하세요.')
    const input = parse(draft, raw)
    if (input.mode === 'off') return this.commit(input)
    if (input.mode === 'amadeus') {
      if (!(await this.checkSpeech())) throw new HearingFault(disconnected)
      if (this.installing) throw new HearingFault(changed)
      return this.commit({ mode: 'amadeus', language: input.language })
    }
    if (input.mode === 'server') {
      const endpoint = serverEndpoint(input.endpoint)
      if (endpoint.endsWith('/transcriptions') && !input.model)
        throw new HearingFault('서버에서 사용할 음성 인식 모델 ID를 입력하세요.')
      return this.commit({ mode: 'server', endpoint, language: input.language, model: input.model })
    }
    const program = this.selected('program', input.program)
    const model = this.selected('model', input.model)
    if (input.language !== 'en' && /\.en(?:-q[\w]+)?\.bin$/i.test(model.path)) {
      throw new HearingFault(
        '영어 전용 모델이에요. 다국어 모델을 선택하거나 입력 언어를 영어로 바꿔 주세요.'
      )
    }
    return this.commit({
      mode: 'cli',
      language: input.language,
      program,
      model,
      ...(!input.program && !input.model && this.config.mode === 'cli' && { kit: this.config.kit })
    })
  }

  private async setup(raw: unknown): Promise<HearingStatus> {
    if (this.installing) throw new HearingFault('이미 음성 인식기를 설치하고 있어요.')
    const input = parse(installInput, raw)
    const control = (this.installing = new AbortController())
    const signal = AbortSignal.any([
      control.signal,
      this.lifetime.signal,
      AbortSignal.timeout(10 * 60_000)
    ])
    try {
      const files = await install(
        this.folder,
        input.kit,
        signal,
        (status) => {
          this.progress = status
        },
        input.cache
      )
      signal.throwIfAborted()
      this.progress = undefined
      return this.commit({ mode: 'cli', language: input.language, kit: input.kit, ...files })
    } catch (error) {
      if (control.signal.aborted) throw new HearingFault('음성 인식기 설치를 취소했어요.')
      if (error instanceof DownloadFault) throw new HearingFault(error.message)
      if (error instanceof HearingFault) throw error
      if (input.cache)
        throw new HearingFault('설치에 실패했어요. 설치 파일과 디스크 공간을 확인하세요.')
      throw new HearingFault('설치를 완료하지 못했어요. 인터넷 연결과 디스크 공간을 확인하세요.')
    } finally {
      this.installing = undefined
      this.progress = undefined
    }
  }

  private async begin(id: string): Promise<boolean> {
    if (this.damaged) throw new HearingFault(readError)
    if (this.config.mode === 'off') throw new HearingFault(inactive)
    if (this.capture)
      throw new HearingFault('다른 창에서 마이크를 사용 중이에요. 먼저 듣기를 종료해 주세요.')
    const timer = setTimeout(() => this.cancel(id), 100_000)
    timer.unref()
    const capture = (this.capture = {
      id,
      controller: new AbortController(),
      timer,
      config: this.config,
      processing: this.config.mode === 'amadeus'
    })
    if (capture.processing) {
      try {
        if (!(await this.checkSpeech())) throw new HearingFault(disconnected)
        if (this.capture !== capture) throw new HearingFault(changed)
        capture.processing = false
      } catch (error) {
        if (this.capture === capture) this.cancel(id)
        throw error
      }
    }
    return true
  }

  private cancel(id?: string): void {
    const capture = this.capture
    if (!capture || (id && capture.id !== id)) return
    this.capture = undefined
    clearTimeout(capture.timer)
    capture.controller.abort()
  }

  private async transcribe(raw: unknown): Promise<string> {
    const { id, pcm } = parse(sample, raw)
    const current = this.capture
    if (!current || current.id !== id || current.processing) throw new HearingFault(changed)
    current.processing = true
    clearTimeout(current.timer)
    const { config, controller } = current
    const timeout = AbortSignal.timeout(90_000)
    const signal = AbortSignal.any([controller.signal, timeout])
    try {
      const audio = wav(pcm)
      if (!audio) return ''
      let result: string
      if (config.mode === 'server') {
        result = await fromServer(config.endpoint, config.model, config.language, audio, signal)
      } else if (config.mode === 'amadeus') {
        if (!this.speech) throw new HearingFault(disconnected)
        result = transcript(await this.speech.recognize(audio, config.language, signal))
      } else {
        if (config.kit) {
          const dir = kitPath(this.folder, config.kit)
          if (
            config.program.path !== join(dir, 'whisper-cli.exe') ||
            config.model.path !== join(dir, modelName(config.kit)) ||
            config.program.digest !== ENGINE_FILES['whisper-cli.exe'] ||
            config.model.digest !== MODELS[config.kit].sha256
          )
            throw new HearingFault(changed)
          await verifyEngine(dir, config.kit, signal)
        }
        await validateFile('program', config.program, signal)
        await validateFile('model', config.model, signal)
        result = await fromCli(
          config.program.path,
          config.model.path,
          config.language,
          audio,
          signal
        )
      }
      if (signal.aborted || current !== this.capture) throw new HearingFault(changed)
      return result
    } catch (error) {
      if (timeout.aborted)
        throw new HearingFault(
          '음성 인식 시간이 초과됐어요. 더 짧게 말하거나 작은 모델을 선택하세요.'
        )
      if (controller.signal.aborted) throw new HearingFault('음성 인식을 취소했어요.')
      if (error instanceof SpeechFault) throw new HearingFault(error.message)
      if (error instanceof HearingFault) throw error
      throw new HearingFault('음성 인식기를 열지 못했어요. 설치 폴더와 모델 파일을 확인해 주세요.')
    } finally {
      if (this.capture === current) this.cancel(id)
    }
  }

  async invoke(op: string, args?: unknown): Promise<unknown> {
    if (this.lifetime.signal.aborted) throw new HearingFault('음성 인식을 종료했어요.')
    try {
      switch (op) {
        case 'hearing:status':
          if (this.speech && !this.installing) await this.checkSpeech()
          return this.status()
        case 'hearing:choose':
          return await this.choose(parse(pick, args).part)
        case 'hearing:save':
          return await this.save(args)
        case 'hearing:install':
          return await this.setup(args)
        case 'hearing:cancel-install':
          this.installing?.abort()
          return true
        case 'hearing:start':
          return await this.begin(parse(withId, args).id)
        case 'hearing:cancel':
          this.cancel(parse(withId, args).id)
          return true
        case 'hearing:transcribe':
          return await this.transcribe(args)
        default:
          throw new HearingFault('지원하지 않는 음성 인식 기능이에요.')
      }
    } catch (error) {
      if (error instanceof HearingFault) throw error
      throw new HearingFault(
        '음성 인식 설정을 확인해 주세요. 파일의 위치와 접근 권한을 확인하세요.'
      )
    }
  }

  /** A desk reload or renderer failure must relinquish its one-capture lease immediately. */
  release(): void {
    this.revision++
    this.cancel()
    this.tickets.clear()
  }

  disconnectAmadeus(): void {
    this.revision++
    this.approved = false
    if (this.config.mode !== 'amadeus') return
    this.cancel()
    this.commit({ mode: 'off' })
  }

  close(): void {
    this.lifetime.abort()
    this.release()
    this.installing?.abort()
  }
}
