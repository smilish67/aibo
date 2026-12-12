import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { idSchema } from '../../shared/domain'
import { dayOf, shift } from '../../shared/schedule'
import { placeWeek, type SlotRequest, type BlockPreview } from '../../shared/timeblocks'
import type { Guide } from './index'
import type { Planner } from '../planner'

const schema = z.strictObject({
  owner: idSchema,
  ids: z
    .array(z.uuid())
    .min(1)
    .max(12)
    .refine((ids) => new Set(ids).size === ids.length),
  first: z.string().regex(/^\d{4}-\d\d-\d\d$/),
  minutes: z.number().int().min(10).max(240)
})
const expired = '티켓이나 시간표가 바뀌었어요. 다시 추천받아 주세요.'
type Candidate = { request: SlotRequest; preview: BlockPreview; signature: string; expires: number }
export class TimeBlocks {
  private candidate?: Candidate
  constructor(
    readonly guide: Guide,
    readonly planner: Planner
  ) {}
  async evaluate(req: SlotRequest, now: number) {
    const store = this.planner.store
    const open = await this.guide.openTasks()
    const { timezone: zone, workspace } = store.settings
    const who = store.profile(req.owner)
    if (who.id !== store.active || !who.tools.includes('tasks') || !who.tools.includes('schedule'))
      throw Error('현재 캐릭터의 일정과 할 일 도구를 확인해 주세요.')
    const day = dayOf(now, zone)
    if (req.first < shift(day, -6) || req.first > shift(day, 365))
      throw Error('현재 주부터 1년 안의 주를 골라 주세요.')
    const events = store.list('events')
    const plan = workspace.plan
    const selected = open.filter((t) => req.ids.includes(t.id))
    const result = placeWeek(req, open, events, zone, plan, now)
    return { result, signature: JSON.stringify([who.id, who.rev, selected, zone, plan, result]) }
  }
  async invoke(op: string, data: unknown, now = Date.now()) {
    if (op === 'calendar:propose') {
      this.candidate = undefined
      const request = schema.parse(data)
      const { result, signature } = await this.evaluate(request, now)
      const preview = { ...result, token: randomUUID() }
      this.candidate = { request, preview, signature, expires: now + 300000 }
      return preview
    }
    if (op !== 'calendar:arrange') throw Error('지원하지 않는 시간표 동작이에요.')
    const { token } = z.strictObject({ token: z.uuid(), approved: z.literal(true) }).parse(data)
    const offer = this.candidate
    if (
      !offer ||
      offer.preview.token !== token ||
      offer.expires < now ||
      !offer.preview.drafts.length
    )
      throw Error(expired)
    this.candidate = undefined
    const { result, signature } = await this.evaluate(offer.request, now)
    if (signature !== offer.signature) throw Error(expired)
    return this.planner.store.tx(() =>
      result.drafts.map((draft) => {
        const { event } = this.planner.save({ draft })
        if (!event) throw Error(expired)
        return event
      })
    )
  }
}
