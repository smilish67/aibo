import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { cp, lstat, open, readlink, rename, rm, rmdir, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { z } from 'zod'
import { git, homeFile, homeOn, linuxPath, removeFolder, windows, worktreeDestination } from './host.ts'

// Several agents in one folder get in each other's way, and in the way of what the person has not
// committed yet. So a session can work in a copy of the project: a Git worktree on a branch of its own
// that belongs to this session alone. What was made there comes into the project's folder as one merge,
// all of it or nothing, and never over something of the person. A copy nobody needs is taken off the
// disk. The repository keeps what was in it.

export const Copy = z.object({
  /** The checkout as this app reaches it, and the place of the project inside it. */
  root: z.string(),
  inside: z.string().default(''),
  branch: z.string(),
  /** The branch the project's folder was on. Empty when it was on none. */
  from: z.string().default(''),
  /** Something was made in it that the project does not have yet. */
  waits: z.literal(true).optional(),
  /** It is not on the disk at the moment. */
  away: z.literal(true).optional(),
  /** Its last commit holds what nobody had committed when it was put away. */
  rest: z.literal(true).optional(),
  /** The merge that brought it into the project last. */
  merge: z.string().optional(),
  /** All its merges that have not been taken out, oldest first. */
  merges: z.array(z.string()).optional(),
  /** Commits of the project that took a merge out again, oldest first. Git takes that work for being
   * in the project, so they are lifted before anything comes in the next time. */
  undone: z.array(z.string()).optional()
})
export type Copy = z.infer<typeof Copy>
/** The project's folder, which a copy belongs to. */
export type Home = { host: string; folder: string }

/** Why a copy could not be made, brought in or taken out again. Nothing was changed then. */
export class Obstacle extends Error {
  readonly statusCode = 409
  readonly extra: Record<string, unknown>
  constructor(
    readonly code:
      | 'copy_no_repository'
      | 'copy_no_commit'
      | 'copy_failed'
      | 'merge_busy'
      | 'merge_unfinished'
      | 'merge_conflict'
      | 'merge_in_the_way'
      | 'merge_other_branch'
      | 'merge_failed'
      | 'merge_held'
      | 'merge_half'
      | 'merge_gone',
    readonly files: string[] = [],
    readonly branch = ''
  ) {
    super(code)
    this.extra = { files: files.slice(0, 40), ...(branch && { branch }) }
  }
}

const minutes = 60_000
type Hand = (args: string[], most?: number) => Promise<string>
// A copy may lie deeper than the project, and without being told Git on Windows ends at 260 letters.
const deep = windows ? ['-c', 'core.longpaths=true'] : []
const hand =
  (host: string, folder: string): Hand =>
  (args, most) =>
    git(host, folder, ['-c', 'core.quotePath=false', ...deep, ...args], most)
const holds = (asked: Promise<unknown>) =>
  asked.then(
    () => true,
    () => false
  )
const commitOf = (at: Hand, name: string) =>
  at(['rev-parse', '--verify', '--quiet', name + '^{commit}']).catch(() => '')
const within = (at: Hand, commit: string, other: string) =>
  holds(at(['merge-base', '--is-ancestor', commit, other]))
const branchOf = (at: Hand) => at(['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '')
/** For commits of the app itself. Nobody is there to type a passphrase for a signature. */
async function signed(at: Hand) {
  const known = await at(['config', 'user.email']).catch(() => '')
  return [
    ...['-c', 'commit.gpgSign=false', '-c', 'merge.autoStash=false'],
    ...(known ? [] : ['-c', 'user.name=Aibo', '-c', 'user.email=aibo@localhost'])
  ]
}
const kept = (id: string) => 'refs/aibo/' + id.replace(/[^A-Za-z0-9_-]/g, '')
const folderAt = async (path: string) => !!(await stat(path).catch(() => undefined))?.isDirectory()
/** Somebody is in the middle of a merge, a revert, a cherry-pick or a rebase there. */
async function busy(at: Hand) {
  for (const head of ['MERGE_HEAD', 'REVERT_HEAD', 'CHERRY_PICK_HEAD'])
    if (await commitOf(at, head)) return true
  // Git may leave this one behind. During a rebase HEAD is on no branch.
  return !!(await commitOf(at, 'REBASE_HEAD')) && !(await branchOf(at))
}
/** A copy on its way off the disk. If the app stops in between, it is either there or gone, never half. */
const aside = (copy: Copy) => copy.root + '~'
const lines = (text: string) => text.split(/\r?\n/).filter(Boolean)
/** Where its agent works. */
export const folderOf = (copy: Copy) => resolve(copy.root, copy.inside)

/** What is not committed there, by path from the top of the repository. A new folder ends with `/`, or
 * with `all` only one that is a repository of its own. With `ignored` it is what Git leaves alone
 * instead. */
async function loose(at: Hand, ignored = false, untracked: 'normal' | 'all' = 'normal') {
  const said = await at([
    ...['status', '--porcelain=v2', '--untracked-files=' + untracked],
    ...(ignored ? ['--ignored'] : [])
  ])
  return lines(said).flatMap((line) => {
    if (line.startsWith('! ')) return ignored ? [line.slice(2)] : []
    if (ignored) return []
    if (line.startsWith('? ')) return [line.slice(2)]
    // Before the path stand eight facts for a change, nine for one that moved, ten for a conflict.
    const facts = { 1: 8, 2: 9, u: 10 }[line[0]]
    return facts && line[1] === ' ' ? [line.split(' ').slice(facts).join(' ').split('\t')[0]] : []
  })
}
/** Every file that differs, with a letter for what happened to it. */
async function changes(at: Hand, range: string[]) {
  const said = await at(['diff', '--name-status', ...range]).catch(() => '')
  return lines(said).map((line) => {
    const [mark, ...paths] = line.split('\t')
    return { mark: mark[0], paths }
  })
}
const told = (files: Awaited<ReturnType<typeof changes>>) =>
  files.map(({ mark, paths }) => mark + ' ' + paths.join(' → '))

async function reached(home: Hand, copy: Copy, commit: string) {
  if (await within(home, commit, 'HEAD')) return true
  return !!copy.from && within(home, commit, 'refs/heads/' + copy.from)
}
/** The commits that still keep work of this copy out of the project. */
async function standing(home: Hand, copy: Copy) {
  const still: string[] = []
  for (const commit of copy.undone ?? []) if (await reached(home, copy, commit)) still.push(commit)
  copy.undone = still.length ? still : undefined
  return still
}
async function inProject(home: Hand, copy: Copy, commit: string) {
  return !(await standing(home, copy)).length && reached(home, copy, commit)
}
const topOf = ({ folder }: Home, copy: Copy) =>
  resolve(folder, ...copy.inside.split('/').flatMap((part) => (part ? ['..'] : [])))
const onDisk = (path: string) =>
  lstat(path).then(
    () => true,
    () => false
  )

/** What Git ignores and the project still wants in every copy, such as its .env. Claude Code and Codex
 * read the same list for theirs. */
async function along(home: Home, copy: Copy) {
  const { host } = home
  const top = topOf(home, copy)
  const list = '.worktreeinclude'
  if (!(await stat(join(top, list)).catch(() => undefined))) return []
  const at = hand(host, top)
  const wanted = ['ls-files', '--others', '--ignored', '--directory', '--exclude-from=' + list]
  const named = lines(await at(wanted).catch(() => '')).slice(0, 400)
  if (!named.length) return []
  const paths = lines(await at(['check-ignore', '--', ...named]).catch(() => ''))
  for (const path of paths)
    await cp(join(top, path), join(copy.root, path), {
      recursive: true,
      force: false,
      errorOnExist: false,
      verbatimSymlinks: true,
      mode: constants.COPYFILE_FICLONE
    }).catch(() => {})
  return paths
}

/** Makes a copy from the last commit. Says what the person has not committed and what Git ignores,
 * because neither is in it. */
export async function makeCopy(dataRoot: string, home: Home, id: string) {
  const at = hand(home.host, home.folder)
  const top = await at(['rev-parse', '--show-toplevel']).catch(() => '')
  if (!top) throw new Obstacle('copy_no_repository')
  const inside = await at(['rev-parse', '--show-prefix'])
  // A folder inside a repository may be new to it as a whole.
  if (!(await holds(at(['rev-parse', '--verify', '--quiet', 'HEAD:' + inside]))))
    throw new Obstacle('copy_no_commit')
  const short = id.replace(/[^A-Za-z0-9]/g, '').slice(0, 8)
  // A branch called aibo leaves no room for others below that name.
  const taken = await commitOf(at, 'refs/heads/aibo')
  const work = process.env.AIBO_WORK_ROOT
  // The files of a Linux on this PC are slow to reach from the other side. The copy stays with them.
  const linux = /^\\\\(?:wsl\.localhost|wsl\$)\\/i.test(home.folder)
  const base = linux ? join(await homeOn(home.host), 'Aibo') : work && isAbsolute(work) ? work : dataRoot
  const copy: Copy = {
    root: join(base, 'copies', basename(top) + '-' + short),
    inside,
    branch: (taken ? 'aibo-' : 'aibo/') + short,
    from: await branchOf(at)
  }
  const [left, ignored] = await Promise.all([loose(at), loose(at, true)])
  try {
    const dest = await worktreeDestination(home.host, copy.root)
    await at(['worktree', 'add', '--quiet', '-b', copy.branch, '--', dest, 'HEAD'], 10 * minutes)
  } catch {
    throw new Obstacle('copy_failed')
  }
  const brought = await along(home, copy)
  return { copy, left, missing: ignored.filter((path) => !brought.includes(path)) }
}

/** What a program on Windows still holds goes the next time. */
async function clear({ host }: Home, copy: Copy) {
  if (await folderAt(aside(copy))) await removeFolder(host, aside(copy)).catch(() => {})
}

/** Brings a copy back to the disk, at the same place, where its agent finds the conversation again:
 * with what was in it, or fresh when the project has all of that. */
export async function takeUp(home: Home, copy: Copy, id: string) {
  if (!copy.away) {
    if (!(await folderAt(copy.root)) && (await folderAt(aside(copy))))
      await rename(aside(copy), copy.root)
    if (await folderAt(copy.root))
      return land(hand(home.host, copy.root)).catch(() => {
        throw new Obstacle('copy_failed')
      })
  }
  const at = hand(home.host, home.folder)
  try {
    await at(['worktree', 'prune'])
    // Its branch is there only when somebody else removed the folder, or went on with the branch.
    const branch = await commitOf(at, 'refs/heads/' + copy.branch)
    const start = (copy.waits && ((await commitOf(at, kept(id))) || branch)) || 'HEAD'
    if (branch && !(await within(at, branch, start))) copy.branch += '-' + randomBytes(2).toString('hex')
    if (start === 'HEAD') copy.from = await branchOf(at)
    const dest = await worktreeDestination(home.host, copy.root)
    await at(['worktree', 'add', '--quiet', '-B', copy.branch, '--', dest, start], 10 * minutes)
    if (copy.rest) await hand(home.host, copy.root)(['reset', '--quiet', 'HEAD~1'])
    await along(home, copy)
    copy.away = copy.rest = undefined
  } catch {
    throw new Obstacle('copy_failed')
  }
}

/** Whether there is work in a copy that the repository of the project would not get: what is inside
 * its submodules, and inside repositories that the copy only points to. */
async function holdsMore(host: string, copy: Copy, project: string) {
  const inIt = hand(host, copy.root)
  if (await onDisk(join(copy.root, '.gitmodules')))
    for (const line of lines(await inIt(['submodule', 'status', '--recursive'], 5 * minutes))) {
      // A `-` in front says that it was never filled.
      const [, path] = /^\s*[+U]?[0-9a-f]{40,} (.+?)(?: \([^()]*\))?$/.exec(line) ?? []
      if (!path) continue
      const inside = hand(host, join(copy.root, path))
      const own = await inside(['rev-list', '--count', 'HEAD', '--all', '--not', '--remotes'])
      if (own !== '0' || (await loose(inside, false, 'all')).length) return true
    }
  const ranges = [['HEAD'], [project + '...HEAD']]
  if (copy.merge) ranges.push([copy.merge + '^1', copy.merge])
  for (const range of ranges)
    for (const row of lines(await inIt(['diff', '--raw', '--no-renames', ...range]))) {
      const [facts, path] = row.split('\t')
      // A submodule has a file there that leads elsewhere, a repository of its own a folder.
      if (facts.split(' ')[1] === '160000' && (await folderAt(join(copy.root, path, '.git'))))
        return true
    }
  return false
}

/** Takes a copy off the disk. What was in it stays in the repository, under a name that shows up in no
 * list of branches. Only what Git ignores is gone. A copy that is still in use stays for now, and so
 * does one with work that the repository cannot keep. `keep` is asked to write down that it is away
 * before anything is deleted. */
export async function putAway(
  home: Home,
  copy: Copy,
  id: string,
  title: string,
  keep: () => Promise<unknown>
) {
  // Only ever a folder that was made here.
  if (basename(dirname(copy.root)) !== 'copies') return
  if (copy.away) return clear(home, copy)
  const at = hand(home.host, home.folder)
  // The app stopped after it had moved the folder and before it had written that down.
  if (!(await folderAt(copy.root)) && (await folderAt(aside(copy)))) await rename(aside(copy), copy.root)
  if (await folderAt(copy.root)) {
    const inIt = hand(home.host, copy.root)
    await land(inIt)
    const left = await loose(inIt, false, 'all')
    // The repository of somebody else would lose its files here.
    if (left.some((path) => path.endsWith('/'))) return
    if (await holdsMore(home.host, copy, await at(['rev-parse', 'HEAD']))) return
    await clear(home, copy)
    // Everything is kept while the folder is still in its place, so a failure leaves it usable.
    let committed = false
    const takeBack = async () => {
      if (!committed) return
      await inIt(['reset', '--quiet', 'HEAD~1'])
      copy.rest = undefined
    }
    try {
      if (left.length) {
        await inIt(['add', '--all'])
        await inIt([...(await signed(inIt)), 'commit', '--quiet', '--no-verify', '-m', title])
        committed = copy.rest = true
      }
      const last = await inIt(['rev-parse', 'HEAD'])
      await at(['update-ref', kept(id), last])
      copy.waits = (await inProject(at, copy, last)) ? undefined : true
    } catch (error) {
      await takeBack()
      throw error
    }
    // A program on Windows may hold it.
    if (!(await holds(rename(copy.root, aside(copy))))) return takeBack()
  }
  copy.away = true
  await keep()
  await clear(home, copy)
  await at(['worktree', 'prune']).catch(() => {})
  const own = 'refs/heads/' + copy.branch
  if (await within(at, own, kept(id))) await at(['branch', '-D', copy.branch]).catch(() => {})
}

/** Forgets what was kept of a copy, unless the project still lacks it. */
export async function forgetCopy(home: Home, copy: Copy, id: string) {
  if (!copy.waits) await hand(home.host, home.folder)(['update-ref', '-d', kept(id)])
}

/** What a copy has that the project does not, and which files of it nobody has committed. */
export async function madeIn(home: Home, copy: Copy, id: string) {
  const at = hand(home.host, home.folder)
  // Somebody may have removed the folder by hand. Then its branch still knows.
  const there = !copy.away && (await folderAt(copy.root))
  if (!there) {
    const last = copy.away ? kept(id) : 'refs/heads/' + copy.branch
    return { files: await waiting(at, copy, last), left: [] }
  }
  const inIt = hand(home.host, copy.root)
  await land(inIt)
  const tip = await inIt(['rev-parse', 'HEAD'])
  const [files, left] = await Promise.all([waiting(at, copy, tip), loose(inIt)])
  if (left.length || !(await inProject(at, copy, tip))) copy.waits = true
  else copy.waits = undefined
  return { files, left }
}
/** What the next merge would change in the project: what was taken out, and what came since. */
async function waiting(at: Hand, copy: Copy, tip: string) {
  const lifted: string[] = []
  for (const commit of await standing(at, copy))
    lifted.push(...told(await changes(at, [commit, commit + '^'])))
  return [...new Set([...lifted, ...told(await changes(at, ['HEAD...' + tip]))])]
}

/** A step in a copy that leaves no half done merge or revert behind when it stops. */
async function step(inIt: Hand, what: 'merge' | 'revert', args: string[], on: string) {
  try {
    await inIt(args, 5 * minutes)
  } catch {
    const files = lines(await inIt(['diff', '--name-only', '--diff-filter=U']).catch(() => ''))
    // A revert of what somebody has meanwhile taken out by hand has nothing left to do.
    const empty = what === 'revert' && !files.length && !(await loose(inIt)).length
    await inIt([what, '--abort']).catch(() => {})
    if (!empty) throw new Obstacle(files.length ? 'merge_conflict' : 'merge_failed', files, on)
  }
}

/** Stands in a copy while it is away from its branch, and says which that is. */
const lifting = 'refs/worktree/aibo-lift'
/** Brings a copy back to its branch, also one the app stopped in the middle of. */
async function land(inIt: Hand) {
  const branch = await inIt(['symbolic-ref', '--quiet', lifting]).catch(() => '')
  const was = branch.replace(/^refs\/heads\//, '') || (await commitOf(inIt, lifting))
  if (!was) return
  // The folder was clean when this began, so a revert under way there is the app's own.
  if (await commitOf(inIt, 'REVERT_HEAD')) await inIt(['reset', '--quiet', '--merge'])
  await inIt(['checkout', '--quiet', was])
  await inIt(['update-ref', '--no-deref', '-d', lifting])
}

/** Puts back what was taken out of the project: on top of the project's commit first, and that into the
 * branch of the copy. The other way round the work would vanish from the copy. */
async function lift(inIt: Hand, who: string[], before: string, undone: string[], on: string) {
  const branch = await inIt(['symbolic-ref', '--quiet', 'HEAD']).catch(() => '')
  await inIt(branch ? ['symbolic-ref', lifting, branch] : ['update-ref', lifting, 'HEAD'])
  let lifted: string
  try {
    await inIt(['checkout', '--quiet', '--detach', before])
    for (const commit of [...undone].reverse())
      await step(inIt, 'revert', [...who, 'revert', '--no-edit', commit], on)
    lifted = await inIt(['rev-parse', 'HEAD'])
  } finally {
    await land(inIt)
  }
  await step(inIt, 'merge', [...who, 'merge', '--quiet', '--no-edit', lifted], on)
}

/** Works on a commit of the project in a place of its own that is gone afterwards. Neither the folder of
 * the person nor the copy, where an agent may be at it, sees anything of that. */
async function apart<T>(home: Home, copy: Copy, commit: string, task: (there: Hand) => Promise<T>) {
  const at = hand(home.host, home.folder)
  const root = copy.root + '~undo'
  const clean = async () => {
    await removeFolder(home.host, root).catch(() => {})
    await at(['worktree', 'prune']).catch(() => {})
  }
  // The app may have stopped in the middle of the last one.
  await clean()
  try {
    const add = ['worktree', 'add', '--quiet', '--detach', '--']
    const dest = await worktreeDestination(home.host, root)
    await at([...add, dest, commit], 10 * minutes)
    return await task(hand(home.host, root))
  } finally {
    await clean()
  }
}

/** What of the person lies where these files would be written and is not committed, ignored or not. */
async function inTheWay(at: Hand, top: string, paths: string[]) {
  const meets = (mine: string, path: string) =>
    mine === path || path.startsWith(mine.endsWith('/') ? mine : mine + '/')
  const own = (await loose(at)).filter((mine) => paths.some((path) => meets(mine, path)))
  for (const mine of await loose(at, true))
    for (const path of paths)
      if (meets(mine, path) && (await onDisk(join(top, path)))) {
        own.push(mine)
        break
      }
  // One that Git no longer follows can be there both ways.
  return [...new Set(own)]
}
/** Why Git has stopped before it wrote anything. */
async function stoppedBy(at: Hand, top: string, files: { paths: string[] }[]) {
  const paths = files.flatMap((file) => file.paths)
  const own = await inTheWay(at, top, paths)
  // On Windows a program can keep a file to itself, and Git takes one that it cannot read for changed.
  const held: string[] = []
  for (const path of own) {
    try {
      await (await open(join(top, path))).close()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EBUSY') held.push(path)
    }
  }
  if (held.length) return new Obstacle('merge_held', held)
  return new Obstacle(own.length ? 'merge_in_the_way' : 'merge_failed', own)
}

/** Git puts a name with a quote, a backslash or a line end in quotes, as C writes a text. (Its other
 * way, with NUL between names, does not come through `run`.) */
const escapes: Record<string, string> = {
  a: '\x07',
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
  v: '\v'
}
const unquoted = (name: string) =>
  !name.startsWith('"')
    ? name
    : name
        .slice(1, -1)
        .replace(/\\([0-7]{3}|.)/g, (_, code: string) =>
          code.length === 3 ? String.fromCharCode(parseInt(code, 8)) : (escapes[code] ?? code)
        )
/** Windows takes no more than 32,000 letters in one command. */
function portions(paths: string[]) {
  const all: string[][] = []
  let room = 0
  for (const path of paths) {
    if (room < path.length + 3) {
      all.push([])
      room = 20_000
    }
    all.at(-1)!.push(path)
    room -= path.length + 3
  }
  return all
}
/** The folders above a path, the nearest first. */
const above = (path: string) =>
  path
    .split('/')
    .slice(0, -1)
    .map((_, i, parts) => parts.slice(0, parts.length - i).join('/'))

/** Changes the project's folder by one step of Git, all of it or nothing. Git writes one file after
 * the other and goes on past one that a program holds, so what a failed step has written is put back.
 * `from` and `to` say which files the step is about, and what it writes where there was none. */
async function whole(
  home: Home,
  copy: Copy,
  [from, to]: [string, string],
  step: () => Promise<unknown>
) {
  const top = topOf(home, copy)
  const git = hand(home.host, top)
  // A name is a name here, whatever signs it holds.
  const at: Hand = (args, most) => git(['--literal-pathspecs', ...args], most)
  const raw = lines(await at(['diff', '--raw', '--no-renames', '--no-abbrev', from, to]))
  const files = raw.flatMap((row) => {
    const [facts, name] = row.split('\t')
    const [was, mode, , blob] = facts.slice(1).split(' ')
    // A submodule is not a file that Git writes.
    return was === '160000' || mode === '160000' ? [] : [{ path: unquoted(name), mode, blob }]
  })
  const head = await at(['rev-parse', 'HEAD'])
  /** What the last commit has of these files. */
  const has = new Map<string, string>()
  for (const some of portions(files.map((file) => file.path)))
    for (const row of lines(await at(['ls-tree', '-r', 'HEAD', '--', ...some]))) {
      const [facts, name] = row.split('\t')
      has.set(unquoted(name), facts.split(' ')[2])
    }
  /** What differs from the last commit, in the folder or set aside for the next one. */
  const differ = async () => {
    const list = ['diff', '--name-only', '--no-renames']
    const both = await Promise.all([at([...list, 'HEAD']), at([...list, '--cached', 'HEAD'])])
    return new Set(both.flatMap(lines).map(unquoted))
  }
  const there = (path: string) => onDisk(join(top, path))
  // What is the person's already stays as it is, and so does every folder that stands already.
  const before = await differ()
  const mine = new Set<string>()
  const folders = new Set<string>()
  for (const { path } of files) {
    if (before.has(path) || (!has.has(path) && (await there(path)))) mine.add(path)
    if (!has.has(path))
      for (const folder of above(path))
        if (!folders.has(folder) && (await there(folder))) folders.add(folder)
  }
  try {
    await step()
  } catch (error) {
    if ((await at(['rev-parse', 'HEAD'])) !== head) throw error
    const now = await differ()
    const theirs = files.filter(({ path }) => !mine.has(path))
    const held = theirs.flatMap(({ path, blob }) =>
      has.has(path) && !now.has(path) && has.get(path) !== blob ? [path] : []
    )
    // A file is put back only when it is, to the letter, what Git was about to write. Anything else
    // was written by somebody in this very moment.
    const changed: string[] = []
    const written: string[] = []
    const left: string[] = []
    const settle = ({ path }: (typeof files)[number], same: boolean) => {
      if (same) (has.has(path) ? changed : written).push(path)
      else if (has.has(path)) left.push(path)
    }
    const plain: typeof files = []
    for (const file of theirs) {
      if (has.has(file.path) && !now.has(file.path)) continue
      const found = await lstat(join(top, file.path)).catch(() => undefined)
      // A folder there was made for new files, which go first.
      if (!found || found.isDirectory()) {
        if (has.has(file.path)) changed.push(file.path)
        else if (file.mode !== '000000') held.push(file.path)
      } else if (found.isFile()) plain.push(file)
      else if (found.isSymbolicLink())
        settle(
          file,
          (await readlink(join(top, file.path))) === (await at(['cat-file', 'blob', file.blob]))
        )
    }
    const blobs: string[] = []
    const printed = (paths: string[]) => at(['hash-object', '--', ...paths]).then(lines)
    for (const some of portions(plain.map((file) => file.path)))
      try {
        blobs.push(...(await printed(some)))
      } catch {
        // One of them cannot be read, and that one is not taken for Git's.
        for (const path of some) blobs.push((await printed([path]).catch(() => []))[0] ?? '')
      }
    for (const [i, file] of plain.entries()) settle(file, blobs[i] === file.blob)
    if (!changed.length && !written.length && !left.length) throw error
    // The new ones first, for one of them may stand where a folder or a file has to come back.
    for (const path of written) await rm(join(top, path)).catch(() => {})
    for (const some of portions(written))
      await at(['rm', '--cached', '--quiet', '--ignore-unmatch', '--', ...some]).catch(() => {})
    const made = [...new Set(written.flatMap(above))].filter((folder) => !folders.has(folder))
    for (const folder of made.sort((x, y) => y.length - x.length))
      await rmdir(join(top, folder)).catch(() => {})
    for (const some of portions(changed))
      await at(['checkout', '--quiet', 'HEAD', '--', ...some], 5 * minutes).catch(() => {})
    const still = await differ()
    left.push(...changed.filter((path) => still.has(path)))
    for (const path of written) if (await there(path)) left.push(path)
    if (left.length) throw new Obstacle('merge_half', left)
    // Why a step was stopped that took too long is not known.
    const stopped = error instanceof Obstacle || (error as Error).message === 'timed_out'
    if (!stopped && held.length) throw new Obstacle('merge_held', held)
    throw error
  }
}

/** Moves the project's folder on, from one commit to one that was made on top of it. Git stops before it
 * writes over a file that differs, and, being told so, over one that it ignores. */
async function forward(home: Home, copy: Copy, step: [string, string]) {
  const at = hand(home.host, home.folder)
  const onto = ['merge', '--quiet', '--ff-only', '--no-overwrite-ignore', step[1]]
  try {
    const who = await signed(at)
    await whole(home, copy, step, () => at([...who, ...onto], 5 * minutes))
  } catch (error) {
    if (error instanceof Obstacle) throw error
    throw await stoppedBy(at, topOf(home, copy), await changes(at, step))
  }
}

/** Brings what was made in a copy into the project's folder, as one merge. First everything is put
 * together inside the copy, so that a conflict never reaches the folder of the person. Nothing when
 * there is nothing to bring. */
export async function bringIn(home: Home, copy: Copy, title: string) {
  const at = hand(home.host, home.folder)
  const inIt = hand(home.host, copy.root)
  if (await busy(at)) throw new Obstacle('merge_busy')
  const on = await branchOf(at)
  if (on !== copy.from) throw new Obstacle('merge_other_branch', [], on)
  await land(inIt)
  // Its agent may have settled a merge and not committed it. That one is its own to finish.
  const left = await loose(inIt)
  if (left.length || (await busy(inIt))) throw new Obstacle('merge_unfinished', left)
  const before = await at(['rev-parse', 'HEAD'])
  const count = async (...range: string[]) => Number(await inIt(['rev-list', '--count', ...range]))
  const undone = await standing(at, copy)
  if (!undone.length && !(await count(before + '..HEAD'))) return void (copy.waits = undefined)
  const who = await signed(at)
  // Its own merges are not news to it, and neither is that its work was taken out.
  const behind = Math.max(0, (await count('--no-merges', 'HEAD..' + before)) - undone.length)
  const start = await inIt(['rev-parse', 'HEAD'])
  try {
    if (undone.length) await lift(inIt, who, before, undone, on)
    if (await count('HEAD..' + before))
      await step(inIt, 'merge', [...who, 'merge', '--quiet', '--no-edit', before], on)
    const tip = await inIt(['rev-parse', 'HEAD'])
    const files = await changes(at, [before, tip])
    const parents = ['-p', before, '-p', tip]
    const merge = await at([...who, 'commit-tree', tip + '^{tree}', ...parents, '-m', title])
    await forward(home, copy, [before, merge])
    copy.merges = [...(copy.merges ?? (copy.merge ? [copy.merge] : [])), merge].slice(-50)
    copy.merge = merge
    copy.waits = copy.undone = undefined
    /** Commits the project had got in the meantime. Nobody has tried both together yet. */
    return { files: told(files), behind, merge }
  } catch (error) {
    if (undone.length) await inIt(['reset', '--quiet', '--keep', start])
    throw error
  }
}

/** Takes one merge out of the project again, the last one when none is named. What was made stays in
 * the copy. */
export async function takeOut(home: Home, copy: Copy, id: string, merge = copy.merge) {
  const at = hand(home.host, home.folder)
  const brought = copy.merges ?? (copy.merge ? [copy.merge] : [])
  if (!merge || !brought.includes(merge) || !(await within(at, merge, 'HEAD')))
    throw new Obstacle('merge_gone')
  if (await busy(at)) throw new Obstacle('merge_busy')
  const on = await branchOf(at)
  if (on !== copy.from) throw new Obstacle('merge_other_branch', [], on)
  const before = await at(['rev-parse', 'HEAD'])
  // What a remote branch has would come back with the next pull, were it only cut off here.
  const shared = await at(['branch', '--remotes', '--contains', merge])
  if (!shared && before === merge) {
    const files = await changes(at, ['--no-renames', merge, merge + '^1'])
    // Git would write a file that comes back over one of the person that it ignores.
    const own: string[] = []
    for (const { mark, paths } of files)
      if (mark === 'A' && (await onDisk(join(topOf(home, copy), paths[0]))))
        if (!(await holds(at(['ls-files', '--error-unmatch', '--', ':(top,literal)' + paths[0]]))))
          own.push(paths[0])
    if (own.length) throw new Obstacle('merge_in_the_way', own)
    // What is kept already may hold more than this merge did.
    if (!(await within(at, merge + '^2', kept(id)))) await at(['update-ref', kept(id), merge + '^2'])
    try {
      // Leaves alone what the person has not committed, and stops when it cannot.
      const back = () => at(['reset', '--quiet', '--keep', merge + '^1'], 5 * minutes)
      await whole(home, copy, [merge, merge + '^1'], back)
    } catch (error) {
      if (error instanceof Obstacle) throw error
      throw await stoppedBy(at, topOf(home, copy), files)
    }
  } else {
    // Others have built on it since, or have it already, so it goes by a commit of its own. Like the
    // work itself that is put together elsewhere first, and only what is right comes into the folder.
    const revert = [...(await signed(at)), 'revert', '--no-edit', '-m', '1', merge]
    const after = await apart(home, copy, before, async (there) => {
      await step(there, 'revert', revert, on)
      return there(['rev-parse', 'HEAD'])
    }).catch((error) => {
      throw error instanceof Obstacle ? error : new Obstacle('merge_failed')
    })
    // Somebody has taken it out by hand already.
    if (after === before) throw new Obstacle('merge_gone')
    await forward(home, copy, [before, after])
    copy.undone = [...(copy.undone ?? []), after]
  }
  copy.waits = true
  copy.merges = brought.filter((one) => one !== merge)
  copy.merge = copy.merges.at(-1)
}

/** AGY asks about every folder it has not seen. A copy of a project that the person trusts there holds
 * nothing else, so for this one session it counts as trusted, too. Claude Code and Codex see that by
 * themselves. */
export async function vouch({ host, folder }: Home, copy: Copy) {
  const settings = await homeFile(host, '.gemini/antigravity-cli/settings.json')
  const seen = (path: string) => (host === 'local' ? path : linuxPath(path, host))
  const plain = (path: string) =>
    windows && host === 'local' ? path.replaceAll('/', '\\').toLowerCase() : path
  let trusted: unknown
  try {
    trusted = JSON.parse(settings).trustedWorkspaces
  } catch {}
  const known = z.array(z.string()).safeParse(trusted).data ?? []
  if (!known.some((path) => plain(path) === plain(seen(folder)))) return []
  return ['--settings', JSON.stringify({ trustedWorkspaces: [seen(folderOf(copy))] })]
}

const turns = new Map<string, Promise<unknown>>()
/** One after the other in the same project. Git lets in only one hand at a time. */
export function inTurn<T>({ host, folder }: Home, task: () => Promise<T>): Promise<T> {
  const key = host + '\0' + folder
  const mine = (turns.get(key) ?? Promise.resolve()).then(task, task)
  const over = holds(mine)
  turns.set(key, over)
  void over.then(() => turns.get(key) === over && turns.delete(key))
  return mine
}
