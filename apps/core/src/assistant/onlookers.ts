import type { AssistantLink } from '@aibo/protocol'
import { tr } from '@aibo/words'
import type { AskFrame } from './asks.ts'
import type { MakingFrame } from './makings.ts'
import type { Emit, Progress } from './progress.ts'
import type { ReadFrame } from './read-access.ts'
import type { WorkFrame } from './works.ts'

// There is one Aibo, whatever it is watched on. A request made on the PC can be followed on a
// phone, and one whose phone fell asleep goes on where it was when the phone is back.
export type Seen =
  | Progress
  /** It comes from something that is being made beside the talk. */
  | (Progress & { making: string })
  | MakingFrame
  | { type: 'turn'; id: string; prompt: string; mine: boolean }
  | {
      type: 'over'
      id: string
      text?: string
      links?: AssistantLink[]
      /** There will be no answer. */
      failed?: string
    }
  /** Something else the person may be looking at is no longer what it was. */
  | { type: 'changed'; at: 'asks' | 'sessions' }
type About = {
  id: string
  prompt: string
  /** The device it was asked on. */
  by: string
  workspaceId: string
  userId: string
  projectId: string
  areaId?: string
}
type Turn = About & { steps: Map<string, WorkFrame>; said?: Progress; hand?: Progress }
type Asked = About & { frame: AskFrame | ReadFrame }
type Onlooker = { device: string; tell: (frame: Seen) => void }

export function onlookers() {
  const turns = new Map<string, Turn>()
  const asked = new Map<string, Asked>()
  const watching = new Map<string, Set<Onlooker>>()
  const counting = new Set<{ userId: string; tell: () => void }>()
  const recount = (userId: string) => {
    for (const one of counting) if (one.userId === userId) one.tell()
  }
  const tell = (scope: string, frame: Seen | ((device: string) => Seen)) => {
    for (const one of watching.get(scope) ?? [])
      one.tell(typeof frame === 'function' ? frame(one.device) : frame)
  }
  const opening = (turn: Turn) => (device: string) => ({
    type: 'turn' as const,
    id: turn.id,
    prompt: turn.prompt,
    mine: turn.by === device
  })
  /** What still counts when the request it belongs to is over. */
  const lasting = (frame: Progress) => frame.type === 'answered' || frame.type === 'undo'
  return {
    /** To everyone who looks on, whoever asked. */
    tell,
    /** Everything the turn says goes to whoever asked, and to everyone who looks on. */
    begin(scope: string, about: About, emit?: Emit) {
      const turn: Turn = { ...about, steps: new Map() }
      turns.set(scope, turn)
      tell(scope, opening(turn))
      const now = () => turns.get(scope) === turn
      return {
        emit(frame: Progress) {
          emit?.(frame)
          if (frame.type === 'work') {
            turn.steps.delete(frame.step.id)
            turn.steps.set(frame.step.id, frame)
            if (turn.steps.size > 40) turn.steps.delete(turn.steps.keys().next().value!)
          } else if (frame.type === 'ask' || frame.type === 'read-access')
            asked.set(frame.id, { ...about, frame })
          else if (frame.type === 'answered') asked.delete(frame.id)
          else if (frame.type === 'speak') turn.said = frame
          else if (frame.type === 'hand') turn.hand = frame.on ? frame : undefined
          if (now() || lasting(frame)) tell(scope, frame)
          if (['ask', 'read-access', 'answered'].includes(frame.type)) recount(about.userId)
        },
        end(result: { text: string; links?: AssistantLink[] } | { failed: string }) {
          if (!now()) return
          turns.delete(scope)
          const over = { type: 'over' as const, id: turn.id }
          if ('failed' in result) return tell(scope, { ...over, failed: result.failed })
          const { text, links } = result
          tell(scope, { ...over, text, links })
        }
      }
    },
    watch(scope: string, device: string, say: Onlooker['tell']) {
      const one = { device, tell: say }
      const all = watching.get(scope) ?? new Set()
      watching.set(scope, all.add(one))
      const turn = turns.get(scope)
      if (turn) {
        say(opening(turn)(device))
        for (const frame of turn.steps.values()) say(frame)
        if (turn.hand) say(turn.hand)
        // The same number may stand in another project.
        for (const ask of asked.values())
          if (ask.id === turn.id && ask.projectId === turn.projectId && ask.userId === turn.userId)
            say(ask.frame)
        // Said while nobody was here. It is read, not spoken again.
        if (turn.said?.type === 'speak') say({ ...turn.said, quiet: true })
      }
      return () => {
        all.delete(one)
        if (!all.size && watching.get(scope) === all) watching.delete(scope)
      }
    },
    /** Questions that wait for this person, whichever project they came up in. */
    asking: (userId: string, workspaceId?: string) =>
      [...asked.values()]
        .filter((ask) => ask.userId === userId && (!workspaceId || ask.workspaceId === workspaceId))
        .map(({ frame, projectId, areaId, prompt }) => {
          const where = { projectId, areaId, prompt }
          if (frame.type === 'ask') {
            const { type: _, ...ask } = frame
            return { ...ask, ...where }
          }
          const { type: _, ...reading } = frame
          const [model] = reading.provider.split(' · ')
          const title = tr('Show it to {model}?', { model })
          return { ...reading, kind: 'read-access' as const, title, ...where }
        }),
    waits: (id: string) => asked.has(id),
    /** Tells when a question came up or was answered, in any project. */
    onAsks(userId: string, say: () => void) {
      const one = { userId, tell: say }
      counting.add(one)
      return () => void counting.delete(one)
    }
  }
}
