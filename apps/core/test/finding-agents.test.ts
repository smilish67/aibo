import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { binaries, finder, launch, machines, run } from '../src/desktop/host.ts'

const unix = { skip: process.platform === 'win32' }

async function program(file: string, says = '') {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, `#!/bin/sh\nprintf '${says}'\n`)
  await chmod(file, 0o700)
  return file
}

/** A home folder of its own, and a PATH on which there is nothing. */
async function home(t: TestContext) {
  const previous = process.env
  const before = previous.HOME
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aibo-find-')))
  // os.homedir also reads the native environment, independent of the JS object.
  previous.HOME = root
  process.env = { HOME: root, PATH: join(root, 'empty') }
  t.after(async () => {
    process.env = previous
    if (before === undefined) delete previous.HOME
    else previous.HOME = before
    await rm(root, { recursive: true, force: true })
  })
  return root
}

test('an agent in the own bin folder is found although PATH does not name it', unix, async (t) => {
  const root = await home(t)
  const agy = await program(join(root, '.local', 'bin', 'agy'))
  const [pc] = await machines(true)
  assert.deepEqual(pc.agents, ['agy'])
  assert.equal((await binaries('local')).get('agy'), agy)
})

test('an agent that brought itself up to date is still found and started', unix, async (t) => {
  const root = await home(t)
  const version = (n: number) => join(root, 'versions', String(n), 'codex')
  const link = join(root, '.local', 'bin', 'codex')
  await program(version(1), 'one')
  await mkdir(dirname(link), { recursive: true })
  await symlink(version(1), link)
  await machines(true)
  const start = async () => run(await launch('local', 'codex', [], root))
  assert.equal(await start(), 'one')
  await program(version(2), 'two')
  await rm(link)
  await symlink(version(2), link)
  await rm(join(root, 'versions', '1'), { recursive: true })
  assert.deepEqual((await machines())[0].agents, ['codex'])
  assert.equal(await start(), 'two')
})

/** The line that runs inside WSL, on a system that has no agent of its own. */
function search(root: string) {
  const system = '/usr/local/bin:/usr/bin:/bin:/home/linuxbrew/.linuxbrew/bin'
  assert.ok(finder.includes(system))
  const script = finder.replace(system, join(root, 'empty'))
  const found = spawnSync('/bin/sh', ['-c', script, 'aibo', 'agy', 'codex', 'claude'], {
    env: { HOME: root, PATH: join(root, 'empty') },
    encoding: 'utf8'
  })
  assert.deepEqual([found.status, found.stderr], [0, ''])
  return found.stdout
}

const inside = 'node_modules/@openai/codex/node_modules/@openai/codex-linux-x64/vendor/musl/bin/codex'
const hoisted = 'node_modules/@openai/codex-linux-x64/vendor/musl/bin/codex'
const managers = {
  nvm: '.nvm/versions/node/v22.1.0/lib',
  fnm: '.local/share/fnm/node-versions/v22.1.0/installation/lib',
  volta: '.volta/tools/image/packages/@openai/codex/lib',
  'the own npm folder': '.npm-global/lib',
  bun: '.bun/install/global'
}

test('inside WSL an empty home has no agent', unix, async (t) => {
  assert.equal(search(await home(t)), '')
})

for (const [name, lib] of Object.entries(managers))
  test('inside WSL Codex is found where it was installed with ' + name, unix, async (t) => {
    for (const layout of [inside, hoisted]) {
      const root = await home(t)
      const codex = await program(join(root, lib, layout))
      assert.equal(search(root), 'codex\t' + codex + '\n')
    }
  })

test(
  'inside WSL the Codex of a newer major Node is taken, and one in the own bin first',
  unix,
  async (t) => {
    const root = await home(t)
    const node = (version: string) => join(root, '.nvm/versions/node', version, 'lib', inside)
    await program(node('v20.1.0'))
    const newer = await program(node('v22.1.0'))
    assert.equal(search(root), 'codex\t' + newer + '\n')
    const own = await program(join(root, '.local', 'bin', 'codex'))
    assert.equal(search(root), 'codex\t' + own + '\n')
  }
)
