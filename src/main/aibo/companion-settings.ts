import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Placement, Viewport } from '../../shared/aibo/companion'
import { renameWithWindowsRetry } from '../filesystem/windows-rename-retry'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import { validatedBounds } from './companion-policy'

type Settings = {
  fingerprint?: string
  keep: boolean
  placement: Placement
  scale: number
  last?: Viewport
}

const defaults: Settings = { placement: 'attached', keep: false, scale: 1 }
const maxBytes = 4096

async function readSettings(file: string): Promise<Settings> {
  const found = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') {
      throw error
    }
    return undefined
  })
  if (!found) {
    return defaults
  }
  if (!found.isFile() || found.size > maxBytes) {
    throw new Error('Invalid companion settings file')
  }
  const handle = await open(
    file,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  )
  try {
    // Windows lacks O_NOFOLLOW. Bind consent to the file we actually inspected.
    const stat = await handle.stat()
    if (
      !stat.isFile() ||
      stat.ino !== found.ino ||
      stat.dev !== found.dev ||
      stat.size !== found.size
    ) {
      throw new Error('Companion settings changed while opening')
    }
    const buffer = Buffer.alloc(maxBytes + 1)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    if (bytesRead !== stat.size) {
      throw new Error('Incomplete companion settings')
    }
    const { fingerprint, keep, placement, scale, last } =
      JSON.parse(buffer.toString('utf8', 0, bytesRead)) ?? {}
    const approved =
      keep === true && typeof fingerprint === 'string' && /^[a-f0-9]{64}$/.test(fingerprint)
    return {
      fingerprint: approved ? fingerprint : undefined,
      keep: approved,
      placement: placement === 'floating' ? 'floating' : 'attached',
      scale: typeof scale === 'number' && scale >= 0.7 && scale <= 1.6 ? scale : 1,
      last: validatedBounds(last) ?? undefined
    }
  } catch (error) {
    if (error instanceof SyntaxError) {
      return defaults
    }
    throw error
  } finally {
    await handle.close()
  }
}

async function save(file: string, settings: Settings): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, JSON.stringify(settings), { mode: 0o600, flag: 'wx' })
    await renameWithWindowsRetry(temporary, file)
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined)
  }
}

export class CompanionSettings {
  private settings = defaults
  private pending: Promise<void>
  private unreadable = false
  private revision = 0

  constructor(private readonly file: string) {
    this.pending = readSettings(file).then(
      (initial) => {
        this.settings = initial
      },
      () => {
        this.unreadable = true
      }
    )
  }

  get value(): Readonly<Settings> {
    return this.settings
  }

  get failedToLoad(): boolean {
    return this.unreadable
  }

  get approvalRevision(): number {
    return this.revision
  }

  get approval(): { keep: boolean; approved: boolean } {
    const keep = this.settings.keep && !!this.settings.fingerprint
    return { keep, approved: keep }
  }

  flush(): Promise<void> {
    return this.pending
  }

  update(change: Partial<Settings>): Promise<void> {
    if (change.keep !== undefined) {
      this.revision++
    }
    const write = this.pending.then(async () => {
      // Never overwrite an unreadable approval with defaults from a location change.
      const current = this.unreadable ? await readSettings(this.file) : this.settings
      const next = { ...current, ...change }
      await save(this.file, next)
      this.settings = next
      this.unreadable = false
    })
    // Report the error to its caller without blocking later attempts or shutdown.
    this.pending = write.catch(() => undefined)
    return write
  }
}

// All application windows publish to one file and must share the same write queue.
let shared: CompanionSettings | undefined
export function companionSettings(): CompanionSettings {
  shared ??= new CompanionSettings(join(getProfileUserDataPath(), 'aibo-companion.json'))
  return shared
}
