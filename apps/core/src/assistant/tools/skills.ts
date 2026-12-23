import { z } from 'zod'
import { refused, tool } from './tool.ts'
import type { Skill } from '../skills.ts'

/** Know-how, read when the work calls for it. */
export const skillTools = (skills: Map<string, Skill>, definitions: (names: string[]) => string) => ({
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
      const tools = definitions(skill.tools)
      return {
        status: 'result',
        text: skill.body + (tools ? '\n\nTools (server aibo), complete definitions:\n' + tools : '')
      }
    }
  })
})
