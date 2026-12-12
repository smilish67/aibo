import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, type RequestListener } from 'node:http'
import type { TestContext } from 'node:test'
import { Store } from '../src/main/store'
import { Desk } from '../src/main/desk'
import { Workroom } from '../src/main/workroom'
import { Tasks } from '../src/main/tasks'
import { Sekai } from '../src/main/sekai'
import type { SekaiRuntime } from '../src/main/sekai/source'
import type { SekaiChoice, SekaiPreview, SekaiResult } from '../src/shared/sekai'
import type { TaskWorkspace } from '../src/shared/tasks'

export const mockTicket = (title: string, fields: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  title,
  notes: 'private ticket note',
  state: 'ready',
  project: '',
  remote: '',
  remote_day: null,
  remote_version: '',
  remote_state: '',
  plane_summary: '',
  priority: '',
  due: '2027-03-07',
  day: '2027-03-03',
  start: '08:30',
  end: '09:45',
  revision: 1,
  ...fields
})
export async function serve(t: TestContext, handler: RequestListener) {
  const server = createServer(handler)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('missing fixture port')
  return address.port
}
export function fixture(t: TestContext, rows: unknown[], options: SekaiRuntime = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aibo-sekai-test-'))
  const file = join(root, 'personal.json')
  const write = (tickets: unknown[]) => writeFileSync(file, JSON.stringify(tickets))
  write(rows)
  function start() {
    const store = new Store(root),
      tasks = new Tasks(root)
    const room = new Workroom(join(root, 'files'))
    const desk = new Desk(
      store,
      room,
      {
        list: () => [],
        generate: async () => {
          throw Error('unexpected model')
        }
      },
      () => {}
    )
    const sekai = new Sekai(desk, tasks, { chooseFile: async () => file, ...options })
    const list = () => tasks.invoke('tasks:get', {}) as Promise<TaskWorkspace>
    const preview = (requestId = String(randomUUID())) =>
      sekai.invoke<SekaiPreview>('sekai:preview', {
        requestId,
        source: options.port ? 'local' : 'file',
        approved: true
      })
    const apply = (p: SekaiPreview, picks?: SekaiChoice[]) =>
      sekai.invoke<SekaiResult>('sekai:apply', {
        token: p.token,
        approved: true,
        rows:
          picks ??
          p.rows.map((row) => ({ key: row.key, schedule: !!row.slot && !row.slot.blocked }))
      })
    return {
      store,
      tasks,
      desk,
      sekai,
      list,
      preview,
      apply,
      close: () => {
        sekai.close()
        desk.close()
        tasks.close()
        store.close()
      }
    }
  }
  let active = start()
  t.after(() => {
    active.close()
    rmSync(root, { recursive: true, force: true })
  })
  return {
    ...active,
    file,
    root,
    write,
    restart: () => {
      active.close()
      active = start()
      return active
    }
  }
}
