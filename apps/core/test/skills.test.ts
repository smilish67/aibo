import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ja } from '@aibo/words/ja'
import { ko } from '@aibo/words/ko'
import { zh } from '@aibo/words/zh'
// @ts-expect-error The script that packs the source is plain JavaScript without types.
import { eligible } from '../../../scripts/source-release.mjs'
import { memoryOf } from '../src/arcadia/vault.ts'
import { loadSkills, parseSkill, skillIndex, type Skill } from '../src/assistant/skills.ts'
import { toolbox } from '../src/assistant/tools/index.ts'
import { named } from '../src/assistant/tools/skills.ts'
import type { Shared } from '../src/assistant/tools/tool.ts'
import type { Running } from '../src/assistant/turn.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const shelf = join(root, 'apps/core/skills')
// Listing the tools asks nothing of the app, so the catalogue can be had without it.
const catalogue = (skills: Map<string, Skill>, dataRoot = '') =>
  toolbox({ ctx: { dataRoot } } as Shared, skills, {
    pc: true,
    own: true,
    pages: true,
    programs: true,
    google: true
  })
/** Tools the agent has of its own, which a skill may name as well. */
const agents = new Set(['run_command', 'search_web', 'read_url_content', 'view_file', 'generate_image'])

const filesUnder = async (folder: string) =>
  (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))

