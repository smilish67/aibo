import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import {
  bringIn,
  folderOf,
  forgetCopy,
  inTurn,
  madeIn,
  makeCopy,
  Obstacle,
  putAway,
  takeOut,
  takeUp,
  vouch,
  type Copy,
  type Home
} from '../src/desktop/copies.ts'

// Real repositories in a folder of their own. Nothing here is on any network.
const id = '1a2b3c4d-0000-4000-8000-000000000000'
async function project(t: TestContext, files: Record<string, string> = { 'a.txt': 'one\n' }) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aibo-copies-')))
  const before = process.env.AIBO_WORK_ROOT
  process.env.AIBO_WORK_ROOT = join(root, 'work')
  t.after(async () => {
    if (before === undefined) delete process.env.AIBO_WORK_ROOT
    else process.env.AIBO_WORK_ROOT = before
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  })
  const folder = join(root, 'garden')
  const home = { host: 'local', folder }
  const git = (at: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Mina', '-c', 'user.email=mina@example.invalid', ...args], {
      cwd: at,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    }).trimEnd()
  const put = async (at: string, all: Record<string, string>) => {
    for (const [name, text] of Object.entries(all)) {
      await mkdir(join(at, name, '..'), { recursive: true })
      await writeFile(join(at, name), text)
    }
  }
  const commit = async (at: string, all: Record<string, string>, message = 'change') => {
    await put(at, all)
    git(at, 'add', '--all')
    git(at, 'commit', '-qm', message)
  }
  await mkdir(folder)
  git(folder, 'init', '-q', '-b', 'main')
  if (Object.keys(files).length) await commit(folder, files, 'first')
  // Git for Windows ends the lines it writes in its own way.
  const text = async (at: string, name: string) =>
    (await readFile(join(at, name), 'utf8')).replaceAll('\r\n', '\n')
  const there = (path: string) =>
    stat(path).then(
      () => true,
      () => false
    )
  /** Everything of the person's folder that must not move: where it is, and what lies around in it. */
  const state = () => [git(folder, 'rev-parse', 'HEAD'), git(folder, 'status', '--porcelain')]
  return {
    root,
    home,
    folder,
    git,
    put,
    commit,
    text,
    there,
    state,
    make: () => makeCopy(root, home, id)
  }
}
const away = (home: Home, copy: Copy, id: string, title: string) =>
  putAway(home, copy, id, title, async () => {})
const stops =
  (code: Obstacle['code'], ...files: string[]) =>
  (error: unknown) => {
    assert.ok(error instanceof Obstacle, String(error))
    assert.deepEqual([error.code, error.files], [code, files])
    return true
  }

test('a copy starts from the last commit and leaves the folder of the person alone', async (t) => {
  const { folder, git, put, commit, text, there, state, make } = await project(t)
  await commit(folder, {
    '.gitignore': '.env\nbuild/\nnode_modules/\n',
    '.worktreeinclude': '.env\nb.txt\n'
  })
  await put(folder, { 'a.txt': 'mine\n', '새 메모.txt': 'mine too\n', '.env': 'KEY=1\n' })
  await put(folder, { 'node_modules/x/index.js': '', 'build/out.js': '' })
  const hook = join(folder, '.git/hooks/post-checkout')
  await writeFile(hook, '#!/bin/sh\ntouch ' + folder + '/ran\n')
  await chmod(hook, 0o755)
  const before = state()
  const { copy, left, missing } = await make()
  assert.equal(copy.root, join(process.env.AIBO_WORK_ROOT!, 'copies', 'garden-1a2b3c4d'))
  assert.deepEqual([copy.branch, copy.from], ['aibo/1a2b3c4d', 'main'])
  assert.deepEqual(left, ['a.txt', '새 메모.txt'])
  // The project says itself that its .env belongs into every copy.
  assert.deepEqual(missing, ['build/', 'node_modules/'])
  assert.equal(await text(copy.root, 'a.txt'), 'one\n')
  assert.equal(await text(copy.root, '.env'), 'KEY=1\n')
  assert.equal(git(copy.root, 'status', '--porcelain'), '')
  assert.deepEqual(state(), before)
  assert.equal(await there(join(folder, 'ran')), false)
})

test('without a commit there is nothing to copy, and that is said', async (t) => {
  const { root, home, folder, git, put, commit, make } = await project(t, {})
  await assert.rejects(make(), stops('copy_no_commit'))
  await assert.rejects(makeCopy(root, { ...home, folder: root }, id), stops('copy_no_repository'))
  // A project may be one folder of a larger repository.
  await commit(folder, { 'apps/shop/a.txt': 'one\n', 'README.md': '' })
  await put(folder, { 'apps/new/b.txt': '' })
  await assert.rejects(
    makeCopy(root, { ...home, folder: join(folder, 'apps/new') }, id),
    stops('copy_no_commit')
  )
  git(folder, 'branch', 'aibo')
  const { copy } = await makeCopy(root, { ...home, folder: join(folder, 'apps/shop') }, id)
  assert.equal(folderOf(copy), join(copy.root, 'apps/shop'))
  assert.equal(copy.branch, 'aibo-1a2b3c4d')
})

