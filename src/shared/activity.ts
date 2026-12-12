export const activityGroups = {
  chat: '대화',
  team: '협업',
  tasks: '할 일',
  calendar: '일정',
  knowledge: '지식',
  files: '보관함',
  surface: '브라우저와 PC',
  connectors: '외부 도구',
  project: '프로젝트',
  focus: '집중'
} as const
export type ActivityGroup = keyof typeof activityGroups

// IPC calls outside this list do not enter history. A label describes the observed action,
// not the success of a background job that might finish later.
const operations = {
  'chat:send': ['chat', '대화 요청 전달'],
  'chat:reply': ['chat', '답변 작성'],
  'chat:stop': ['chat', '답변 중단'],
  'chat:decide': ['chat', '대화 제안 검토'],
  'chat:branch': ['chat', '대화 갈래 만들기'],
  'chat:save': ['chat', '답변 보관'],
  'chat:export': ['chat', '대화 내보내기'],
  'team:start': ['team', '협업 요청'],
  'team:approve': ['team', '협업 결과 승인'],
  'team:revise': ['team', '수정 요청'],
  'team:retry': ['team', '협업 다시 요청'],
  'team:cancel': ['team', '협업 중단'],
  'team:save': ['team', '협업 결과 보관'],
  'team:done': ['team', '협업 결과 도착'],
  'team:review': ['team', '협업 검토 요청'],
  'team:failed': ['team', '협업 중 오류'],
  'tasks:createBrief': ['tasks', '할 일 정리 요청'],
  'tasks:finishBrief': ['tasks', '할 일 정리 결과'],
  'tasks:save': ['tasks', '할 일 저장'],
  'tasks:move': ['tasks', '할 일 이동'],
  'tasks:archive': ['tasks', '할 일 보관 상태 변경'],
  'tasks:delete': ['tasks', '할 일 삭제'],
  'tasks:boardSave': ['tasks', '보드 저장'],
  'tasks:boardRemove': ['tasks', '보드 삭제'],
  'sekai:apply': ['tasks', '세카이에서 개인 티켓 가져오기'],
  'tasks:planeCommit': ['tasks', 'Plane에 변경 적용'],
  'calendar:save': ['calendar', '일정 저장'],
  'calendar:toggle': ['calendar', '일정 완료 상태 변경'],
  'calendar:delete': ['calendar', '일정 삭제'],
  'calendar:export': ['calendar', '일정 내보내기'],
  'ical:commit': ['calendar', '일정 파일 가져오기'],
  'knowledge:save': ['knowledge', '지식 저장'],
  'knowledge:createBrief': ['knowledge', '지식 정리 요청'],
  'knowledge:trash': ['knowledge', '지식을 휴지통으로 이동'],
  'knowledge:recover': ['knowledge', '지식 되살리기'],
  'knowledge:restore': ['knowledge', '지식 버전 복원'],
  'knowledge:purge': ['knowledge', '지식 완전 삭제'],
  'knowledge:publishWiki': ['knowledge', '위키에 지식 게시'],
  'evidence:save': ['files', '선택한 자료를 보관함에 저장'],
  'files:pick': ['files', '파일 가져오기'],
  'files:drop': ['files', '파일 전달'],
  'aibo:drop': ['files', '파일 전달'],
  'files:create': ['files', '파일 만들기'],
  'files:edit': ['files', '파일 수정'],
  'files:restore': ['files', '파일 버전 복원'],
  'files:organize': ['files', '파일 정리'],
  'files:organizeBatch': ['files', '여러 파일 정리'],
  'files:suggestGroups': ['files', '파일 분류 제안'],
  'files:applyGroups': ['files', '파일 분류 적용'],
  'files:undoGroups': ['files', '파일 분류 되돌리기'],
  'files:trash': ['files', '파일을 휴지통으로 이동'],
  'files:untrash': ['files', '파일 되살리기'],
  'files:purge': ['files', '파일 완전 삭제'],
  'files:export': ['files', '파일 내보내기'],
  'files:exportGroup': ['files', '묶음 내보내기'],
  'document:export': ['files', '문서 내보내기'],
  'image:read': ['files', '이미지 글자 읽기'],
  'surface:start': ['surface', '브라우저 또는 PC 연결'],
  'surface:preview': ['surface', '실행 내용 미리 보기'],
  'surface:commit': ['surface', '승인한 동작 실행'],
  'surface:back': ['surface', '이전 페이지로 이동'],
  'surface:cancel': ['surface', '동작 취소'],
  'connectors:discover': ['connectors', '외부 도구 목록 확인'],
  'connectors:refresh': ['connectors', '외부 도구 새로고침'],
  'connectors:commit': ['connectors', '승인한 외부 도구 실행'],
  'project:start': ['project', '프로젝트 열기'],
  'project:read': ['project', '프로젝트 파일 읽기'],
  'project:search': ['project', '프로젝트 검색'],
  'project:quote': ['project', '코드 발췌'],
  'focus:start': ['focus', '집중 시작'],
  'focus:pause': ['focus', '집중 일시 정지'],
  'focus:resume': ['focus', '집중 이어가기'],
  'focus:stop': ['focus', '집중 종료']
} as const satisfies Record<string, readonly [ActivityGroup, string]>

export type ActivityOp = keyof typeof operations
export function isActivityOp(op: string): op is ActivityOp {
  return Object.hasOwn(operations, op)
}

export function describeActivity(op: ActivityOp) {
  const [group, title] = operations[op]
  return { group, title, tool: activityGroups[group] }
}
export const activityOps = Object.keys(operations) as ActivityOp[]

export interface ActivityInput {
  op: string
  owner: string
  at: number
  duration: number
  outcome: 'done' | 'error'
  chatId?: string
  jobId?: string
  eventId?: string
  taskId?: string
  noteId?: string
}
export interface ActivityEntry extends ActivityInput {
  id: string
  op: ActivityOp
  hidden: boolean
}

export const retentionDays = [7, 30, 90, 180] as const
export interface ActivityPreferences {
  enabled: boolean
  days: (typeof retentionDays)[number]
  excluded: ActivityGroup[]
  searchable: boolean
}
export interface ActivitySettingsInfo {
  prefs: ActivityPreferences
  count: number
  hidden: number
  warning?: string
}
export interface ActivityPage extends ActivitySettingsInfo {
  entries: ActivityEntry[]
  total: number
  next?: string
}
export interface ActivityHit {
  id: string
  title: string
  excerpt: string
}
export interface ActivityDetail {
  entry: ActivityEntry
  related: ActivityEntry[]
}

export function elapsedLabel(duration: number) {
  if (duration < 1000) return duration < 1 ? '즉시' : Math.round(duration) + 'ms'
  if (duration < 60000) return +(duration / 1000).toFixed(1) + '초'
  const total = Math.floor(duration / 1000)
  const hours = Math.floor(total / 3600),
    minutes = Math.floor((total % 3600) / 60)
  if (hours) return hours + '시간' + (minutes ? ' ' + minutes + '분' : '')
  return minutes + '분' + (total % 60 ? ' ' + (total % 60) + '초' : '')
}

export const defaultPlanetariumPort = 18768
export interface PlanetSession {
  id: string
  agent: string
  title?: string
  first?: number
  last: number
  events: number
  tools: number
}
export interface PlanetList {
  connection: string
  sessions: PlanetSession[]
  clipped: boolean
}
export interface PlanetEvent {
  at: number
  type: 'request' | 'answer' | 'tool' | 'usage'
  action?: string
  failed: boolean
}
export interface PlanetPage {
  events: PlanetEvent[]
  more: boolean
}
