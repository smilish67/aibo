import { homedir } from 'node:os'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { machines, run, windows, wsl } from './host.ts'

export type Server = { url: string; name: string }

/** Listening TCP ports in the kernel's own table (/proc/net/tcp and tcp6). */
export function listening(table: string) {
  const ports = new Set<number>()
  for (const line of table.split('\n')) {
    const [, local, , state] = line.trim().split(/\s+/)
    if (state === '0A' && local) ports.add(parseInt(local.slice(local.lastIndexOf(':') + 1), 16))
  }
  return [...ports]
}
/** The same from `netstat -ano -p TCP`. Its words are translated, its columns are not. */
export function netstat(text: string) {
  const ports = new Set<number>()
  for (const line of text.split(/\r?\n/)) {
    const found = /^\s*TCP\s+\S+:(\d+)\s+(?:0\.0\.0\.0|\[::\]):0\s/.exec(line)
    if (found) ports.add(Number(found[1]))
  }
  return [...ports]
}
async function ports() {
  const quiet = () => ''
  if (!windows)
    return listening(
      (
        await Promise.all(['tcp', 'tcp6'].map((f) => readFile('/proc/net/' + f, 'utf8').catch(quiet)))
      ).join('\n')
    )
  const tables = await Promise.all([
    run(
      {
        file: join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'netstat.exe'),
        args: ['-ano', '-p', 'TCP'],
        cwd: homedir()
      },
      5000
    ).then(netstat, () => []),
    ...(await machines())
      .filter((m) => m.id !== 'local')
      .map((m) =>
        run(
          {
            file: wsl(),
            cwd: homedir(),
            args: [
              '--distribution',
              m.id.slice(4),
              '--exec',
              '/bin/cat',
              '/proc/net/tcp',
              '/proc/net/tcp6'
            ]
          },
          5000
        ).then(listening, () => [])
      )
  ])
  return [...new Set(tables.flat())]
}
async function page(port: number): Promise<Server | undefined> {
  const url = 'http://localhost:' + port + '/'
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(900), headers: { accept: 'text/html' } })
    if (!res.ok || !/^text\/html/.test(res.headers.get('content-type') ?? '')) {
      await res.body?.cancel()
      return
    }
    let html = ''
    const decoder = new TextDecoder()
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      html += decoder.decode(chunk, { stream: true })
      if (html.length > 60_000 || /<\/title>/i.test(html)) break
    }
    const title = /<title[^>]*>([^<]{1,200})/i.exec(html)?.[1].replace(/\s+/g, ' ').trim()
    return { url, name: title || 'localhost:' + port }
  } catch {
    return
  }
}
let last: { at: number; found: Promise<Server[]> } | undefined
/** Only pages someone could open: a listening port that answers with HTML. */
export function servers(own?: string) {
  if (last && Date.now() - last.at < 4000) return last.found
  const mine = new Set([4310, 4317, Number(own)])
  const found = ports().then(async (all) => {
    const some = all.filter((n) => n >= 1024 && n < 32768 && !mine.has(n)).sort((a, b) => a - b)
    const pages = await Promise.all(some.slice(0, 48).map(page))
    return pages.filter((v): v is Server => !!v).slice(0, 8)
  })
  last = { at: Date.now(), found }
  return found
}