test('what was made comes in as one merge, over nothing of the person, and goes out again', async (t) => {
  const { home, folder, git, put, commit, text, make } = await project(t, {
    'a.txt': 'one\n',
    'b.txt': 'b\n',
    'mine.txt': 'old\n'
  })
  const { copy } = await make()
  assert.equal(await bringIn(home, copy, 'Nothing yet'), undefined)
  await commit(copy.root, { 'a.txt': 'two\n' }, 'step 1')
  await commit(copy.root, { 'new/c.txt': 'c\n' }, 'step 2')
  git(copy.root, 'rm', '-q', 'b.txt')
  git(copy.root, 'commit', '-qm', 'step 3')
  await put(folder, { 'mine.txt': 'being written\n', 'note.txt': 'mine\n' })
  const [before, around] = [git(folder, 'rev-parse', 'HEAD'), git(folder, 'status', '--porcelain')]
  assert.deepEqual(await madeIn(home, copy, id), {
    files: ['M a.txt', 'D b.txt', 'A new/c.txt'],
    left: []
  })
  assert.equal(copy.waits, true)

  const done = await bringIn(home, copy, 'Two instead of one')
  assert.deepEqual(done, {
    files: ['M a.txt', 'D b.txt', 'A new/c.txt'],
    behind: 0,
    merge: copy.merge
  })
  assert.equal(copy.waits, undefined)
  assert.equal(await text(folder, 'a.txt'), 'two\n')
  assert.equal(git(folder, 'log', '--first-parent', '--format=%s'), 'Two instead of one\nfirst')
  assert.equal(git(folder, 'status', '--porcelain'), around)
  assert.equal(await text(folder, 'mine.txt'), 'being written\n')

  await takeOut(home, copy, id)
  assert.equal(git(folder, 'rev-parse', 'HEAD'), before)
  assert.equal(git(folder, 'status', '--porcelain'), around)
  assert.equal(await text(folder, 'mine.txt'), 'being written\n')
  assert.equal(copy.waits, true)
  await assert.rejects(takeOut(home, copy, id), stops('merge_gone'))
  assert.equal((await bringIn(home, copy, 'Once more'))?.files.length, 3)
})

test('the project went on in the meantime', async (t) => {
  const { home, folder, git, commit, text, make } = await project(t, {
    'a.txt': '1\n2\n3\n4\n5\n6\n7\n'
  })
  const { copy } = await make()
  await commit(copy.root, { 'a.txt': '1\n2\n3\n4\n5\n6\nseven\n' })
  await commit(folder, { 'a.txt': 'one\n2\n3\n4\n5\n6\n7\n', 'other.txt': '' })
  const done = await bringIn(home, copy, 'Seven')
  assert.deepEqual(done, { files: ['M a.txt'], behind: 1, merge: copy.merge })
  assert.equal(await text(folder, 'a.txt'), 'one\n2\n3\n4\n5\n6\nseven\n')
  // Somebody built on it. It goes out by a commit of its own, and theirs stays.
  await commit(folder, { 'later.txt': 'later\n' }, 'later')
  await takeOut(home, copy, id)
  assert.equal(await text(folder, 'a.txt'), 'one\n2\n3\n4\n5\n6\n7\n')
  assert.equal(await text(folder, 'later.txt'), 'later\n')
  assert.match(git(folder, 'log', '-1', '--format=%s'), /^Revert/)
  assert.equal(git(folder, 'status', '--porcelain'), '')
})

test('whatever stands in the way is named, and nothing has changed', async (t) => {
  const { home, folder, git, put, commit, state, make } = await project(t, {
    'a.txt': 'one\n',
    'b.txt': ''
  })
  const { copy } = await make()
  await commit(copy.root, { 'a.txt': 'two\n', '새 화면/c.txt': 'c\n' })
  await put(copy.root, { 'left.txt': '' })
  const unchanged = async (what: () => Promise<unknown>, ...reason: Parameters<typeof stops>) => {
    const before = [
      ...state(),
      git(copy.root, 'rev-parse', 'HEAD'),
      git(copy.root, 'status', '--porcelain')
    ]
    await assert.rejects(what(), stops(...reason))
    const after = [
      ...state(),
      git(copy.root, 'rev-parse', 'HEAD'),
      git(copy.root, 'status', '--porcelain')
    ]
    assert.deepEqual(after, before)
  }
  const bring = () => bringIn(home, copy, 'Two')
  await unchanged(bring, 'merge_unfinished', 'left.txt')
  await rm(join(copy.root, 'left.txt'))
  await put(folder, { 'a.txt': 'mine\n', 'b.txt': 'mine\n', '새 화면/c.txt': 'mine\n' })
  await unchanged(bring, 'merge_in_the_way', 'a.txt', '새 화면/')
  git(folder, 'add', '--all')
  git(folder, 'commit', '-qm', 'mine')
  await unchanged(bring, 'merge_conflict', 'a.txt', '새 화면/c.txt')
  git(folder, 'switch', '-qc', 'elsewhere')
  await unchanged(bring, 'merge_other_branch')
  git(folder, 'switch', '-q', 'main')

  // The one who made the change resolves it in the copy.
  assert.throws(() => git(copy.root, 'merge', '-q', 'main'))
  await commit(copy.root, { 'a.txt': 'mine and two\n', '새 화면/c.txt': 'both\n' }, 'both')
  assert.equal((await bring())?.behind, 0)
  await put(folder, { 'a.txt': 'going on\n' })
  await unchanged(() => takeOut(home, copy, id), 'merge_in_the_way', 'a.txt')
})

