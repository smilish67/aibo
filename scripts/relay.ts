import { parseArgs, promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { orcaHost, pair, upstream } from './orca.ts'
import { z } from 'zod'

const { values } = parseArgs({
  options: {
    origin: { type: 'string', default: 'http://127.0.0.1:4310' },
    project: { type: 'string' },
    worktree: { type: 'string' },
    'key-file': { type: 'string' },
    list: { type: 'boolean' },
    help: { type: 'boolean' }
  }
})
async function main() {
  if (values.help) {
    console.log(
      'npm run relay -- --list | --project ID --worktree path:/absolute/worktree [--origin URL] [--key-file /path/to/relay]'
    )
    return
  }
  const origin = upstream(values.origin!).origin
  if (!values['key-file'] && !['localhost', '[::1]', '127.0.0.1'].includes(new URL(origin).hostname))
    throw Error('Explicit key file required')
  const key = (
    values['key-file']
      ? await readFile(values['key-file'], 'utf8')
      : (
          await promisify(execFile)(
            'docker',
            ['compose', 'exec', '-T', 'aibo-core', 'cat', '/data/.secrets/relay'],
            { timeout: 6000 }
          )
        ).stdout
  ).trim()
  if (!/^[\w-]{43}$/.test(key)) throw Error('Bad key')
  const result = await fetch(origin + '/api/relay/projects', {
    headers: { authorization: 'Bearer ' + key },
    redirect: 'error',
    signal: AbortSignal.timeout(5000)
  })
  if (!result.ok) throw Error('Access refused')
  const projects = z
    .array(z.object({ id: z.string(), keyPrefix: z.string(), name: z.string() }))
    .parse(await result.json())
  if (values.list) {
    console.table(projects)
    return
  }
  const project = projects.find((p) => p.id === values.project)
  if (!project || !values.worktree) throw Error('Choose a project and explicit worktree')
  const host = await orcaHost(values.worktree)
  let n = 0,
    stopped = false
  const stop = () => {
    stopped = true
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  while (!stopped) {
    const socket = pair(origin, key, project.id, host)
    const end = () => socket.close()
    process.once('SIGINT', end)
    process.once('SIGTERM', end)
    socket.on('error', () => {})
    socket.on('open', () => {
      console.log('Connected to Orca · ' + project.keyPrefix)
      n = 0
    })
    socket.on('unexpected-response', (_req, res) => {
      res.resume()
      socket.terminate()
      stopped = true
      process.exitCode = 1
      console.error(
        'The connection was refused. Check the project, and that no other relay is connected to it.'
      )
    })
    await once(socket, 'close').catch(() => {})
    process.off('SIGINT', end)
    process.off('SIGTERM', end)
    if (!stopped) await delay([1000, 2000, 5000, 10000][Math.min(n++, 3)])
  }
}
main().catch(() => {
  console.error(
    "Couldn't connect. Check Core, the key file, the project and the path to Orca. npm run relay -- --help"
  )
  process.exitCode = 1
})
