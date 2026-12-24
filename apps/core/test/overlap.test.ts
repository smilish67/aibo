import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { conversationTurns, type TurnControl } from '../src/assistant/turns.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { fixture } from './fixture.ts'
import { live } from './live.ts'
import { standIn, type Asked } from './stand-in-endpoint.ts'

function gate() {
  let open!: () => void
  const wait = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, wait }
}

test('two slots, FIFO handoff and newest priority', async () => {
  const turns = conversationTurns()
  const started: TurnControl[] = []
  const gates = [gate(), gate(), gate(), gate()]
  const run = (i: number) =>
    turns.run('scope', async (control) => {
      started.push(control)
      await gates[i].wait
      return control.current()
    })
  const jobs = [run(0), run(1), run(2), run(3)]
  await Promise.resolve()
  assert.deepEqual(
    started.map((t) => t.overlapping),
    [false, true]
  )
  assert.ok(!started[1].current())
  assert.equal(await turns.run('other', async (c) => c.overlapping), false)
  assert.equal(started.length, 2)
  gates[1].open()
  assert.equal(await jobs[1], false)
  assert.equal(started.length, 3)
  assert.ok(started[2].overlapping)
  gates[2].open()
  assert.equal(await jobs[2], false)
  gates[3].open()
  assert.equal(await jobs[3], true)
  assert.equal(await turns.run('scope', async (c) => c.overlapping), true)
  gates[0].open()
  assert.equal(await jobs[0], false)
  assert.equal(await turns.run('scope', async (c) => c.overlapping), false)
  turns.close()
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

const said = (asked: Asked) => asked.messages.findLast((m) => m.role === 'user')!.content!
const writes = (title: string) => JSON.stringify([['write_issues', { issues: [{ title }] }]])

test(
  'L1: the person goes on talking while Aibo is at it, and the last word counts',
  { timeout: 30000 },
  async (t) => {
    const blocked = gate(),
      waiting = gate()
    const { asked } = await standIn(t, {
      answer: async (body) => {
        const words = said(body)
        const answered = body.messages.at(-1)!.role === 'tool'
        if (words.endsWith('User: 기다려')) {
          blocked.open()
          await new Promise(() => {})
        }
        if (words.endsWith('User: 대기')) {
          waiting.open()
          await new Promise(() => {})
        }
        const script = words.split('User: ').at(-1)!
        if (answered || !script.startsWith('[')) return { text: '네.' }
        const [[name, args]] = JSON.parse(script)
        return { calls: [{ name, args }] }
      }
    })
    const { project, p, owner, origin } = await live(t, [installWork, installDesk, installAssistant])
    const ask = (prompt: string, id = randomUUID()) =>
      owner.api(project + '/instructions', 'POST', { id, projectId: p, prompt })
    const id = randomUUID()
    const first = ask('기다려', id)
    await blocked.wait
    const retry = ask('기다려', id)
    const second = await ask(writes('새 항목'))
    const stopped = await first
    // It had not said a word yet, and the next answer is for both.
    assert.equal(stopped.text, '…')
    assert.deepEqual(await retry, stopped)
    assert.equal(asked.filter((body) => said(body).endsWith('User: 기다려')).length, 1)
    assert.equal((await owner.api(project + '/issues')).length, 1)
    await ask('방금 것')
    assert.ok(said(asked.at(-1)!).includes('"last_made_or_opened":"' + second.links[0].label))

    const pending = fetch(origin + project + '/instructions', {
      method: 'POST',
      headers: { origin, cookie: owner.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ id: randomUUID(), projectId: p, prompt: '대기' })
    })
    await waiting.wait
    await owner.api(project + '/conversation', 'DELETE')
    const response = await pending
    assert.ok(!response.ok)
    await response.body?.cancel()
    assert.deepEqual(await owner.api(project + '/conversation'), [])
  }
)

test('L2: a stop also reaches what still waits its turn', { timeout: 30000 }, async (t) => {
  const { asked } = await standIn(t, {
    answer: async (body) => {
      const script = said(body).split('User: ').at(-1)!
      if (!script.startsWith('[')) return { text: '네.' }
      const [[name, args]] = JSON.parse(script)
      return { calls: [{ name, args }] }
    }
  })
  const [busy, over] = [gate(), gate()]
  const { project, p, owner } = await live(t, [
    // The first one is in the middle of something that nobody can break off.
    async ({ security }) => {
      const { guard } = security
      security.guard = async (...args) => {
        busy.open()
        await over.wait
        return guard(...args)
      }
    },
    installWork,
    installDesk,
    installAssistant
  ])
  const ask = async (prompt: string) => {
    const id = randomUUID()
    const { text } = await owner.api(project + '/instructions', 'POST', { id, projectId: p, prompt })
    return text as string
  }
  const first = ask(writes('하나'))
  await busy.wait
  const second = ask('둘')
  await new Promise((r) => setTimeout(r, 200))
  const third = ask('셋')
  await new Promise((r) => setTimeout(r, 200))
  await owner.api(project + '/companion', 'POST', { action: 'stop' })
  over.open()
  assert.deepEqual(await Promise.all([first, second, third]), ['…', '멈췄어요.', '멈췄어요.'])
  assert.ok(!asked.some((body) => /User: [둘셋]/.test(said(body))))
  // The next words count again, and it knows what was said before them.
  assert.equal(await ask('넷'), '네.')
  assert.match(
    said(asked.at(-1)!),
    /User: 둘\n[^]*pressed stop[^]*User: 셋\n[^]*pressed stop[^]*User: 넷$/
  )
})

test('L1: nothing gets lost when one sentence follows the other', { timeout: 30000 }, async (t) => {
  const begun = gate()
  const { asked } = await standIn(t, {
    answer: async (body) => {
      if (!said(body).endsWith('User: 하나')) return { text: '네.' }
      begun.open()
      await new Promise(() => {})
    }
  })
  // Sent at the same moment, they arrive in any order.
  const arrived: string[] = []
  const { project, p, owner } = await live(t, [
    async ({ app }) =>
      void app.addHook('preHandler', async ({ body }) => {
        const { prompt } = (body ?? {}) as { prompt?: string }
        if (prompt) arrived.push(prompt)
      }),
    installWork,
    installDesk,
    installAssistant
  ])
  const ask = (prompt: string) =>
    owner.api(project + '/instructions', 'POST', { id: randomUUID(), projectId: p, prompt })
  const first = ask('하나')
  await begun.wait
  await Promise.all([first, ask('둘'), ask('셋'), ask('넷')])
  const heard = asked
    .at(-1)!
    .messages.flatMap(({ role, content }) => (role === 'user' ? [content!] : []))
    .join('\n')
  assert.deepEqual(arrived.toSorted(), ['넷', '둘', '셋', '하나'])
  assert.deepEqual(
    [...heard.matchAll(/User: (.+)/g)].map(([, words]) => words),
    arrived
  )
})