test('a copy leaves the disk and comes back as it was', async (t) => {
  const { home, folder, git, put, commit, text, there, make } = await project(t, {
    'a.txt': 'one\n',
    '.gitignore': 'cache/\n'
  })
  const { copy } = await make()
  const branches = () => git(folder, 'for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/aibo')
  await commit(copy.root, { 'b.txt': 'b\n' }, 'step')
  await put(copy.root, { 'a.txt': 'half\n', 'c.txt': 'new\n', 'cache/x': '' })
  const around = git(copy.root, 'status', '--porcelain')
  await away(home, copy, id, 'Half done')
  assert.equal(await there(copy.root), false)
  assert.equal(branches(), 'refs/aibo/' + id + '\nrefs/heads/main')
  assert.equal(git(folder, 'worktree', 'list').split('\n').length, 1)
  assert.deepEqual((await madeIn(home, copy, id)).files, ['M a.txt', 'A b.txt', 'A c.txt'])
  // What waits for the project is not forgotten with its session.
  await forgetCopy(home, copy, id)
  await away(home, copy, id, 'Again')
  await takeUp(home, copy, id)
  assert.equal(git(copy.root, 'status', '--porcelain'), around)
  assert.equal(await text(copy.root, 'a.txt'), 'half\n')
  assert.equal(git(copy.root, 'log', '--format=%s'), 'step\nfirst')
  await assert.rejects(bringIn(home, copy, 'Half done'), stops('merge_unfinished', 'a.txt', 'c.txt'))

  git(copy.root, 'commit', '-qam', 'a')
  await rm(join(copy.root, 'c.txt'))
  await bringIn(home, copy, 'Done')
  await away(home, copy, id, 'Done')
  assert.equal(copy.waits, undefined)
  await commit(folder, { 'd.txt': 'd\n' }, 'later')
  // Everything of it is in the project, so it begins again from there.
  await takeUp(home, copy, id)
  assert.equal(await text(copy.root, 'd.txt'), 'd\n')
  await away(home, copy, id, 'Nothing new')
  await forgetCopy(home, copy, id)
  assert.equal(branches(), 'refs/heads/main')
})

test('a copy is there or gone when the app stops halfway', async (t) => {
  const { home, folder, git, put, text, there, make } = await project(t)
  const { copy } = await make()
  await put(copy.root, { 'a.txt': 'half\n' })
  const written = { ...copy }
  // The app went off before it had written down that the copy is away.
  await assert.rejects(
    putAway(home, copy, id, 'Half', async () => {
      throw Error('off')
    })
  )
  assert.equal(await there(copy.root), false)
  await takeUp(home, written, id)
  assert.equal(await text(copy.root, 'a.txt'), 'half\n')
  assert.equal(git(copy.root, 'status', '--porcelain'), '')
  // It went off while it was deleting.
  await away(home, written, id, 'Half')
  await mkdir(join(copy.root + '~', 'left'), { recursive: true })
  await takeUp(home, written, id)
  await away(home, written, id, 'Half')
  assert.deepEqual([await there(copy.root), await there(copy.root + '~')], [false, false])
  assert.equal(git(folder, 'worktree', 'list').split('\n').length, 1)
})

test('the work survives an undo and a folder that somebody removed', async (t) => {
  const { home, folder, git, commit, text, there, make } = await project(t)
  const { copy } = await make()
  await commit(copy.root, { 'a.txt': 'two\n' })
  await bringIn(home, copy, 'Two')
  await away(home, copy, id, 'Two')
  await takeOut(home, copy, id)
  assert.equal(await text(folder, 'a.txt'), 'one\n')
  await takeUp(home, copy, id)
  assert.equal(await text(copy.root, 'a.txt'), 'two\n')
  await rm(copy.root, { recursive: true })
  await takeUp(home, copy, id)
  assert.equal(await text(copy.root, 'a.txt'), 'two\n')
  assert.deepEqual((await bringIn(home, copy, 'Two again'))?.files, ['M a.txt'])
  // Any other folder is never touched.
  await away(home, { ...copy, root: folder, away: undefined }, id, 'Two')
  assert.equal(await text(folder, 'a.txt'), 'two\n')
})

test('AGY trusts a copy as it trusts the project, for that session', async (t) => {
  const { root, home, folder, put, make } = await project(t)
  const name = process.platform === 'win32' ? 'USERPROFILE' : 'HOME'
  const before = process.env[name]
  process.env[name] = root
  t.after(() => void (process.env[name] = before))
  const { copy } = await make()
  assert.deepEqual(await vouch(home, copy), [])
  const trusts = (...folders: string[]) =>
    put(root, {
      '.gemini/antigravity-cli/settings.json': JSON.stringify({ trustedWorkspaces: folders })
    })
  await trusts(root)
  assert.deepEqual(await vouch(home, copy), [])
  await trusts(root, folder)
  assert.deepEqual(await vouch(home, copy), [
    '--settings',
    JSON.stringify({ trustedWorkspaces: [copy.root] })
  ])
})

