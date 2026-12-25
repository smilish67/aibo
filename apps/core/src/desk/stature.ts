import { parse, plain as linesOf, words } from './markdown.ts'
import { excerptSize } from './snapshots.ts'

const least = 120
const most = 560

/** How tall a card has to be for its text. The card fades out at the end of a long one. */
export function stature(markdown: string, width: number) {
  const wide = (text: string) =>
    Array.from(text).reduce((n, c) => n + (c.charCodeAt(0) < 256 ? 0.55 : 1), 0)
  const rows = (text: string, room: number) => Math.max(1, Math.ceil((wide(text) * 13.5) / room))
  const room = width - 34
  let height = 62
  for (const piece of parse(markdown.slice(0, excerptSize))) {
    if (piece.kind === 'table')
      for (const row of piece.rows)
        height += 11 + 19 * Math.max(...row.map((c) => rows(words(c), room / row.length - 10)))
    else
      for (const line of linesOf([piece]))
        height += piece.kind === 'code' ? 18 + 19 * line.split('\n').length : 22 * rows(line, room)
    height += piece.kind === 'list' ? 3 : piece.kind === 'divider' ? 20 : 10
    if (height > most) return most
  }
  return Math.max(least, Math.round(height))
}
