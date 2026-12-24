import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import type { live } from './live.ts'

export type Making = {
  id: string
  title: string
  kind: string
  state: string
  turn: string
  mine: boolean
  place?: { x: number; y: number; width: number; height: number }
  card?: string
  doing?: string
  links?: { kind: string; label: string; id?: string }[]
  news?: true
}
export type Seen = {
  type: string
  /** The thing itself, or for a frame that comes from one its id. */
  making?: any
  id?: string
  from?: number
  text?: string
  sketch?: true
  title?: string
  options?: { id: string; label: string }[]
  link?: { kind: string; id?: string }
  tabId?: string
  awaited?: true
}
type Place = Pick<Awaited<ReturnType<typeof live>>, 'origin' | 'project' | 'owner'>

/** Somebody who has the project open and sees what Aibo does in it. */
export async function watching(t: TestContext, { origin, project, owner }: Place) {
  const leave = new AbortController()
  t.after(() => leave.abort())
  const response = await fetch(origin + project + '/companion/watch', {
    headers: { origin, cookie: owner.cookie },
    signal: leave.signal
  })
  assert.equal(response.status, 200)
  const frames: Seen[] = []
  const waiting = new Set<() => void>()
  void (async () => {
    let rest = ''
    const stream = response.body!.pipeThrough(new TextDecoderStream())
    for await (const chunk of stream as unknown as AsyncIterable<string>) {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop()!
      frames.push(...lines.filter(Boolean).map((line) => JSON.parse(line) as Seen))
      for (const look of [...waiting]) look()
    }
  })().catch(() => {})
  /** The first frame that fits, also one that came before. */
  const until = (what: string, fits: (frame: Seen) => unknown) =>
    new Promise<Seen>((resolve, reject) => {
      const late = setTimeout(() => {
        waiting.delete(look)
        const all = frames.map((frame) => JSON.stringify(frame).slice(0, 200)).join('\n')
        reject(Error(`Nobody saw ${what}. There was:\n${all}`))
      }, 10_000)
      const look = () => {
        const found = frames.find(fits)
        if (!found) return
        clearTimeout(late)
        waiting.delete(look)
        resolve(found)
      }
      waiting.add(look)
      look()
    })
  /** What is known of the thing with this name now. */
  const now = (title: string): Making | undefined =>
    frames.findLast((frame) => frame.type === 'making' && frame.making.title === title)?.making
  return {
    frames,
    until,
    now,
    /** Waits until the thing with this name is like that. */
    async making(title: string, fits: (making: Making) => unknown = () => true): Promise<Making> {
      const found = await until(
        '“' + title + '”',
        (frame) => frame.type === 'making' && frame.making.title === title && fits(frame.making)
      )
      return found.making
    },
    /** What could be read of it at the end, pieced together as a screen does. */
    written: (id: string) =>
      frames
        .filter((frame) => frame.type === 'laid' && frame.id === id && !frame.sketch)
        .reduce((text, { from, text: more }) => text.slice(0, from) + more, ''),
    leave: () => leave.abort()
  }
}
