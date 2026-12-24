import { z } from 'zod'
import { memoryOf } from '../../arcadia/vault.ts'
import type { Skill } from '../skills.ts'
import { refused, tool, type Shared } from './tool.ts'

/** Know-how, read when the work calls for it. */
export const skillTools = (
  { ctx }: Shared,
  skills: Map<string, Skill>,
  definitions: (names: string[]) => string
) => ({
  read_skill: tool({
    always: true,
    description:
      'Read how a kind of work is done well here, before you begin with it. It brings the definitions of the tools it needs along, so call those directly afterwards.',
    args: z.strictObject({
      name: z.string().trim().min(1).max(64).describe('From the list of skills'),
      reference: z.string().trim().min(1).max(64).optional().describe('A part the skill points to')
    }),
    async run(run, { name, reference }) {
      const skill = skills.get(name.toLowerCase())
      if (!skill) return refused('There is no such skill. There are: ' + [...skills.keys()].join(', '))
      if (reference) {
        const text = skill.references[reference.replace(/^references\/|\.md$/g, '')]
        return text
          ? { status: 'result', text }
          : refused('It has these parts: ' + (Object.keys(skill.references).join(', ') || 'none'))
      }
      run.skills.add(skill.name)
      const standing = run.a.among ? [] : await memoryOf(ctx, run.a).standing(run.p || undefined)
      const learned = standing
        .filter((m) => m.skill === skill.name)
        .slice(0, 12)
        .map((m) => `- ${m.title}${m.when ? ` (${m.when})` : ''}: ${m.body}`)
      const tools = definitions(skill.tools)
      return {
        status: 'result',
        text: [
          skill.body,
          ...(learned.length
            ? ['# What working with this user has taught you about it\n' + learned.join('\n')]
            : []),
          ...(tools ? ['Tools (server aibo), complete definitions:\n' + tools] : [])
        ].join('\n\n')
      }
    }
  })
})