test('two that finish at once come in one after the other', async (t) => {
  const { root, home, folder, git, commit, make } = await project(t)
  const { copy: first } = await make()
  const { copy: second } = await makeCopy(root, home, '5e6f7a8b')
  await commit(first.root, { 'first.txt': '' })
  await commit(second.root, { 'second.txt': '' })
  const both = await Promise.all([
    inTurn(home, () => bringIn(home, first, 'First')),
    inTurn(home, () => bringIn(home, second, 'Second'))
  ])
  assert.deepEqual(
    both.map((one) => one?.behind),
    [0, 1]
  )
  assert.equal(git(folder, 'log', '--first-parent', '--format=%s'), 'Second\nFirst\nfirst')
  assert.equal(git(folder, 'status', '--porcelain'), '')
})

test('L6: a file of the person that Git ignores is not written over, and is named', async (t) => {
  const { home, folder, git, put, commit, text, make } = await project(t, {
    '.gitignore': 'config.json\nlocal/\n'
  })
  await put(folder, { 'config.json': 'mine\n', 'local/keys': 'mine\n' })
  const { copy } = await make()
  const made = { '.gitignore': '', 'config.json': 'default\n', 'local/keys': 'default\n' }
  await commit(copy.root, made)
  const before = git(folder, 'rev-parse', 'HEAD')
  await assert.rejects(
    bringIn(home, copy, 'Defaults'),
    stops('merge_in_the_way', 'config.json', 'local/')
  )
  assert.equal(git(folder, 'rev-parse', 'HEAD'), before)
  assert.equal(await text(folder, 'config.json'), 'mine\n')
  assert.equal(await text(folder, 'local/keys'), 'mine\n')
})

test('L6: taking work out writes over no ignored file of the person either', async (t) => {
  const { home, folder, git, put, commit, text, make } = await project(t, { 'config.json': 'old\n' })
  const { copy } = await make()
  git(copy.root, 'rm', '-q', 'config.json')
  await commit(copy.root, { '.gitignore': 'config.json\n' })
  await bringIn(home, copy, 'No settings in Git')
  await put(folder, { 'config.json': 'mine\n' })
  await assert.rejects(takeOut(home, copy, id), stops('merge_in_the_way', 'config.json'))
  assert.equal(await text(folder, 'config.json'), 'mine\n')
})

test('C6: thousands of files at once are named, not taken for none', async (t) => {
  const { home, folder, commit, there, make } = await project(t)
  const { copy } = await make()
  const name = (i: number) => 'made/' + 'by-a-generator-with-long-names-'.repeat(3) + i + '.txt'
  await commit(copy.root, Object.fromEntries(Array.from({ length: 6000 }, (_, i) => [name(i), ''])))
  assert.equal((await madeIn(home, copy, id)).files.length, 6000)
  const done = await bringIn(home, copy, 'Many')
  assert.equal(done?.files.length, 6000)
  assert.equal(await there(join(folder, name(5999))), true)
})

test('L7: a copy with a repository somewhere inside a new folder stays on the disk', async (t) => {
  const { home, git, put, commit, text, make } = await project(t)
  const { copy } = await make()
  const inner = join(copy.root, 'apps', 'web')
  await mkdir(inner, { recursive: true })
  git(inner, 'init', '-q')
  await put(inner, { 'page.ts': 'not committed\n' })
  await away(home, copy, id, 'Web')
  assert.deepEqual([copy.away, await text(inner, 'page.ts')], [undefined, 'not committed\n'])
  await commit(inner, {})
  await away(home, copy, id, 'Web')
  assert.deepEqual([copy.away, await text(inner, 'page.ts')], [undefined, 'not committed\n'])
  // The same when the copy has committed it, which records no more than where it stands.
  git(copy.root, 'add', '--all')
  git(copy.root, 'commit', '-qm', 'pointer')
  await away(home, copy, id, 'Web')
  assert.deepEqual([copy.away, await text(inner, 'page.ts')], [undefined, 'not committed\n'])
})

test('L7: a copy that cannot be put away stays as it was', async (t) => {
  const { home, folder, git, put, text, there, make } = await project(t)
  const { copy } = await make()
  await put(copy.root, { 'a.txt': 'half\n' })
  const around = () => [git(copy.root, 'rev-parse', 'HEAD'), git(copy.root, 'status', '--porcelain')]
  const before = around()
  // Something else is at work on the index.
  const lock = join(git(copy.root, 'rev-parse', '--absolute-git-dir'), 'index.lock')
  await writeFile(lock, '')
  await assert.rejects(away(home, copy, id, 'Half'))
  await rm(lock)
  assert.deepEqual(around(), before)
  // The folder cannot be moved. On Windows it is enough that a program works in it.
  const program =
    process.platform === 'win32' && spawn('cmd.exe', ['/d', '/c', 'pause'], { cwd: copy.root })
  if (program) await once(program, 'spawn')
  else await writeFile(copy.root + '~', '')
  await away(home, copy, id, 'Half').finally(async () => {
    if (program && program.kill()) await once(program, 'exit')
  })
  assert.deepEqual([copy.away, copy.rest, ...around()], [undefined, undefined, ...before])
  assert.equal(await text(copy.root, 'a.txt'), 'half\n')
  assert.equal(await there(join(folder, '.git', 'worktrees')), true)
})

