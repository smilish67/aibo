import { z } from 'zod'
import type { Character, FileRef, View } from './domain'
import type { EventDraft } from './schedule'
import type { TaskBrief, TaskDestination } from './tasks'

export const sources = {
  connectors: '외부 도구',
  chats: '대화',
  tasks: '할 일',
  schedule: '일정',
  knowledge: '지식 서재',
  files: '보관함',
  team: '협업',
  activity: '활동 기록',
  people: '캐릭터',
  memory: '내 기억',
  focus: '집중',
  locations: '화면과 설정'
} as const
export const agentTools = {
  schedule: '일정',
  tasks: '할 일',
  knowledge: '지식 서재',
  files: '파일과 코드',
  team: '협업',
  activity: '활동 기록',
  browser: '웹과 PC',
  focus: '집중',
  memory: '기억',
  chats: '지난 대화',
  connectors: '외부 도구'
} as const
export const sourceSchema = z.enum(
  Object.keys(sources) as [keyof typeof sources, ...(keyof typeof sources)[]]
)
export type Source = z.infer<typeof sourceSchema>
export type Hit = {
  source: Source
  id: string
  title: string
  excerpt: string
  view?: View
  tab?: string
  owner?: string
  day?: string
  message?: string
  file?: FileRef
}
export type ResultSet = { results: Hit[]; warnings: string[] }
export const pageNames = {
  today: '오늘',
  tasks: '할 일',
  calendar: '일정',
  knowledge: '지식 서재',
  files: '보관함',
  team: '협업 작업실',
  activity: '활동 기록',
  studio: '캐릭터 제작소',
  browser: '브라우저와 PC',
  project: '프로젝트',
  connectors: '외부 도구'
} as const
export type Page = keyof typeof pageNames
export const pageList = Object.keys(pageNames) as Page[]
export const pageSchema = z.enum(pageList as [Page, ...Page[]])
export const briefingLabels = {
  schedule: '오늘 일정',
  tasks: '먼저 할 일',
  team: '맡긴 일',
  knowledge: '최근 기록',
  activity: '최근 활동'
} as const
export type Part = keyof typeof briefingLabels
export const parts = Object.keys(briefingLabels) as Part[]
const unique = (a: unknown[]) => new Set(a).size === a.length
const starterButtons = [
  { label: '하루 정리', text: '/오늘' },
  { label: '한 번에 찾기', text: '/찾기 {주제}' },
  { label: '시간 비우기', text: '/빈시간 {주제}' }
]
export const planSchema = z
  .object({
    start: z.number().int().min(0).max(23).default(9),
    end: z.number().int().min(1).max(24).default(18),
    weekdays: z
      .array(z.number().int().min(1).max(7))
      .nonempty()
      .max(7)
      .refine(unique)
      .default([1, 2, 3, 4, 5]),
    minutes: z.number().int().min(10).max(240).default(45),
    buffer: z.number().int().min(0).max(60).default(10),
    focus: z.number().int().min(1).max(180).default(25),
    calendar: z.enum(['월', '주', '목록', '시간표']).default('월')
  })
  .refine(
    (v) => v.end > v.start && (v.end - v.start) * 60 >= v.minutes,
    '작업 시간 안에 한 번의 작업이 들어가도록 조정해 주세요.'
  )
export type Plan = z.infer<typeof planSchema>
const hm = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, '시각을 확인해 주세요.')
const interruptionSchema = z
  .object({
    calm: z.boolean().default(false),
    from: hm.default('22:00'),
    until: hm.default('08:00'),
    deadlines: z.boolean().default(false),
    at: hm.default('09:00'),
    privateTitle: z.boolean().default(true)
  })
  .refine((v) => !v.calm || v.from !== v.until, '알림을 쉴 시작과 끝을 다르게 정해 주세요.')
