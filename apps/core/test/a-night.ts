import { dream, type Night } from '../src/arcadia/dream.ts'
import type { Vault } from '../src/arcadia/vault.ts'

/** The number an entry has in front of the model, found by some words of it. */
export type Number = (words: string) => number
type Verdict = { verdict: 'keep' | 'fix' | 'drop'; body?: string; when?: string; why?: string }
export type Script = Partial<Omit<Night, 'think'>> & {
  /** What the model wants to do to the memory. */
  propose?: (entry: Number, prompt: string) => object
  /** What the second look says to a note. It agrees unless told otherwise. */
  judge?: (note: string) => Verdict | undefined
  /** While the model is still thinking. */
  meanwhile?: () => Promise<unknown>
}
/** A night with a model that says just this. */
export async function aNight(memory: Vault, script: Script = {}) {
  const { propose = () => ({}), judge = () => ({ verdict: 'keep' }), meanwhile, ...night } = script
  const asked: string[] = []
  const judged: string[] = []
  const result = await dream(memory, {
    today: '2032-03-02',
    projects: [],
    ...night,
    async think(prompt) {
      if (prompt.startsWith('You look after the memory')) {
        asked.push(prompt)
        const reply = propose((words) => {
          const entries = prompt.split(/^(?=\[\d+\] )/m)
          const found = entries.findLast((entry) => /^\[\d+\] /.test(entry) && entry.includes(words))
          return Number(/^\[(\d+)\]/.exec(found ?? '')?.[1] ?? 999)
        }, prompt)
        await meanwhile?.()
        return JSON.stringify({ digest: '정리했어요.', ...reply })
      }
      judged.push(prompt)
      const notes = prompt.split(/^=== Note \d+ ===$/m).slice(1)
      return JSON.stringify({
        verdicts: notes.flatMap((note, i) => {
          const verdict = judge(note)
          return verdict ? [{ note: i + 1, ...verdict }] : []
        })
      })
    }
  })
  return { result, asked, judged }
}