test('L7: submodules go with their copy only when nothing is in them alone', async (t) => {
  const { root, home, folder, git, commit, text, there, make } = await project(t)
  const lib = join(root, 'lib')
  await mkdir(lib)
  git(lib, 'init', '-q', '-b', 'main')
  await commit(lib, { 'l.txt': '1\n' })
  const local = ['-c', 'protocol.file.allow=always', 'submodule']
  git(folder, ...local, 'add', '-q', lib, 'lib')
  git(folder, 'commit', '-qm', 'lib')
  const { copy } = await make()
  const fill = () => git(copy.root, ...local, 'update', '--init', '-q')
  fill()
  await away(home, copy, id, 'Untouched')
  assert.deepEqual([copy.away, await there(copy.root)], [true, false])
  await takeUp(home, copy, id)
  fill()
  const inner = join(copy.root, 'lib')
  await writeFile(join(inner, 'l.txt'), 'not committed\n')
  await away(home, copy, id, 'Loose')
  assert.deepEqual([copy.away, await text(inner, 'l.txt')], [undefined, 'not committed\n'])
  git(inner, 'commit', '-qam', 'only here')
  await away(home, copy, id, 'Committed')
  assert.deepEqual([copy.away, await text(inner, 'l.txt')], [undefined, 'not committed\n'])
})

test('C2: each merge is taken out by itself', async (t) => {
  const { home, folder, commit, there, make } = await project(t)
  const { copy } = await make()
  await commit(copy.root, { 'first.txt': '1\n' })
  const first = (await bringIn(home, copy, 'First'))!.merge
  await commit(copy.root, { 'second.txt': '2\n' })
  const second = (await bringIn(home, copy, 'Second'))!.merge
  const has = () => Promise.all(['first.txt', 'second.txt'].map((f) => there(join(folder, f))))
  await takeOut(home, copy, id, first)
  assert.deepEqual(await has(), [false, true])
  await assert.rejects(takeOut(home, copy, id, first), stops('merge_gone'))
  await takeOut(home, copy, id, second)
  assert.deepEqual(await has(), [false, false])
})

test('C2: both merges taken out from the newest on keep both pieces of work', async (t) => {
  const { home, folder, commit, there, make } = await project(t)
  const { copy } = await make()
  await commit(copy.root, { 'first.txt': '1\n' })
  const first = (await bringIn(home, copy, 'First'))!.merge
  await commit(copy.root, { 'second.txt': '2\n' })
  await bringIn(home, copy, 'Second')
  await away(home, copy, id, 'Done')
  await takeOut(home, copy, id)
  await takeOut(home, copy, id, first)
  await takeUp(home, copy, id)
  assert.equal(await there(join(copy.root, 'second.txt')), true)
  await bringIn(home, copy, 'Both again')
  assert.equal(await there(join(folder, 'first.txt')), true)
  assert.equal(await there(join(folder, 'second.txt')), true)
})

test('C1: what was taken out from under later work can be brought in again', async (t) => {
  const { home, folder, git, commit, text, there, make } = await project(t)
  const { copy } = await make()
  await commit(copy.root, { 'a.txt': 'two\n', 'new.txt': 'n\n' })
  await bringIn(home, copy, 'Two')
  await commit(folder, { 'later.txt': 'later\n' })
  await takeOut(home, copy, id)
  assert.deepEqual((await madeIn(home, copy, id)).files, ['M a.txt', 'A new.txt'])
  assert.equal(copy.waits, true)
  // Also after its copy has been away.
  await away(home, copy, id, 'Two')
  assert.equal(copy.waits, true)
  await takeUp(home, copy, id)
  await commit(copy.root, { 'more.txt': 'm\n' })
  const done = await bringIn(home, copy, 'Two again')
  assert.deepEqual(done?.files, ['M a.txt', 'A more.txt', 'A new.txt'])
  assert.equal(await text(folder, 'a.txt'), 'two\n')
  assert.equal(await text(folder, 'later.txt'), 'later\n')
  assert.equal(await text(copy.root, 'new.txt'), 'n\n')
  assert.deepEqual([copy.undone, copy.waits], [undefined, undefined])
  // And out and in once more.
  await commit(folder, { 'latest.txt': '' })
  await takeOut(home, copy, id)
  assert.equal(await there(join(folder, 'new.txt')), false)
  assert.equal((await bringIn(home, copy, 'Third time'))?.files.length, 3)
  assert.equal(git(folder, 'status', '--porcelain'), '')
})

test('C2: a file that Git knew and that is only the person’s now survives an undo', async (t) => {
  const { home, folder, git, put, commit, text, state, make } = await project(t, {
    'settings.env': 'KEY=\n'
  })
  const { copy } = await make()
  await commit(copy.root, { 'settings.env': 'KEY=\nPORT=1\n' })
  await bringIn(home, copy, 'Port')
  // They stop tracking it, keep it on the disk and put the real key into it.
  git(folder, 'rm', '-q', '--cached', 'settings.env')
  await put(folder, { '.gitignore': 'settings.env\n', 'settings.env': 'KEY=real\n' })
  await assert.rejects(takeOut(home, copy, id), stops('merge_in_the_way', 'settings.env'))
  git(folder, 'add', '.gitignore')
  git(folder, 'commit', '-qm', 'ignore the settings')
  const before = state()
  await assert.rejects(takeOut(home, copy, id), stops('merge_conflict', 'settings.env'))
  assert.equal(await text(folder, 'settings.env'), 'KEY=real\n')
  assert.deepEqual(state(), before)
})

