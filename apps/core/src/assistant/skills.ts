import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// How to do something well is written down in skills: Markdown that Aibo reads when the work calls
// for it, and not before. What it may do is decided elsewhere (docs/policy.md) and never in here.

export type Skill = {
  name: string
  /** What it is for and when to read it. The only part that is always in front of Aibo. */
  description: string
  /** The tools it works with. Their definitions come along with it. */
  tools: string[]
  body: string
  /** Longer parts it points to, by name. */
  references: Record<string, string>
}
const home = fileURLToPath(new URL('../../skills/', import.meta.url))

/** The front matter of agentskills.io: plain lines, and one level below `metadata`. */
export function parseSkill(source: string) {
  const [, head, body] = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(source) ?? []
  if (head === undefined) throw Error('A skill begins with its name and description')
  const fields: Record<string, string> = {}
  for (const line of head.split(/\r?\n/)) {
    const [, key, value] = /^\s*([\w-]+):\s*(.*)$/.exec(line) ?? []
    if (key) fields[key] = value.replace(/^(["'])(.*)\1$/, '$2')
    else if (line.trim()) throw Error('A skill keeps every field on one line: ' + line)
  }
  const { name, description, tools = '' } = fields
  if (!name || !description) throw Error('A skill needs a name and a description')
  return { name, description, tools: tools.split(/[\s,]+/).filter(Boolean), body: body.trim() }
}

export async function loadSkills(folder = home): Promise<Map<string, Skill>> {
  const skills = new Map<string, Skill>()
  for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a, b) =>
    a.name < b.name ? -1 : 1
  )) {
    if (!entry.isDirectory()) continue
    const own = join(folder, entry.name)
    const skill = parseSkill(await readFile(join(own, 'SKILL.md'), 'utf8'))
    if (skill.name !== entry.name) throw Error('A skill is called like its folder: ' + entry.name)
    const references: Record<string, string> = {}
    for (const file of await readdir(join(own, 'references')).catch(() => []))
      if (file.endsWith('.md'))
        references[file.slice(0, -3)] = (await readFile(join(own, 'references', file), 'utf8')).trim()
    // Know-how that others wrote stays as it is. How it goes with the tools here stands beside it.
    const here = await readFile(join(own, 'aibo.md'), 'utf8').catch(() => '')
    if (here) {
      const own = parseSkill(here)
      skill.description = own.description
      skill.tools.push(...own.tools)
      skill.body = own.body + '\n\n' + skill.body
    }
    skills.set(skill.name, { ...skill, references })
  }
  return skills
}
/** What stands in the instructions, one line for each. */
export const skillIndex = (skills: Map<string, Skill>) =>
  [...skills.values()].map(({ name, description }) => `- ${name}: ${description}`).join('\n')
