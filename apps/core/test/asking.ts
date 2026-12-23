import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { live } from './live.ts'

export type Frame = {
  type: string
  id?: string
  kind?: string
  title?: string
  detail?: string
  options?: { id: string; label: string }[]
  tabId?: string
  quiet?: true
  closed?: true
  on?: boolean
  url?: string
  step?: { kind: string; label: string; done: boolean; failed?: boolean }
  result?: { text: string }
}
type Place = Pick<Awaited<ReturnType<typeof live>>, 'origin' | 'project' | 'owner' | 'base' | 'p'>

/** Someone who asks Aibo. Each step is a tool the stand-in agent uses (fake-agent.ts). */
export const asking =
  ({ origin, project, owner, base, p }: Place) =>
  /** Answers each question by its title with the first pattern that fits. */
  async (steps: [string, unknown][], answers: [RegExp, string | (() => Promise<string>)][] = []) => {
    const res = await fetch(origin + project + '/instructions', {
      method: 'POST',
      headers: {
        origin,
        cookie: owner.cookie,
        accept: 'application/x-ndjson',
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        id: randomUUID(),
        projectId: p,
        blockIds: [],
        prompt: JSON.stringify(steps)
      })
    })
    assert.equal(res.status, 200)
    const frames: Frame[] = []
    let rest = ''
    const stream = res.body!.pipeThrough(new TextDecoderStream())
    for await (const chunk of stream as unknown as AsyncIterable<string>) {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop()!
      for (const line of lines.filter(Boolean)) {
        const frame = JSON.parse(line) as Frame
        frames.push(frame)
        if (frame.type !== 'ask') continue
        const answer = answers.find(([title]) => title.test(frame.title!))
        assert.ok(answer, 'nobody expected: ' + frame.title)
        const said = typeof answer[1] === 'string' ? answer[1] : await answer[1]()
        await owner.api(base + '/assistant/asks/' + frame.id, 'POST', { answer: said }, 204)
      }
    }
    const text = frames.at(-1)!.result!.text
    return {
      frames,
      text,
      said: text
        .split('\n')
        .filter((row) => row.startsWith('{'))
        .map((row) => JSON.parse(row)),
      asked: frames.filter((f) => f.type === 'ask').map((f) => f.title),
      steps: frames.filter((f) => f.type === 'work' && f.step!.done).map((f) => f.step!.label)
    }
  }