test('L6: taking work out from under later work follows a file that was renamed, whole or not at all', async (t) => {
  const { home, folder, git, commit, text, state, make } = await project(t, {
    'a.txt': '1\n2\n3\n4\n5\n6\n7\n',
    'shut/b.txt': 'one\n'
  })
  const { copy } = await make()
  await commit(copy.root, { 'a.txt': 'one\n2\n3\n4\n5\n6\n7\n', 'shut/b.txt': 'two\n' })
  await bringIn(home, copy, 'Two')
  git(folder, 'mv', 'a.txt', 'renamed.txt')
  await commit(folder, { 'renamed.txt': 'one\n2\n3\n4\n5\n6\nseven\n' }, 'rename')
  const before = state()
  if (process.platform !== 'win32') {
    const shut = join(folder, 'shut')
    await chmod(shut, 0o500)
    await assert
      .rejects(takeOut(home, copy, id), stops('merge_held', 'shut/b.txt'))
      .finally(() => chmod(shut, 0o700))
    assert.deepEqual(state(), before)
    assert.equal((await text(folder, 'renamed.txt')).slice(0, 4), 'one\n')
  }
  await takeOut(home, copy, id)
  // What came later stays.
  assert.equal(await text(folder, 'renamed.txt'), '1\n2\n3\n4\n5\n6\nseven\n')
  assert.equal(await text(folder, 'shut/b.txt'), 'one\n')
})

test('L6: an undo leaves the agent alone that is at work in the copy, and no folder behind', async (t) => {
  const { home, folder, git, put, commit, text, there, make } = await project(t)
  const { copy } = await make()
  await commit(copy.root, { 'new.txt': 'n\n' })
  await bringIn(home, copy, 'New')
  await commit(folder, { 'later.txt': '' })
  await put(copy.root, { 'new.txt': 'in the middle\n', 'next.txt': '' })
  const places = git(folder, 'worktree', 'list')
  // The app stopped in the middle of an earlier one.
  git(folder, 'worktree', 'add', '-q', '--detach', copy.root + '~undo', 'HEAD')
  await put(copy.root + '~undo', { 'left.txt': '' })
  await takeOut(home, copy, id)
  assert.equal(await there(join(folder, 'new.txt')), false)
  assert.equal(await text(copy.root, 'new.txt'), 'in the middle\n')
  assert.equal(git(copy.root, 'status', '--porcelain'), ' M new.txt\n?? next.txt')
  assert.equal(await there(copy.root + '~undo'), false)
  assert.equal(git(folder, 'worktree', 'list').split('\n').length, places.split('\n').length)
})

test('C4: what somebody has taken out by hand already is not taken out again', async (t) => {
  const { home, folder, git, commit, state, make } = await project(t)
  const { copy } = await make()
  await commit(copy.root, { 'new.txt': 'n\n' })
  await bringIn(home, copy, 'New')
  git(folder, 'revert', '--no-edit', '-m', '1', 'HEAD')
  const before = state()
  await assert.rejects(takeOut(home, copy, id), stops('merge_gone'))
  assert.deepEqual(state(), before)
})

test('C4: when what was taken out no longer fits, nothing changes', async (t) => {
  const { home, folder, git, commit, make } = await project(t)
  const { copy } = await make()
  await commit(copy.root, { 'a.txt': 'two\n' })
  await bringIn(home, copy, 'Two')
  await commit(folder, { 'later.txt': '' })
  await takeOut(home, copy, id)
  await commit(folder, { 'a.txt': 'three\n' })
  const where = () =>
    [folder, copy.root].flatMap((at) => [
      git(at, 'rev-parse', '--abbrev-ref', 'HEAD'),
      git(at, 'rev-parse', 'HEAD'),
      git(at, 'status', '--porcelain')
    ])
  const before = where()
  await assert.rejects(bringIn(home, copy, 'Two again'), stops('merge_conflict', 'a.txt'))
  assert.deepEqual(where(), before)
  assert.equal(copy.undone?.length, 1)
})

for (const what of ['revert', 'cherry-pick', 'merge', 'rebase'])
  test(`C2: nothing is brought in or taken out while the person is in a ${what}`, async (t) => {
    const { home, folder, git, put, commit, text, state, make } = await project(t, {
      'a.txt': 'one\n',
      'mine.txt': '1\n'
    })
    const { copy } = await make()
    await commit(copy.root, { 'a.txt': 'two\n' })
    await bringIn(home, copy, 'Two')
    await commit(copy.root, { 'next.txt': '' })
    git(folder, 'switch', '-qc', 'other')
    await commit(folder, { 'mine.txt': 'other\n' })
    git(folder, 'switch', '-q', 'main')
    await commit(folder, { 'mine.txt': '2\n' })
    await commit(folder, { 'mine.txt': '3\n' })
    const begin = {
      revert: ['revert', '--no-edit', 'HEAD~1'],
      'cherry-pick': ['cherry-pick', 'other'],
      merge: ['merge', 'other'],
      rebase: ['rebase', 'other']
    }[what]!
    assert.throws(() => git(folder, ...begin))
    await put(folder, { 'mine.txt': 'an hour of settling\n' })
    git(folder, 'add', 'mine.txt')
    const before = state()
    await assert.rejects(takeOut(home, copy, id), stops('merge_busy'))
    await assert.rejects(bringIn(home, copy, 'Next'), stops('merge_busy'))
    assert.deepEqual(state(), before)
    assert.equal(await text(folder, 'mine.txt'), 'an hour of settling\n')
  })

