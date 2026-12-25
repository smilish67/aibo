import { z } from 'zod'
import { localCatalog } from '../local-catalog.ts'
import type { Way } from '../../agents/way.ts'
import type { Skill } from '../skills.ts'
import { canvasTools } from './canvas.ts'
import { dayTools } from './days.ts'
import { documentTools } from './documents.ts'
import { handTools } from './hands.ts'
import { issueTools } from './issues.ts'
import { lookTools } from './look.ts'
import { makeTools } from './make.ts'
import { memoryTools } from './memory.ts'
import { placeTools } from './places.ts'
import { researchTools } from './research.ts'
import { scheduledTools } from './scheduled.ts'
import { sessionTools } from './sessions.ts'
import { showTools } from './show.ts'
import { lesson, skillTools } from './skills.ts'
import { talkTools } from './talk.ts'
import type { Role, Running } from '../turn.ts'
import type { Place, Shared, Tool, Tools } from './tool.ts'
import { undoTools } from './undo.ts'
import { viewTools } from './views.ts'

// Everything Aibo can do, in one place. The rights to do it are checked where it is done.
const schema = ({ args }: Tool) => {
  const { $schema, ...parameters } = z.toJSONSchema(args, {
    io: 'input',
    // The word date says it all. The two hundred letters of its pattern are for whoever checks.
    override({ jsonSchema }) {
      if (jsonSchema.format === 'date') delete jsonSchema.pattern
    }
  })
  return parameters
}
export function toolbox(shared: Shared, know: Map<string, Skill>, place: Place) {
  const own: Tools = {
    ...lookTools(shared),
    ...showTools(shared),
    ...issueTools(shared),
    ...documentTools(shared),
    ...makeTools(place),
    ...talkTools(shared),
    ...memoryTools(shared),
    ...undoTools(shared),
    ...placeTools(shared),
    ...dayTools(shared),
    ...scheduledTools(shared),
    ...canvasTools(shared),
    ...viewTools(shared),
    ...researchTools(shared),
    ...sessionTools(shared),
    ...handTools(shared)
  }
  const tools = new Map(Object.entries(own).filter(([, spec]) => !spec.with || place[spec.with]))
  // Know-how about things it cannot do here would only lead it astray.
  const skills = new Map(
    [...know].filter(([, skill]) => !skill.tools.length || skill.tools.some((name) => tools.has(name)))
  )
  for (const [name, spec] of Object.entries(skillTools(shared, skills, signatures)))
    tools.set(name, spec)
  const about = ({ description }: Tool, role: Role) =>
    typeof description === 'string' ? description : description(place, role)
  const has = ({ roles }: Tool, role: Role) => !roles || roles.includes(role)
  /** The definitions of tools the agent has not got in front of it, short but complete. */
  function signatures(names: string[], role: Role) {
    const wanted = names.flatMap((name) => {
      const spec = tools.get(name)
      return spec && !spec.always && has(spec, role)
        ? [{ function: { name, description: about(spec, role), parameters: schema(spec) } }]
        : []
    })
    return wanted.length ? localCatalog(wanted as Parameters<typeof localCatalog>[0]) : ''
  }
  return {
    tools,
    skills,
    /** What belongs to this kind of thing, for whoever is about to make one. */
    async lesson(run: Running, kind: string) {
      const skill = [...skills.values()].find(({ kinds }) => kinds.includes(kind))
      return skill && lesson(shared, run, skill, signatures)
    },
    /** How a call has to look, for one that did not. */
    shape: (name: string) => {
      const spec = tools.get(name)!
      return localCatalog([
        { function: { name, description: '', parameters: schema(spec) as any } }
      ]).trim()
    },
    /** The list an agent gets. `atHand` is its own mark for what nearly every conversation needs.
     * An agent without such a mark has every tool in front of it. One that adds arguments of its own
     * would not even send a call that the definition forbids, and write all of it a second time. */
    list: ({ atHand, adds }: Pick<Way, 'atHand' | 'adds'> = {}, role: Role = 'talk') =>
      [...tools].flatMap(([name, spec]) => {
        if (!has(spec, role)) return []
        const { additionalProperties, ...open } = schema(spec) as Record<string, unknown>
        return {
          name,
          description: about(spec, role),
          inputSchema: adds ? open : schema(spec),
          ...(spec.always && atHand ? { _meta: atHand } : {})
        }
      })
  }
}