export type Interruptions = z.infer<typeof interruptionSchema>
export const workspaceSchema = z.object({
  interruptions: interruptionSchema.prefault({}),
  start: z.enum(['chat', 'today', 'calendar', 'tasks']).default('chat'),
  nav: z.array(pageSchema).refine(unique).default(pageList),
  plan: planSchema.prefault({}),
  accent: z.enum(['orange', 'green', 'iris', 'rose', 'blue']).default('orange'),
  density: z.enum(['cozy', 'compact']).default('cozy'),
  // A keyboard shortcut never sends a prompt directly.
  shortcuts: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(24),
        text: z.string().trim().min(1).max(4000)
      })
    )
    .max(14)
    .refine((arr) => unique(arr.map((s) => s.label)), '서로 다른 바로가기 이름을 써 주세요.')
    .default(starterButtons)
})
export const defaults = () => workspaceSchema.parse({})
export type Workspace = z.infer<typeof workspaceSchema>
export const supportSchema = z.object({
  parts: z
    .array(z.enum(parts as [Part, ...Part[]]))
    .refine(unique)
    .default(parts),
  allChats: z.boolean().default(false),
  excerpts: z.boolean().default(true),
  suggestions: z.boolean().default(true),
  native: z.boolean().default(true),
  modelActions: z.boolean().default(false),
  response: z.enum(['free', 'short', 'steps', 'grounded']).default('free')
})
export type Support = z.infer<typeof supportSchema>
export const preferences = (p: Pick<Character, 'support'>) => p.support ?? supportSchema.parse({})
export function permitted(who: Character, source: Source) {
  if (source === 'people' || source === 'locations') return true
  return who.tools.includes(source)
}
export type Brief = {
  sections: Part[]
  warnings: string[]
  tasks: TaskBrief[]
  notes: Hit[]
  activity: Hit[]
  suggestion?: EventDraft
  total: number
  overdue: number
}
export const toolNames = {
  search: '작업실 검색',
  today: '오늘 정리',
  task: '할 일 추가',
  complete: '할 일 완료',
  knowledge: '서재에 쓰기',
  schedule: '일정 추가',
  slot: '빈 시간 찾기',
  focus: '집중',
  team: '협업',
  web: '웹 열기',
  tools: '외부 도구',
  go: '화면 열기'
} as const
export const actionSchema = z.strictObject({
  tool: z.enum(Object.keys(toolNames) as [keyof typeof toolNames, ...(keyof typeof toolNames)[]]),
  text: z.string().trim().max(2000)
})
export type Intent = z.infer<typeof actionSchema>
export type ProposalExtra =
  | {
      action: 'task'
      title: string
      due?: string
      finish?: string
      expectedRev?: number
      expectedProject?: TaskDestination
      createdId?: string
    }
  | { action: 'knowledge'; title: string; body: string; createdId?: string }
  | {
      action: 'lookup'
      query: string
      tool: 'search' | 'today' | 'slot' | 'complete' | 'tools'
      processed?: boolean
    }
export function substitute(text: string, name: string, day: string, time: string, topic = '') {
  const values: Record<string, string> = { 이름: name, 오늘: day, 시간: time, 주제: topic }
  return text.replace(/\{(이름|오늘|시간|주제)\}/g, (_, key: string) => values[key])
}
export const targets: { title: string; view: View; tab?: string; keywords: string }[] = [
  ...pageList.map((view) => ({
    title: pageNames[view],
    view,
    keywords: {
      today: '브리핑 오늘 할일 하루 정리',
      tasks: '티켓 보드 칸반 할일 마감',
      calendar: '달력 주간 시간표 스케줄',
      knowledge: '자료 위키 노트 지식 기록 마카라',
      files: '보관 파일 폴더 정리 문서',
      team: '작업실 협업 결과 검토',
      activity: '진행 과정 로그 플라네타리움',
      studio: '프로필 말투 목소리 외모 꾸미기 기억',
      browser: '웹 컴퓨터 메모장 계산기',
      project: '코드 git 프로젝트',
      connectors: 'mcp 외부 서비스'
    }[view]
  })),
  { title: '대화', view: 'chat', keywords: '메시지 질문' },
  { title: '설정', view: 'settings', tab: 'general', keywords: '외관 테마 알림 아마데우스 호칭' },
  { title: '비서 설정', view: 'settings', tab: 'guide', keywords: '도구 검색 범위 개입 역할 제안' },
  {
    title: '작업실 설정',
    view: 'settings',
    tab: 'workspace',
    keywords: '작업 시간 집중 주말 메뉴 바로가기 색상 시작 화면 방해 금지 조용한 알림 마감'
  },
  {
    title: '모델 연결',
    view: 'settings',
    tab: 'providers',
    keywords: 'ollama openai acp claude codex 계정 agy'
  },
  { title: '음성 입력', view: 'settings', tab: 'voice', keywords: '마이크 stt 대화 인식' },
  {
    title: '세카이에서 가져오기',
    view: 'settings',
    tab: 'tasks',
    keywords: '마카라세카이 티켓 이관 sekai'
  },
  { title: 'Plane 연결', view: 'settings', tab: 'tasks', keywords: '플레인 티켓' },
  { title: 'Makara 연결', view: 'settings', tab: 'knowledge', keywords: '마카라 서재' },
  {
    title: 'Planetarium 연결',
    view: 'settings',
    tab: 'activity',
    keywords: '플라네타리움 활동 보관 기간'
  },
  { title: '정보와 개인 설정', view: 'settings', tab: 'about', keywords: '개인정보 버전 라이선스' }
]
