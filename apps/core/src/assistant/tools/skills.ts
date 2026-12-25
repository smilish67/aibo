import { tr } from '@aibo/words'
import { z } from 'zod'
import { memoryOf } from '../../arcadia/vault.ts'
import type { Skill } from '../skills.ts'
import { roleOf, type Role, type Running } from '../turn.ts'
import { refused, tool, type Shared } from './tool.ts'

type Definitions = (names: string[], role: Role) => string

/** A skill as it is read: how it goes, what working with this user has taught about it, and the tools
 * it needs. */
export async function lesson(
  { ctx }: Shared,
  run: Running,
  skill: Skill,
  definitions: Definitions,
  /** Not for whoever makes something: what was learned goes along with its task (arcadia/along.ts). */
  taught = false
): Promise<string> {
  run.skills.add(skill.name)
  const standing = !taught || run.a.among ? [] : await memoryOf(ctx, run.a).standing(run.p || undefined)
  const learned = standing
    .filter((m) => m.skill === skill.name)
    .slice(0, 12)
    .map((m) => `- ${m.title}${m.when ? ` (${m.when})` : ''}: ${m.body}`)
  const tools = definitions(skill.tools, roleOf(run.input))
  return [
    skill.body,
    ...(learned.length
      ? ['# What working with this user has taught you about it\n' + learned.join('\n')]
      : []),
    ...(tools ? ['Tools (server aibo), complete definitions:\n' + tools] : [])
  ].join('\n\n')
}

/** Where a page tells the way around the app, [[Inbox]] stands for what the screen of the user says. */
export const named = (page: string) => page.replace(/\[\[(.+?)\]\]/g, (_, name) => `“${tr(name)}”`)

/** Know-how, read when the work calls for it. */
export const skillTools = (shared: Shared, skills: Map<string, Skill>, definitions: Definitions) => ({
  read_skill: tool({
    always: true,
    description: (_, role) =>
      role === 'talk'
        ? 'How this app works and what a person can do in it, on the PC and on the phone: name aibo, reference app. Read it before you explain something about the app.'
        : 'Read how a kind of work is done well here, before you begin with it. It brings the definitions of the tools it needs along, so call those directly afterwards.',
    args: z.strictObject({
      name: z.string().trim().min(1).max(64).describe('From the list of skills'),
      reference: z.string().trim().min(1).max(64).optional().describe('A part the skill points to')
    }),
    async run(run, { name, reference }) {
      const skill = skills.get(name.toLowerCase())
      if (!skill) return refused('There is no such skill. There are: ' + [...skills.keys()].join(', '))
      if (!reference)
        return { status: 'result', text: await lesson(shared, run, skill, definitions, true) }
      const text = skill.references[reference.replace(/^references\/|\.md$/g, '')]
      return text
        ? { status: 'result', text: named(text) }
        : refused('It has these parts: ' + (Object.keys(skill.references).join(', ') || 'none'))
    }
  })
})
