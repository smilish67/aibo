import { existsSync, readFileSync } from 'node:fs'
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
  /** Whoever makes something of this kind gets it without asking (makings.ts). */
  kinds: string[]
  body: string
  /** Longer parts it points to, by name. Each is read when somebody asks for it. */
  references: Record<string, string>
}
// The same place seen from the source and from the packaged app, which keeps the folders as they are.
const home = fileURLToPath(new URL('../../skills/', import.meta.url))

/** The front matter of agentskills.io: plain lines, and one level below `metadata`. */
export function parseSkill(source: string) {
  const [, head, body] =
    /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/.exec(source) ?? []
  if (head === undefined) throw Error('A skill begins with its name and description')
  const fields: Record<string, string> = {}
  for (const line of head.split(/\r?\n/)) {
    const [, key, value] = /^\s*([\w-]+):\s*(.*)$/.exec(line) ?? []
    // A YAML block would leave its mark as the value and its words on the lines below.
    if (key && !/^[>|][+-]?$/.test(value)) fields[key] = value.replace(/^(["'])(.*)\1$/, '$2')
    else if (line.trim()) throw Error('A skill keeps every field on one line: ' + line)
  }
  const { name, description, tools = '', kinds = '' } = fields
  if (!name || !description) throw Error('A skill needs a name and a description')
  const list = (names: string) => names.split(/[\s,]+/).filter(Boolean)
  return { name, description, tools: list(tools), kinds: list(kinds), body: (body ?? '').trim() }
}

/** A skill file that keeps the limits, or an error that says which file does not and why. */
async function readSkill(file: string, folder: string) {
  try {
    const skill = parseSkill(await readFile(file, 'utf8'))
    if (!/^[a-z0-9-]{1,64}$/.test(skill.name))
      throw Error('A name has up to 64 small letters, digits and hyphens: ' + skill.name)
    if (skill.name !== folder) throw Error('A skill is called like its folder: ' + skill.name)
    if (skill.description.length > 1024) throw Error('A description has up to 1024 characters')
    if (skill.body.split('\n').length > 500)
      throw Error('A skill has up to 500 lines. Move the longer parts into references')
    return skill
  } catch (error) {
    throw Error(`${file}: ${(error as Error).message}`, { cause: error })
  }
}

/** Listed at the start, read from disk each time one is asked for. */
async function referencesIn(folder: string, references: Record<string, string>) {
  const files = await readdir(folder).catch((error) => {
    if (error.code !== 'ENOENT') throw error
    return []
  })
  for (const file of files.sort())
    if (file.endsWith('.md'))
      Object.defineProperty(references, file.slice(0, -3), {
        enumerable: true,
        configurable: true,
        get: () => readFileSync(join(folder, file), 'utf8').trim()
      })
  return references
}

/** On a server, a part that speaks of the PC app gives way to the one in `references/server`. */
export async function loadSkills(folder = home, server = false): Promise<Map<string, Skill>> {
  const skills = new Map<string, Skill>()
  for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a, b) =>
    a.name < b.name ? -1 : 1
  )) {
    if (!entry.isDirectory()) continue
    const own = join(folder, entry.name)
    const skill = await readSkill(join(own, 'SKILL.md'), entry.name)
    // Know-how that others wrote stays as it is. How it goes with the tools here stands beside it.
    const beside = join(own, 'aibo.md')
    if (existsSync(beside)) {
      const here = await readSkill(beside, entry.name)
      skill.description = here.description
      skill.tools.push(...here.tools)
      skill.kinds.push(...here.kinds)
      skill.body = here.body + '\n\n' + skill.body
    }
    // Without a prototype, so that no name finds anything that is not a file.
    const parts = join(own, 'references')
    const references = await referencesIn(parts, Object.create(null))
    if (server) await referencesIn(join(parts, 'server'), references)
    skills.set(skill.name, { ...skill, references })
  }
  return skills
}
/** What stands in the instructions, one line for each. */
export const skillIndex = (skills: Map<string, Skill>) =>
  [...skills.values()].map(({ name, description }) => `- ${name}: ${description}`).join('\n')