test('L6: a merge its agent has not concluded is not thrown away', async (t) => {
  const { home, git, commit, make } = await project(t)
  const { copy } = await make()
  git(copy.root, 'switch', '-qc', 'side')
  await commit(copy.root, { 'a.txt': 'side\n' })
  git(copy.root, 'switch', '-q', copy.branch)
  await commit(copy.root, { 'a.txt': 'own\n' })
  assert.throws(() => git(copy.root, 'merge', 'side'))
  git(copy.root, 'checkout', '--ours', 'a.txt')
  git(copy.root, 'add', 'a.txt')
  await assert.rejects(bringIn(home, copy, 'Own'), stops('merge_unfinished'))
  git(copy.root, 'rev-parse', '--verify', 'MERGE_HEAD')
})

test('C2: what was already pushed is taken out by a commit, so that a pull does not bring it back', async (t) => {
  const { root, home, folder, git, commit, text, make } = await project(t)
  const remote = join(root, 'remote.git')
  git(root, 'init', '-q', '--bare', '-b', 'main', remote)
  git(folder, 'remote', 'add', 'origin', remote)
  git(folder, 'push', '-qu', 'origin', 'main')
  const { copy } = await make()
  await commit(copy.root, { 'a.txt': 'two\n' })
  await bringIn(home, copy, 'Two')
  git(folder, 'push', '-q')
  await takeOut(home, copy, id)
  git(folder, 'pull', '-q', '--no-rebase', '--no-edit')
  assert.equal(await text(folder, 'a.txt'), 'one\n')
  assert.match(git(folder, 'log', '-1', '--format=%s'), /^Revert/)
  assert.equal((await bringIn(home, copy, 'Two again'))?.files.length, 1)
  assert.equal(await text(folder, 'a.txt'), 'two\n')
})

// A folder that nobody may write in stands for a file that a program holds. Windows has no such folder.
const locked = { skip: process.platform === 'win32' || process.getuid?.() === 0 }
const many = Object.fromEntries(
  Array.from({ length: 500 }, (_, i) => ['made/' + 'long-name-'.repeat(8) + i, i + '\n'])
)
for (const how of ['brought in', 'taken out by cutting back', 'taken out by a commit'])
  test(`L6: work is ${how} whole or not at all when a file cannot be replaced`, locked, async (t) => {
    const { home, folder, git, put, commit, there, make } = await project(t, {
      'apps/a.txt': 'one\n',
      'apps/:odd [1].txt': 'one\n',
      'apps/「말」 "q".txt': 'one\n',
      'apps/locked/b.txt': 'one\n',
      'apps/gone.txt': 'gone\n',
      'apps/file': 'a file\n',
      'apps/folder/f.txt': 'in a folder\n',
      'mine.txt': 'old\n'
    })
    const inner = { ...home, folder: join(folder, 'apps') }
    const { copy } = await makeCopy(join(folder, '..'), inner, id)
    git(copy.root, 'rm', '-qr', 'apps/gone.txt', 'apps/file', 'apps/folder')
    await commit(copy.root, {
      // What was a file is a folder now, and the other way round.
      'apps/file/now.txt': 'in a folder\n',
      'apps/folder': 'a file\n',
      ...many,
      'apps/a.txt': 'two\n',
      'apps/:odd [1].txt': 'two\n',
      ...(process.platform === 'win32' ? {} : { 'apps/「말」 "q".txt': 'two\n' }),
      'apps/locked/b.txt': 'two\n',
      'apps/new/deep/c.txt': 'c\n'
    })
    if (how !== 'brought in') await bringIn(inner, copy, 'Two')
    if (how === 'taken out by a commit') await commit(folder, { 'later.txt': '' })
    await put(folder, { 'mine.txt': 'being written\n' })
    const around = () => [
      git(folder, 'rev-parse', 'HEAD'),
      git(folder, 'status', '--porcelain', '--untracked-files=all')
    ]
    const before = around()
    const made = await there(join(folder, 'made'))
    const shut = join(folder, 'apps/locked')
    await chmod(shut, 0o500)
    const step = () => (how === 'brought in' ? bringIn(inner, copy, 'Two') : takeOut(inner, copy, id))
    await assert
      .rejects(step(), stops('merge_held', 'apps/locked/b.txt'))
      .finally(() => chmod(shut, 0o700))
    assert.deepEqual(around(), before)
    assert.equal(await there(join(folder, 'made')), made)
    await step()
    assert.equal(git(folder, 'status', '--porcelain'), 'M mine.txt'.padStart(11))
  })

