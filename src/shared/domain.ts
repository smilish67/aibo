import { z } from 'zod'
import { supportSchema, workspaceSchema, type Hit, type ProposalExtra } from './guide'
import type { ProviderInfo } from './providers'
import type { CalendarEvent, EventDraft } from './schedule'

export const idSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/, '잘못된 식별자예요.')
export const shortName = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[^@\n\r<>/\\\u0000-\u001f]+$/u)
  .refine((s) => s.toLowerCase() !== 'everyone')
export const furColors = [
  '#e99053',
  '#b5a5cc',
  '#7eb8a8',
  '#708aa9',
  '#e495a8',
  '#967763',
  '#d6b17a',
  '#8f959f'
]
export const scarves = ['#cf4d35', '#3a837a', '#425f9d', '#d49034', '#9363a7', '#a94769', '#383f52']
const hex = z.string().regex(/^#[0-9a-f]{6}$/i)
export const outfitSchema = z.object({
  animal: z.enum(['fox', 'cat', 'bear', 'rabbit']),
  fur: hex,
  scarf: hex,
  accessory: z.enum(['kerchief', 'bow', 'hood', 'plain']),
  glasses: z.boolean(),
  scene: z.enum(['study', 'garden', 'night', 'paper'])
})
export type Outfit = z.infer<typeof outfitSchema>
export const moods = [
  'idle',
  'happy',
  'think',
  'wave',
  'sleep',
  'speak',
  'focus',
  'surprise',
  'sad',
  'celebrate',
  'listen'
] as const
export type Mood = (typeof moods)[number]
const uint = z.number().int().nonnegative()
export const spriteManifest = z.object({
  displayName: z.string().max(100).optional(),
  spritesheetPath: z.string().min(1).max(260).optional(),
  frame: z.object({ width: uint.min(1).max(4096), height: uint.min(1).max(4096) }).optional(),
  fps: z.number().min(0.1).max(60).optional(),
  defaultAnimation: z.string().max(80).optional(),
  animations: z
    .record(
      z.string().min(1).max(80),
      z.object({
        row: uint.max(4095),
        frames: uint.min(1).max(256),
        frameDurationsMs: z.array(z.number().int().min(1).max(60000)).max(256).optional()
      })
    )
    .optional()
})
export const assetSchema = z.object({
  id: idSchema,
  kind: z.enum(['image', 'sprite', 'live2d', 'vrm']),
  sprite: spriteManifest.optional(),
  entry: z.string().min(1).max(500),
  label: z.string().max(128),
  motions: z.array(z.string().max(80)).max(128).default([]),
  expressions: z.array(z.string().max(80)).max(128).default([])
})
export type Asset = z.infer<typeof assetSchema>
export const voiceSchema = z.object({
  enabled: z.boolean(),
  voice: z.string().max(256),
  language: z.string().min(2).max(32),
  rate: z.number().min(0.5).max(1.7),
  pitch: z.number().min(0.5).max(1.6),
  volume: z.number().min(0).max(1),
  engine: z.enum(['system', 'local', 'amadeus']).default('system')
})
export type Voice = z.infer<typeof voiceSchema>
export const profileSchema = z.object({
  name: shortName,
  role: z.string().trim().min(1).max(44),
  soul: z.string().trim().min(1).max(4000),
  greeting: z.string().trim().max(220),
  outfit: outfitSchema,
  voice: voiceSchema,
  providerId: idSchema,
  assetId: idSchema.nullable(),
  zoom: z.number().min(0.5).max(3),
  rise: z.number().min(-75).max(75),
  bindings: z.partialRecord(
    z.enum(moods),
    z.object({ motion: z.string().max(80).optional(), expression: z.string().max(80).optional() })
  ),
  tools: z
    .array(
      z.enum([
        'schedule',
        'files',
        'browser',
        'focus',
        'memory',
        'team',
        'chats',
        'tasks',
        'knowledge',
        'activity',
        'connectors'
      ])
    )
    .max(11),
  support: supportSchema.optional(),
  specialty: z.enum(['partner', 'writer', 'reviewer', 'planner'])
})
export type Profile = z.infer<typeof profileSchema>
export type Character = Profile & {
  id: string
  rev: number
  created: number
  memory: string
  archived: boolean
  asset: Asset | null
}
export const templates: Profile[] = [
  {
    name: '모리',
    role: '일상 파트너',
    specialty: 'partner',
    soul: '작은 일을 함께 시작하는 다정한 여우. 답을 먼저 말하고 복잡한 일은 작은 순서로 풀어요. 자연스럽고 편안한 존댓말을 써요.',
    greeting: '오늘은 어떤 일을 같이 해볼까요?',
    outfit: {
      animal: 'fox',
      fur: furColors[0],
      scarf: scarves[0],
      accessory: 'kerchief',
      scene: 'study',
      glasses: false
    }
  },
  {
    name: '루루',
    role: '아이디어 작가',
    specialty: 'writer',
    soul: '관찰을 좋아하는 토끼 작가. 구체적인 장면과 새로운 비유를 찾고, 읽는 사람이 바로 써 볼 수 있는 초안을 건네요.',
    greeting: '한 줄만 들려주세요. 같이 다음 장면을 그려봐요.',
    outfit: {
      animal: 'rabbit',
      fur: furColors[1],
      scarf: scarves[4],
      accessory: 'bow',
      scene: 'garden',
      glasses: false
    }
  },
  {
    name: '토리',
    role: '검토 담당',
    specialty: 'reviewer',
    soul: '차분하고 꼼꼼한 곰. 근거와 추측을 구분하고, 빠진 정보나 다시 확인할 부분과 수정안을 짝지어 말해요.',
    greeting: '같이 한 번 더 살펴볼까요?',
    outfit: {
      animal: 'bear',
      fur: furColors[5],
      scarf: scarves[2],
      accessory: 'hood',
      scene: 'night',
      glasses: true
    }
  },
  {
    name: '소라',
    role: '기획자',
    specialty: 'planner',
    soul: '해야 할 일을 잘게 나누는 고양이. 먼저 할 일과 나중에 할 일을 구분하고, 마감과 준비물을 챙겨요.',
    greeting: '지금 머릿속에 있는 일을 꺼내 볼까요?',
    outfit: {
      animal: 'cat',
      fur: furColors[2],
      scarf: scarves[1],
      accessory: 'kerchief',
      scene: 'paper',
      glasses: false
    }
  }
].map((p, i) =>
  profileSchema.parse({
    ...p,
    voice: {
      enabled: false,
      voice: '',
      language: 'ko-KR',
      rate: [1, 1.05, 0.93, 1.08][i],
      pitch: [1.06, 1.16, 0.9, 0.99][i],
      volume: 0.8
    },
    providerId: 'local',
    assetId: null,
    zoom: 1,
    rise: 0,
    bindings: {},
    tools: [
      'schedule',
      'files',
      'browser',
      'focus',
      'memory',
      'team',
      'chats',
      'tasks',
      'knowledge',
      'activity'
    ]
  })
)
export const settingsSchema = z.object({
  workspace: workspaceSchema.prefault({}),
  theme: z.enum(['system', 'light', 'dark']),
  motion: z.enum(['system', 'full', 'reduced']),
  timezone: z
    .string()
    .max(100)
    .refine((t) => {
      try {
        return !!new Intl.DateTimeFormat('ko', { timeZone: t })
      } catch {
        return false
      }
    }),
  nickname: z.string().trim().max(30),
  notify: z.boolean(),
  firstDay: z.union([z.literal(0), z.literal(1)]),
  sendOnEnter: z.boolean(),
  companionSize: z.number().int().min(170).max(410),
  remindersInFocus: z.boolean(),
  microphone: z.string().max(512),
  voiceAutoSend: z.boolean()
})
export type Settings = z.infer<typeof settingsSchema>
export const defaultSettings = (): Settings => ({
  workspace: workspaceSchema.parse({}),
  theme: 'system',
  motion: 'system',
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Seoul',
  nickname: '',
  notify: false,
  firstDay: 0,
  sendOnEnter: true,
  companionSize: 254,
  remindersInFocus: false,
  microphone: '',
  voiceAutoSend: false
})
export const refSchema = z.object({
  id: idSchema,
  revision: z.number().int().positive(),
  name: z.string().max(512),
  kind: z.string().max(44)
})
export type FileRef = z.infer<typeof refSchema>
export type Chat = {
  id: string
  owner: string
  title: string
  created: number
  updated: number
  pinned: boolean
  archived: boolean
  draft: string
  files: FileRef[]
  unread: boolean
  running: boolean
  providerId: string
}
export type Proposal =
  | ProposalExtra
  | { action: 'event'; draft: EventDraft; createdId?: string }
  | { action: 'memory'; text: string }
  | { action: 'focus'; minutes: number; title: string }
  | { action: 'browser'; url: string; task?: string; window?: boolean }
  | { action: 'team'; members: string[]; brief: string; files?: FileRef[] }
  | { action: 'note'; name: string; text: string }
  | { action: 'navigate'; view: View; tab?: string; day?: string; task?: string; toolName?: string }
export type Message = {
  references?: Hit[]
  hits?: Hit[]
  speech?: string
  speechLanguage?: 'ja' | 'en'
  id: string
  chatId: string
  sender: string
  role: 'user' | 'assistant'
  body: string
  created: number
  state: 'ready' | 'stream' | 'error' | 'stopped'
  files?: FileRef[]
  mood?: Mood
  proposal?: Proposal
  decision?: 'accepted' | 'dismissed'
  jobId?: string
  star?: boolean
  provider?: string
  parent?: string
}
export const jobSchema = z.object({
  owner: idSchema,
  brief: z.string().trim().min(1).max(12000),
  chatId: idSchema.optional(),
  members: z.array(idSchema).min(1).max(8),
  mode: z.enum(['relay', 'parallel', 'review']),
  files: z.array(refSchema).max(12),
  due: z.number().int().positive().optional(),
  consent: z.boolean().default(false)
})
export type JobDraft = z.infer<typeof jobSchema>
export type JobStep = {
  id: string
  characterId: string
  name: string
  role: string
  providerId: string
  binding?: string
  body: string
  state: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled' | 'review'
  started?: number
  ended?: number
  error?: string
  instruction?: string
}
export type Job = JobDraft & {
  id: string
  chatId: string
  steps: JobStep[]
  state: 'running' | 'failed' | 'review' | 'done' | 'cancelled'
  created: number
  updated: number
  run: number
  artifact?: FileRef
  revisionOf?: string
  saveError?: string
}
export type Alert = {
  id: string
  key: string
  title: string
  body: string
  owner: string
  at: number
  seen: boolean
  snoozed?: boolean
  held?: boolean
  target:
    | { view: 'calendar'; day: string }
    | { view: 'chat'; chatId: string }
    | { view: 'team'; jobId: string }
    | { view: 'focus' }
    | { view: 'today' }
    | { view: 'tasks' }
}
export type Focus = {
  id: string
  owner: string
  title: string
  minutes: number
  started: number
  until: number
  remaining?: number
  finished?: number
}
export type Snapshot = {
  version: string
  active: string
  activeChat: string
  profiles: Character[]
  chats: Chat[]
  jobs: Job[]
  schedule: CalendarEvent[]
  focus: Focus | null
  history: Focus[]
  settings: Settings
  alerts: Alert[]
  providers: ProviderInfo[]
  core: boolean
  call: boolean
  filesRevision: number
  companion: boolean
}
export type View =
  | 'chat'
  | 'calendar'
  | 'team'
  | 'studio'
  | 'files'
  | 'browser'
  | 'settings'
  | 'focus'
  | 'library'
  | 'project'
  | 'knowledge'
  | 'tasks'
  | 'activity'
  | 'today'
  | 'connectors'
export type AppEvent =
  | { kind: 'refresh' }
  | { kind: 'records'; view: 'tasks' | 'knowledge' }
  | { kind: 'chunk'; message: Message }
  | { kind: 'gesture'; owner: string; mood: Mood; text?: string }
  | { kind: 'reply'; message: Message }
  | {
      kind: 'go'
      view: View
      chatId?: string
      owner?: string
      files?: FileRef[]
      day?: string
      jobId?: string
    }
  | { kind: 'draft-error'; chatId: string }
  | { kind: 'alert'; alert: Alert }
  | { kind: 'focus-composer' }
  | { kind: 'mini-alert' }
  | { kind: 'open-alerts' }
  | { kind: 'capture'; type: 'start' | 'stop'; stopPlayback?: boolean }
  | { kind: 'voice-level'; owner: string; chatId: string; playing: boolean; level: number }
