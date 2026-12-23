import { z } from 'zod'
import { localCatalog } from '../local-catalog.ts'
import type { Skill } from '../skills.ts'
import { canvasTools } from './canvas.ts'
import { dayTools } from './days.ts'
import { documentTools } from './documents.ts'
import { handTools } from './hands.ts'
import { issueTools } from './issues.ts'
import { lookTools } from './look.ts'
import { memoryTools } from './memory.ts'
import { placeTools } from './places.ts'
import { researchTools } from './research.ts'
import { sessionTools } from './sessions.ts'
import { showTools } from './show.ts'
import { skillTools } from './skills.ts'
import { talkTools } from './talk.ts'
import type { Shared, Tool, Tools } from './tool.ts'
import { undoTools } from './undo.ts'
import { viewTools } from './views.ts'

// Everything Aibo can do, in one place. The rights to do it are checked where it is done.
export type Place = {
  /** The PC app, with its folders and sessions. */
  pc: boolean
  /** The agent has a web and a folder of its own. */
  own: boolean
  pages: boolean
  programs: boolean
  google: boolean
}

const schema = ({ args }: Tool) => {
  const { $schema, ...parameters } = z.toJSONSchema(args, { io: 'input' })
  return parameters
}
export function toolbox(shared: Shared, know: Map<string, Skill>, place: Place) {
  const own: Tools = {
    ...lookTools(shared),
    ...showTools(shared),
    ...issueTools(shared),
    ...documentTools(shared),
    ...talkTools(shared),
    ...memoryTools(shared),
    ...undoTools(shared),
    ...placeTools(shared),
    ...dayTools(shared),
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
  for (const [name, spec] of Object.entries(skillTools(skills, signatures))) tools.set(name, spec)
  /** The definitions of tools the agent has not got in front of it, short but complete. */
  function signatures(names: string[]) {
    const wanted = names.flatMap((name) => {
      const spec = tools.get(name)
      return spec && !spec.always
        ? [{ function: { name, description: spec.description, parameters: schema(spec) } }]
        : []
    })
    return wanted.length ? localCatalog(wanted as Parameters<typeof localCatalog>[0]) : ''
  }
  return {
    tools,
    skills,
    /** How a call has to look, for one that did not. */
    shape: (name: string) => {
      const spec = tools.get(name)!
      return localCatalog([
        { function: { name, description: '', parameters: schema(spec) as any } }
      ]).trim()
    },
    /** The list an agent gets. `atHand` is its own mark for what nearly every conversation needs.
     * An agent without such a mark has every tool in front of it. */
    list: (atHand?: Record<string, unknown>) =>
      [...tools].map(([name, spec]) => ({
        name,
        description: spec.description,
        inputSchema: schema(spec),
        ...(spec.always && atHand ? { _meta: atHand } : {})
      }))
  }
}
export type Toolbox = ReturnType<typeof toolbox>
