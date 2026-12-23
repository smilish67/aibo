import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { installAssistant } from '../src/assistant/index.ts'
import { conversationTurns, type TurnControl } from '../src/assistant/turns.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { fixture } from './fixture.ts'
import { live } from './live.ts'

function gate() {
  let open!: () => void
  const wait = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, wait }
}

test('two slots, FIFO handoff, newest priority and early release for a long review', async () => {
  const turns = conversationTurns()
  const started: TurnControl[] = []
  const gates = [gate(), gate(), gate(), gate()]
  const run = (i: number) =>
    turns.run('scope', async (control) => {
      started.push(control)
      await gates[i].wait
      return control.current()
    })
  const first = run(0)
  const second = run(1)
  await Promise.resolve()
  assert.deepEqual(
    started.map((t) => t.overlapping),
    [false, true]
  )
  assert.ok(started[1].current())
  const third = run(2)
  const fourth = run(3)
  assert.ok(!started[1].current())
  assert.equal(await turns.run('other', async (c) => c.overlapping), false)
  assert.equal(started.length, 2)
  started[1].release()
  started[1].release()
  await Promise.resolve()
  assert.equal(started.length, 3)
  assert.ok(started[2].overlapping)
  gates[2].open()
  assert.equal(await third, false)
  gates[3].open()
  assert.equal(await fourth, true)
  gates[0].open()
  assert.equal(await first, false)
  assert.equal(await turns.run('scope', async (c) => c.overlapping), false)
  turns.close()
  gates[1].open()
  await assert.rejects(second, { name: 'AbortError' })
  await assert.rejects(
    turns.run('scope', async () => {}),
    { statusCode: 503 }
  )
})

test('a full queue refuses overflow and clear cancels active and waiting work without waiting for tools', async () => {
  const turns = conversationTurns()
  const hold = gate()
  let executions = 0
  const run = () =>
    turns.run('scope', async () => {
      executions++
      await hold.wait
    })
  const jobs = Array.from({ length: 10 }, run)
  await assert.rejects(run(), { statusCode: 429 })
  const cancelled = jobs.map((job) => assert.rejects(job, { name: 'AbortError' }))
  turns.clear('scope')
  await Promise.all(cancelled.slice(2))
  assert.equal(executions, 2)
  assert.ok(await turns.run('scope', async (c) => c.current() && !c.overlapping))
  hold.open()
  await Promise.all(cancelled)
})

test(
  'HTTP tools answer while a multi-step turn is open, deduplicate retries and preserve the newest reference',
  { timeout: 15000 },
  async (t) => {
    const blocked = gate(),
      resume = gate(),
      clearing = gate(),
      disconnected = gate()
    const call = (name: string, args: object) => ({
      content: null,
      tool_calls: [
        { id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }
      ]
    })
    const script = [
      { content: '시작했어요.' },
      call('speak', { text: '확인 중이에요.' }),
      call('create', { resource: 'issue', name: '옛 항목' }),
      { content: '먼저 요청한 일이 끝났어요.' },
      call('create', { resource: 'issue', name: '새 항목' }),
      { content: '두 번째 요청을 처리했어요.' },
      call('update', { target: 'recent', priority: 'high' }),
      { content: '우선순위를 변경했어요.' }
    ]
    let step = 0
    const roles: string[][] = []
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk)
      const { messages } = JSON.parse(Buffer.concat(chunks).toString())
      roles.push(messages.map((m: { role: string }) => m.role))
      const i = step++
      if (i === 3) {
        blocked.open()
        await resume.wait
      }
      if (i === script.length) {
        res.once('close', disconnected.open)
        clearing.open()
        return
      }
      res.end(JSON.stringify({ choices: [{ message: script[i] }] }))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const previous = process.env
    process.env = { AIBO_MODEL_URL: 'http://127.0.0.1:' + address.port, AIBO_MODEL: 'fixture' }
    t.after(async () => {
      resume.open()
      process.env = previous
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await closed
    })
    const { project, p, owner, origin } = await live(t, [installWork, installDesk, installAssistant])
    const ask = (prompt: string, id = randomUUID()) =>
      owner.api(project + '/instructions', 'POST', { id, projectId: p, prompt })
    await ask('시작')
    const id = randomUUID()
    const first = ask('첫 번째', id)
    await blocked.wait
    const retry = ask('첫 번째', id)
    const second = await ask('두 번째')
    assert.equal(step, 6)
    assert.deepEqual(roles[4], ['system', 'user'])
    assert.equal(second.text, script[5].content)
    resume.open()
    const old = await first
    assert.deepEqual(await retry, old)
    assert.notEqual(old.links[0].id, second.links[0].id)
    assert.equal((await ask('우선순위')).links[0].id, second.links[0].id)
    assert.equal((await owner.api(project + '/issues')).length, 2)
    assert.equal(step, script.length)

    const pending = fetch(origin + project + '/instructions', {
      method: 'POST',
      headers: { origin, cookie: owner.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ id: randomUUID(), projectId: p, prompt: '대기' })
    })
    await clearing.wait
    await owner.api(project + '/conversation', 'DELETE')
    await disconnected.wait
    const response = await pending
    assert.ok(!response.ok)
    await response.body?.cancel()
    assert.deepEqual(await owner.api(project + '/conversation'), [])
  }
)
