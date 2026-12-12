/** Only the selected fields of unambiguously personal Sekai tickets cross IPC. */
export const sekaiBatch = 40
export const sekaiState = {
  ready: '할 일',
  doing: '진행 중',
  paused: '보류',
  done: '완료'
}
export type SekaiState = keyof typeof sekaiState
export type SekaiSource = 'local' | 'file'
export type SekaiChoice = { key: string; schedule: boolean }
export type SekaiRow = {
  key: string
  title: string
  due: string
  state: SekaiState
  column: string
  // A partial import may continue only if both the source and task are unchanged.
  status: 'new' | 'resume' | 'saved' | 'duplicate' | 'changed'
  slot?: {
    original: string
    local: string
    blocked?: string
    start: number
    end: number
    allDay: boolean
  }
}
export type SekaiPreview = {
  token: string
  source: SekaiSource
  board: string
  assignee: string
  zone: string
  expires: number
  excluded: number
  rows: SekaiRow[]
}
export type SekaiResult = {
  tasks: number
  events: number
  resumed: number
  remaining: number
  partial: boolean
}
export function overlaps(a: SekaiRow, b: SekaiRow) {
  const x = a.slot,
    y = b.slot
  return !!(x && y && !x.allDay && !y.allDay && x.start < y.end && y.start < x.end)
}