test('L6: when what Git wrote cannot be put back either, that is said', locked, async (t) => {
  const { home, folder, git, commit, make } = await project(t, {
    'a.txt': 'one\n',
    'locked/b.txt': 'one\n',
    '.gitattributes': 'a.txt filter=once\n'
  })
  const { copy } = await make()
  await commit(copy.root, { 'a.txt': 'two\n', 'locked/b.txt': 'two\n' })
  // Writes the file a first time and not a second.
  const flag = join(folder, '.git', 'written')
  git(folder, 'config', 'filter.once.smudge', `test ! -e '${flag}' && touch '${flag}' && cat`)
  git(folder, 'config', 'filter.once.clean', 'cat')
  git(folder, 'config', 'filter.once.required', 'true')
  const shut = join(folder, 'locked')
  await chmod(shut, 0o500)
  await assert
    .rejects(bringIn(home, copy, 'Two'), stops('merge_half', 'a.txt'))
    .finally(() => chmod(shut, 0o700))
})

test(
  'C2: what somebody writes in the very moment that Git fails is not thrown away',
  locked,
  async (t) => {
    const { home, folder, git, commit, text, make } = await project(t, {
      'a.txt': 'one\n',
      'b.txt': 'one\n',
      'locked/c.txt': 'one\n',
      'z.txt': 'one\n',
      '.gitattributes': 'z.txt filter=somebody\n'
    })
    const { copy } = await make()
    await commit(copy.root, {
      'a.txt': 'two\n',
      'b.txt': 'two\n',
      'locked/c.txt': 'two\n',
      'z.txt': 'two\n'
    })
    // Git writes a.txt first. By the time it comes to z.txt somebody has written there, too.
    git(folder, 'config', 'filter.somebody.smudge', `echo theirs > '${join(folder, 'a.txt')}' && cat`)
    git(folder, 'config', 'filter.somebody.clean', 'cat')
    const shut = join(folder, 'locked')
    await chmod(shut, 0o500)
    await assert
      .rejects(bringIn(home, copy, 'Two'), stops('merge_half', 'a.txt'))
      .finally(() => chmod(shut, 0o700))
    assert.equal(await text(folder, 'a.txt'), 'theirs\n')
    assert.equal(await text(folder, 'b.txt'), 'one\n')
  }
)

for (const [shares, old] of [
  ['None', false],
  ['None', true],
  ['Read', true]
] as const)
  test(
    `L6: a file that a program on Windows holds keeps all of the work out (${shares}, ${old ? 'old' : 'new'})`,
    { skip: process.platform !== 'win32' },
    async (t) => {
      const { home, folder, git, commit, text, state, make } = await project(t, {
        'a.txt': 'one\n',
        'z.txt': 'one\n'
      })
      // Git reads a file again that is as new as what it knows about it, and goes by its time later.
      if (old) {
        for (const name of ['a.txt', 'z.txt']) await utimes(join(folder, name), 1e9, 1e9)
        git(folder, 'status', '--short')
      }
      const { copy } = await make()
      await commit(copy.root, { 'a.txt': 'two\n', 'z.txt': 'two\n', 'new.txt': 'n\n' })
      const script = `$f=[IO.File]::Open($env:HELD,'Open','Read','${shares}'); 'held'; [Console]::ReadLine()`
      const program = spawn('powershell.exe', ['-NoProfile', '-Command', script], {
        env: { ...process.env, HELD: join(folder, 'z.txt') }
      })
      await once(program.stdout, 'data')
      const before = state()
      const letGo = async () => {
        program.stdin.end('\n')
        await once(program, 'exit')
      }
      await assert.rejects(bringIn(home, copy, 'Two'), stops('merge_held', 'z.txt')).finally(letGo)
      assert.deepEqual(state(), before)
      assert.equal(await text(folder, 'a.txt'), 'one\n')
      // Once the program has let go of it, everything comes in.
      assert.equal((await bringIn(home, copy, 'Two'))!.files.length, 3)
      assert.equal((await text(folder, 'z.txt')).trim(), 'two')
    }
  )

// What is left when the app stops while it puts back a work that was taken out: the copy is on the
// project's commit and not on its branch. A hook cannot stop Git there, so the mark is set by hand.
for (const found of ['taken up', 'looked at', 'put away', 'brought in'])
  test(`L7: a copy the app stopped in the middle of is back on its branch when ${found}`, async (t) => {
    const { home, folder, git, commit, there, make } = await project(t)
    const { copy } = await make()
    await commit(copy.root, { 'work.txt': '1\n' })
    await bringIn(home, copy, 'Work')
    await commit(folder, { 'later.txt': '' })
    await takeOut(home, copy, id)
    await commit(copy.root, { 'more.txt': '2\n' })
    git(copy.root, 'symbolic-ref', 'refs/worktree/aibo-lift', 'refs/heads/' + copy.branch)
    git(copy.root, 'checkout', '-q', '--detach', git(folder, 'rev-parse', 'HEAD'))
    // It was in the middle of reverting the revert.
    git(copy.root, 'revert', '--no-commit', 'HEAD')
    const branch = copy.branch
    if (found === 'looked at') await madeIn(home, copy, id)
    if (found === 'put away') await away(home, copy, id, 'Work')
    if (found === 'taken up' || found === 'put away') await takeUp(home, copy, id)
    if (found !== 'brought in') {
      assert.equal(git(copy.root, 'symbolic-ref', '--short', 'HEAD'), branch)
      assert.equal(await there(join(copy.root, 'more.txt')), true)
    }
    await bringIn(home, copy, 'Again')
    assert.equal(copy.branch, branch)
    assert.equal(await there(join(folder, 'work.txt')), true)
    assert.equal(await there(join(folder, 'more.txt')), true)
  })
