// What lies on the glass while something is being made, and the line at the foot of it that says what
// is being done.
import { html } from '#blocksuite'
import { tr } from '@aibo/words'
import type { MakingNow } from '../src/cards.ts'
import { markdown } from './markdown.ts'

type Part = { name?: string; rest: string }
/** One part of a view for each line of its sketch: `name: what is known of it`. */
function parts(sketch: string, title: string): Part[] {
  return sketch.split('\n').flatMap((raw) => {
    const line = raw.replace(/^\s*(?:[-*+]|#{1,6})\s+/, '').trim()
    if (!line || line === title.trim()) return []
    const at = line.indexOf(': ')
    return [at > 0 ? { name: line.slice(0, at), rest: line.slice(at + 2) } : { rest: line }]
  })
}

/** Parts with a name lie beside each other. A line without one goes over the whole width. */
function areas(all: Part[], width: number, height: number) {
  const named = all.filter((part) => part.name)
  const columns = named.length === 4 || width < 560 ? 2 : 3
  const runs: Part[][] = []
  for (const part of all) {
    const last = runs.at(-1)
    if (part.name && last?.[0].name) last.push(part)
    else runs.push([part])
  }
  const rows = (run: Part[]) => Math.ceil(run.length / columns)
  const total = runs.reduce((sum, run) => sum + (run[0].name ? rows(run) : 0), 0)
  // As many whole lines of the small type as an area has room for below its name.
  const lines = Math.max(1, Math.floor(((height - 92) / total - 8 - 40) / 17))
  return html`<div class="parts" style=${`--columns:${columns};--lines:${lines}`}>
    ${runs.map((run) =>
      run[0].name
        ? html`<div style=${`--rows:${rows(run)}`}>
            ${run.map(({ name, rest }) => html`<div class="part"><b>${name}</b><span>${rest}</span></div>`)}
          </div>`
        : html`<span>${run[0].rest}</span>`
    )}
  </div>`
}

export function sheet(now: MakingNow, title: string, view: boolean, width: number, height: number) {
  if (view) return areas(parts(now.sketch!, title), width, height)
  // What lies below the pane is not seen, and drawing it would cost more with every letter.
  const text = now.text!.slice(0, Math.ceil((width * height) / 60))
  return markdown(text || now.sketch!, title)
}

function doing({ state, doing, text }: MakingNow, document: boolean) {
  if (doing) return doing
  if (state === 'waiting') return tr('Comes next')
  if (state === 'done') return tr('It is there')
  const heading = document && [...(text ?? '').matchAll(/^#{1,4} (.+)$/gm)].at(-1)?.[1]
  return heading ? tr('Writing “{heading}”', { heading }) : tr('Making it')
}
export const lastLine = (now: MakingNow, document: boolean) =>
  html`<div class="now"><i></i><span>${doing(now, document)}</span></div>`