test('every skill that is shipped is in order', async () => {
  const skills = await loadSkills()
  assert.ok(skills.size)
  const { tools, list } = catalogue(skills)
  // A skill also explains what the arguments of a tool are for.
  const given = JSON.stringify(list({}, 'make').map(({ inputSchema }) => inputSchema))
  const known = (word: string) => tools.has(word) || agents.has(word) || given.includes(`"${word}":`)
  for (const skill of skills.values()) {
    for (const name of skill.tools) assert.ok(tools.has(name), `${skill.name} names no tool: ${name}`)
    const own = join(shelf, skill.name)
    const main = await readFile(join(own, 'SKILL.md'), 'utf8')
    for (const file of await filesUnder(own)) {
      const path = relative(own, file)
      if (path.startsWith('references')) {
        assert.ok(path.endsWith('.md'), `${skill.name}/${path} can't be read`)
        assert.ok(main.includes(basename(path, '.md')), `${skill.name}/SKILL.md says nothing of ${path}`)
      }
      if (!file.endsWith('.md')) continue
      for (const [, word] of (await readFile(file, 'utf8')).matchAll(/`([a-z]+(?:_[a-z]+)+)\b[^`\n]*`/g))
        assert.ok(known(word), `${skill.name}/${path} names no tool: ${word}`)
    }
  }
  assert.equal(skillIndex(skills).split('\n').length, skills.size)
})

test('every file of a skill goes into the published source, from which the app is made', async () => {
  for (const file of await filesUnder(shelf))
    assert.ok(eligible(relative(root, file)), 'left out: ' + relative(root, file))
})

async function folder(t: TestContext, files: Record<string, string>) {
  const made = await mkdtemp(join(tmpdir(), 'aibo-skills-'))
  t.after(() => rm(made, { recursive: true, force: true }))
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(made, path)), { recursive: true })
    await writeFile(join(made, path), text)
  }
  return made
}
const page = (name: string, description = 'For work.', body = 'How.', more = '') =>
  `---\nname: ${name}\ndescription: ${description}\n${more}---\n${body}\n`

test('a skill that is not in order says which file and why', async (t) => {
  const broken: [string, string, RegExp][] = [
    ['a', 'no front matter', /begins with its name and description/],
    ['a', '---\nname: a\n---\nHow.', /needs a name and a description/],
    ['a', page('a', ''), /needs a name and a description/],
    ['a', page('a', '>', 'How.', '  Long words.\n'), /every field on one line/],
    ['a', page('a', 'For work.', 'How.', 'a line of nothing\n'), /every field on one line/],
    ['A_b', page('A_b'), /small letters/],
    ['a'.repeat(65), page('a'.repeat(65)), /small letters/],
    ['a', page('b'), /called like its folder/],
    ['a', page('a', 'x'.repeat(1025)), /up to 1024/],
    ['a', page('a', 'For work.', 'line\n'.repeat(501)), /up to 500 lines/]
  ]
  for (const [name, text, why] of broken) {
    const made = await folder(t, { [name + '/SKILL.md']: text })
    await assert.rejects(loadSkills(made), (error: Error) => {
      assert.ok(error.message.startsWith(join(made, name, 'SKILL.md') + ': '), error.message)
      assert.match(error.message, why)
      return true
    })
  }
  const beside = await folder(t, { 'a/SKILL.md': page('a'), 'a/aibo.md': page('b') })
  await assert.rejects(loadSkills(beside), /aibo\.md: A skill is called like its folder/)
  await assert.rejects(loadSkills(await folder(t, { 'a/note.md': 'x' })), /a\/SKILL\.md: ENOENT/)
  const limits = await folder(t, {
    'a/SKILL.md': page('a', 'x'.repeat(1024), 'line\n'.repeat(500))
  })
  assert.equal((await loadSkills(limits)).size, 1)
  assert.equal(parseSkill('\uFEFF---\r\nname: a\r\ndescription: "b: c"\r\n---').description, 'b: c')
})

test('the way around the app is told in the names that stand on the screen', async () => {
  for (const server of [false, true]) {
    const page = (await loadSkills(undefined, server)).get('aibo')!.references.app
    const names = [...page.matchAll(/\[\[(.+?)\]\]/g)].map(([, name]) => name)
    assert.ok(names.includes('Today'))
    // A name that no catalogue knows stands nowhere on the screen.
    for (const known of [ko, ja, zh])
      assert.deepEqual(
        names.filter((name) => !known[name]),
        []
      )
    assert.match(named(page), /“오늘”/)
    assert.doesNotMatch(named(page), /\[\[|§/)
  }
})

test('read_skill brings a skill, its parts and the tools it needs', async (t) => {
  const made = await folder(t, {
    'plan/SKILL.md': page(
      'plan',
      'For plans.',
      'Cut it small. See references/long.md.',
      'metadata:\n  tools: set_up, read_skill\n'
    ),
    'plan/aibo.md': page('plan', 'For plans here.', 'With the tools here.', 'tools: put_away\n'),
    'plan/references/long.md': 'First.\n',
    'talk/SKILL.md': page('talk')
  })
  const skills = await loadSkills(made)
  const data = await folder(t, {})
  const read = catalogue(skills, data).tools.get('read_skill')!
  const a = { workspaceId: 'w', user: { id: 'u' } }
  const run = { skills: new Set<string>(), a, p: 'p1' } as unknown as Running
  const ask = (name: string, reference?: string) => read.run(run, { name, reference }, 'id')

  const whole = await ask('Plan')
  assert.equal(whole.status, 'result')
  assert.match(whole.text!, /^With the tools here\.\n\nCut it small/)
  assert.match(whole.text!, /complete definitions:/)
  assert.match(whole.text!, /set_up/)
  assert.match(whole.text!, /put_away/)
  // What the agent has at hand already is not told twice.
  assert.doesNotMatch(whole.text!, /read_skill/)
  assert.deepEqual([...run.skills], ['plan'])
  assert.equal(skills.get('plan')!.description, 'For plans here.')
  assert.doesNotMatch((await ask('talk')).text!, /definitions/)

  // A part is read when it is asked for, so it is as it stands on disk then.
  await writeFile(join(made, 'plan/references/long.md'), 'Second.\n')
  for (const name of ['long', 'references/long.md'])
    assert.deepEqual(await ask('plan', name), { status: 'result', text: 'Second.' })

  // What work of this kind has taught comes along with it, and nothing else that is known.
  const memory = memoryOf({ dataRoot: data } as Shared['ctx'], run.a)
  const lesson = (title: string, body: string) => ({ title, body, kind: 'lesson' as const })
  assert.doesNotMatch((await ask('talk')).text!, /has taught you/)
  await memory.save({ ...lesson('짧게', '세 줄이면 된다.'), when: '팀 방에서' }, undefined, {
    skill: 'talk'
  })
  await memory.save(lesson('다른 일', '상관없다.'), undefined, { skill: 'plan' })
  await memory.save(lesson('다른 프로젝트', '상관없다.'), { id: 'p2', name: 'B' }, { skill: 'talk' })
  assert.match(
    (await ask('talk')).text!,
    /\n\n# What working with this user has taught you about it\n- 짧게 \(팀 방에서\): 세 줄이면 된다\.$/
  )

  const unknown = await ask('cook')
  assert.deepEqual(
    [unknown.status, unknown.message],
    ['refused', 'There is no such skill. There are: plan, talk']
  )
  for (const name of ['short', 'constructor', '../SKILL'])
    assert.deepEqual(await ask('plan', name), {
      status: 'refused',
      message: 'It has these parts: long'
    })
  assert.equal((await ask('talk', 'long')).message, 'It has these parts: none')
})
