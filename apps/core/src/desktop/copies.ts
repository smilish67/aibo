import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { cp, rename, stat } from 'node:fs/promises'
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
  merge: z.string().optional()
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
      | 'merge_unfinished'
      | 'merge_conflict'
      | 'merge_in_the_way'
      | 'merge_other_branch'
      | 'merge_failed'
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
/** A copy on its way off the disk. If the app stops in between, it is either there or gone, never half. */
const aside = (copy: Copy) => copy.root + '~'
const lines = (text: string) => text.split(/\r?\n/).filter(Boolean)
/** Where its agent works. */
export const folderOf = (copy: Copy) => resolve(copy.root, copy.inside)

/** What is not committed there, by path from the top of the repository. A new folder ends with `/`.
 * With `ignored` it is what Git leaves alone instead. */
async function loose(at: Hand, ignored = false) {
  const said = await at([
    ...['status', '--porcelain=v2', '--untracked-files=normal'],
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

async function inProject(home: Hand, copy: Copy, commit: string) {
  if (await within(home, commit, 'HEAD')) return true
  return !!copy.from && within(home, commit, 'refs/heads/' + copy.from)
}

/** What Git ignores and the project still wants in every copy, such as its .env. Claude Code and Codex
 * read the same list for theirs. */
async function along({ host, folder }: Home, copy: Copy) {
  const top = resolve(folder, ...copy.inside.split('/').flatMap((part) => (part ? ['..'] : [])))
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
    if (await folderAt(copy.root)) return
    if (await folderAt(aside(copy))) return rename(aside(copy), copy.root)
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

/** Takes a copy off the disk. What was in it stays in the repository, under a name that shows up in no
 * list of branches. Only what Git ignores is gone. A copy that is still in use stays for now. `keep` is
 * asked to write down that it is away before anything is deleted. */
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
  if (await folderAt(copy.root)) {
    // The repository of somebody else would lose its files here.
    for (const path of await loose(hand(home.host, copy.root)))
      if (await folderAt(join(copy.root, path, '.git'))) return
    await clear(home, copy)
    if (!(await holds(rename(copy.root, aside(copy))))) return
  }
  if (await folderAt(aside(copy))) {
    const inIt = hand(home.host, aside(copy))
    if ((await loose(inIt)).length) {
      await inIt(['add', '--all'])
      await inIt([...(await signed(inIt)), 'commit', '--quiet', '--no-verify', '-m', title])
      copy.rest = true
    }
    const last = await inIt(['rev-parse', 'HEAD'])
    await at(['update-ref', kept(id), last])
    copy.waits = (await inProject(at, copy, last)) ? undefined : true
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
    return { files: told(await changes(at, ['HEAD...' + last])), left: [] }
  }
  const inIt = hand(home.host, copy.root)
  const tip = await inIt(['rev-parse', 'HEAD'])
  const [files, left] = await Promise.all([changes(at, ['HEAD...' + tip]), loose(inIt)])
  if (left.length || !(await inProject(at, copy, tip))) copy.waits = true
  else copy.waits = undefined
  return { files: told(files), left }
}

/** Brings what was made in a copy into the project's folder, as one merge. First everything is put
 * together inside the copy, so that a conflict never reaches the folder of the person. Nothing when
 * there is nothing to bring. */
export async function bringIn(home: Home, copy: Copy, title: string) {
  const at = hand(home.host, home.folder)
  const inIt = hand(home.host, copy.root)
  const on = await branchOf(at)
  if (on !== copy.from) throw new Obstacle('merge_other_branch', [], on)
  const left = await loose(inIt)
  if (left.length) throw new Obstacle('merge_unfinished', left)
  const before = await at(['rev-parse', 'HEAD'])
  const count = async (...range: string[]) => Number(await inIt(['rev-list', '--count', ...range]))
  if (!(await count(before + '..HEAD'))) return void (copy.waits = undefined)
  const who = await signed(at)
  // Its own merges are not news to it.
  const behind = await count('--no-merges', 'HEAD..' + before)
  if (await count('HEAD..' + before))
    try {
      await inIt([...who, 'merge', '--quiet', '--no-edit', before], 5 * minutes)
    } catch {
      const files = lines(await inIt(['diff', '--name-only', '--diff-filter=U']).catch(() => ''))
      await inIt(['merge', '--abort']).catch(() => {})
      throw new Obstacle(files.length ? 'merge_conflict' : 'merge_failed', files, on)
    }
  const tip = await inIt(['rev-parse', 'HEAD'])
  const files = await changes(at, [before, tip])
  const parents = ['-p', before, '-p', tip]
  const merge = await at([...who, 'commit-tree', tip + '^{tree}', ...parents, '-m', title])
  try {
    // This only ever moves the folder forward. Git stops before it writes over a file that differs.
    await at([...who, 'merge', '--quiet', '--ff-only', merge], 5 * minutes)
  } catch {
    const own = (await loose(at)).filter((mine) =>
      files.some(({ paths }) =>
        paths.some((path) => mine === path || (mine.endsWith('/') && path.startsWith(mine)))
      )
    )
    throw new Obstacle(own.length ? 'merge_in_the_way' : 'merge_failed', own)
  }
  copy.merge = merge
  copy.waits = undefined
  /** Commits the project had got in the meantime. Nobody has tried both together yet. */
  return { files: told(files), behind }
}

/** Takes the last merge out of the project again. What was made stays in the copy. */
export async function takeOut(home: Home, copy: Copy, id: string) {
  const at = hand(home.host, home.folder)
  const { merge } = copy
  if (!merge || !(await within(at, merge, 'HEAD'))) throw new Obstacle('merge_gone')
  const on = await branchOf(at)
  if (on !== copy.from) throw new Obstacle('merge_other_branch', [], on)
  if ((await at(['rev-parse', 'HEAD'])) === merge) {
    await at(['update-ref', kept(id), merge + '^2'])
    // Leaves alone what the person has not committed, and stops when it cannot.
    if (!(await holds(at(['reset', '--quiet', '--keep', merge + '^1']))))
      throw new Obstacle('merge_in_the_way')
    copy.waits = true
  } else if (!(await holds(at([...(await signed(at)), 'revert', '--no-edit', '-m', '1', merge])))) {
    // Others have built on it since, so it would have gone by a commit of its own.
    await at(['revert', '--abort']).catch(() => {})
    throw new Obstacle('merge_conflict')
  }
  copy.merge = undefined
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
