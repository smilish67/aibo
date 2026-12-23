// Finding something again by the words somebody has for it. There is no index to keep and no model to
// ask: some hundred notes and the journal of a year are read in a moment.

const clean = (text: string) => text.normalize('NFKC').toLowerCase()

/** Pairs of letters find a Korean word whatever its ending, and Japanese and Chinese without spaces. */
export function grams(text: string): string[] {
  const out: string[] = []
  // “JDK를” is a name and a particle, and both sides are looked for on their own.
  for (const word of clean(text).match(/[a-z0-9]+|(?:(?![a-z0-9])[\p{L}\p{N}])+/gu) ?? []) {
    if (/^[a-z0-9]/.test(word)) out.push(word)
    else {
      const letters = Array.from(word)
      if (letters.length === 1) out.push(word)
      for (let i = 1; i < letters.length; i++) out.push(letters[i - 1] + letters[i])
    }
  }
  return out
}

/** Counts one of them in a text. A pair counts wherever it stands, a name or a single letter only by
 * itself. */
function counter(gram: string): (text: string) => number {
  const name = /^[a-z0-9]/.test(gram)
  if (name || Array.from(gram).length === 1) {
    const same = name ? '[a-z0-9]' : '(?![a-z0-9])[\\p{L}\\p{N}]'
    const alone = new RegExp(`(?<!${same})${gram}(?!${same})`, 'gu')
    return (text) => text.match(alone)?.length ?? 0
  }
  return (text) => {
    let n = 0
    for (let at = text.indexOf(gram); at >= 0; at = text.indexOf(gram, at + 1)) n++
    return n
  }
}

export type Row<T> = { item: T; title?: string; text: string }
/** The best first (BM25). What stands in a title counts three times. */
export function search<T>(rows: Row<T>[], query: string): { item: T; score: number }[] {
  const wanted = [...new Set(grams(query))].map((gram) => ({ count: counter(gram), spread: 0 }))
  if (!wanted.length || !rows.length) return []
  const index = rows.map(({ item, title = '', text }) => {
    const [head, body] = [clean(title), clean(text)]
    const counts = wanted.map((gram) => {
      const n = 3 * gram.count(head) + gram.count(body)
      if (n) gram.spread++
      return n
    })
    return { item, counts, size: 3 * head.length + body.length }
  })
  const usual = index.reduce((sum, { size }) => sum + size, 0) / index.length || 1
  const rare = wanted.map(({ spread }) => Math.log(1 + (rows.length - spread + 0.5) / (spread + 0.5)))
  return index
    .map(({ item, counts, size }) => {
      const room = 1.2 * (0.5 + (0.5 * size) / usual)
      const score = counts.reduce((sum, n, i) => sum + (n && (rare[i] * n * 2.2) / (n + room)), 0)
      return { item, score }
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
}
