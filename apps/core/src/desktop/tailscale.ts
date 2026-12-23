import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { z } from 'zod'

// The way between the phone and this PC is the person's own Tailscale network. Nothing is
// opened to the internet, and only this app's own entry is ever added or taken away.
const Status = z.object({
  BackendState: z.string(),
  CertDomains: z.array(z.string()).nullish(),
  Self: z.object({ DNSName: z.string(), UserID: z.number() }).nullish(),
  User: z.record(z.string(), z.object({ LoginName: z.string() })).nullish(),
  Peer: z.record(z.string(), z.object({ OS: z.string().optional() })).nullish()
})
const Serve = z.object({
  TCP: z.record(z.string(), z.unknown()).nullish(),
  Web: z
    .record(
      z.string(),
      z.object({ Handlers: z.record(z.string(), z.object({ Proxy: z.string().optional() })).nullish() })
    )
    .nullish()
})
export type Network = { host: string; login: string; phones: number }
export type Trouble = 'missing' | 'off' | 'https' | 'failed'
export class NoNetwork extends Error {
  constructor(readonly trouble: Trouble) {
    super(trouble)
  }
}

async function program() {
  const name = process.platform === 'win32' ? 'tailscale.exe' : 'tailscale'
  const places = [
    process.env.AIBO_TAILSCALE,
    ...(process.env.PATH ?? '').split(delimiter).map((folder) => folder && join(folder, name)),
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'Tailscale', name),
    process.platform === 'darwin' ? '/Applications/Tailscale.app/Contents/MacOS/Tailscale' : undefined
  ]
  for (const place of places)
    if (place)
      try {
        await access(place)
        return place
      } catch {}
  throw new NoNetwork('missing')
}
async function run(...args: string[]) {
  const file = await program()
  return new Promise<string>((resolve, reject) =>
    execFile(
      file,
      args,
      { timeout: 15000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      (error, out) => (error ? reject(new NoNetwork('failed')) : resolve(out))
    )
  )
}
const json = async <T>(shape: z.ZodType<T>, ...args: string[]) => {
  const { data } = shape.safeParse(JSON.parse((await run(...args)) || '{}'))
  if (!data) throw new NoNetwork('failed')
  return data
}

export async function network(): Promise<Network> {
  const now = await json(Status, 'status', '--json')
  const login = now.Self && now.User?.[String(now.Self.UserID)]?.LoginName
  if (now.BackendState !== 'Running' || !now.Self || !login) throw new NoNetwork('off')
  // A phone installs an app, listens and notifies only over a secure address.
  const host = now.Self.DNSName.replace(/\.$/, '')
  if (!now.CertDomains?.includes(host)) throw new NoNetwork('https')
  const phones = Object.values(now.Peer ?? {}).filter((p) => /^(ios|android)$/i.test(p.OS ?? '')).length
  return { host, login, phones }
}
const target = (door: number) => 'http://127.0.0.1:' + door
async function entries() {
  const { TCP, Web } = await json(Serve, 'serve', 'status', '--json')
  const taken = new Map(Object.keys(TCP ?? {}).map((port) => [Number(port), ''] as [number, string]))
  for (const [name, { Handlers }] of Object.entries(Web ?? {}))
    taken.set(Number(name.split(':').at(-1)), Handlers?.['/']?.Proxy ?? '')
  return taken
}
/** Puts the app behind a secure address of this PC and says which port it got. */
export async function share(door: number, before?: number) {
  const taken = await entries()
  for (const port of new Set([before, 443, 4443, 8443, 10443, 14443])) {
    if (!port) continue
    if (taken.get(port) === target(door)) return port
    if (taken.has(port)) continue
    await run('serve', '--bg', '--yes', '--https=' + port, target(door))
    if ((await entries()).get(port) === target(door)) return port
  }
  throw new NoNetwork('failed')
}
export async function unshare(door: number, port: number) {
  if ((await entries()).get(port) === target(door)) await run('serve', '--yes', '--https=' + port, 'off')
}
