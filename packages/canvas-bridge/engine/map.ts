import { html, nothing, type TemplateResult } from 'lit'
import { tr } from '@aibo/words'
import type { Branch, Look, ResearchMap } from '../src/cards.ts'
import { markdown } from './markdown.ts'

const icons: Record<Look['kind'] | 'question', string> = {
  question: 'M9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5 1.2-1.5 2.4m0 3v.01',
  note: 'M5 5h14v10H10l-5 4z',
  search: 'm20 20-4-4m-5 2a7 7 0 1 1 0-14 7 7 0 0 1 0 14Z',
  page: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-9 9h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z',
  read: 'M6 3h8l4 4v14H6zM14 3v5h4',
  edit: 'm4 20 1-4L16 5l3 3L8 19z',
  run: 'm5 7 5 5-5 5m7 0h7',
  app: 'M12 4v16m8-8H4'
}
const glyph = (kind: keyof typeof icons, size = 14) =>
  html`<svg width=${size} height=${size} viewBox="0 0 24 24" aria-hidden="true">
    <path d=${icons[kind]} />
  </svg>`

function look(step: Look) {
  const body = html`${glyph(step.kind)}<span>${step.label}</span>`
  return html`<li data-look=${step.kind} ?data-failed=${step.failed}>
    ${
      step.url
        ? html`<button
            type="button"
            title=${step.url}
            data-link=${JSON.stringify({ kind: 'page', url: step.url })}
          >
            ${body}
          </button>`
        : body
    }
  </li>`
}

const states = {
  waiting: tr('Waiting its turn'),
  looking: tr('Looking'),
  found: '',
  stopped: tr('Stopped'),
  failed: tr('Got no answer')
}

function node(branch: Branch, all: Branch[], title: string, writable: boolean): TemplateResult {
  const children = all.filter((b) => b.parent === branch.id)
  const live = branch.state === 'looking'
  const text = branch.found ?? ''
  // The first line says what came out of it. The rest is the evidence.
  const [lead] = text.split(/\n+/)
  const rest = text.slice(lead.length).trim()
  const verdict = branch.kept === undefined ? undefined : branch.kept ? tr('Chosen') : tr('Dropped')
  return html`<li
    data-state=${branch.state}
    data-kept=${branch.kept === undefined ? nothing : String(branch.kept)}
  >
    <div class="branch">
      <div class="top">
        <b>${branch.title}</b>
        ${
          verdict
            ? html`<small>${verdict}</small>`
            : states[branch.state]
              ? html`<small>${states[branch.state]}</small>`
              : nothing
        }
      </div>
      ${branch.why ? html`<p class="why">${branch.why}</p>` : nothing}
      ${
        live
          ? html`<ol class="way">
              ${branch.way.slice(-3).map(look)}
            </ol>`
          : lead
            ? markdown(lead, '')
            : nothing
      }
      ${
        !live && branch.sources?.length
          ? html`<div class="seen">
              ${branch.sources
                .slice(0, 5)
                .map(
                  (page) =>
                    html`<button
                      type="button"
                      title=${page.title}
                      aria-label=${page.title}
                      data-link=${JSON.stringify({ kind: 'page', url: page.url })}
                    >
                      ${
                        page.image
                          ? html`<img src=${page.image} alt="" loading="lazy" draggable="false" />`
                          : new URL(page.url).hostname.replace(/^www\./, '')[0].toUpperCase()
                      }
                    </button>`
                )}
            </div>`
          : nothing
      }
      ${
        !live && (rest || branch.way.length)
          ? html`<details>
              <summary>${tr('Process and sources')}</summary>
              <ol class="way">
                ${branch.way.map(look)}
              </ol>
              ${rest ? markdown(rest, '') : nothing}
              ${
                writable && branch.state === 'found'
                  ? html`<div class="actions">
                      <button
                        type="button"
                        class="more"
                        data-link=${JSON.stringify({
                          kind: 'say',
                          text: tr('In the research “{title}”, dig deeper into “{title2}”.', {
                            title,
                            title2: branch.title
                          })
                        })}
                      >
                        ${tr('Dig deeper')}
                      </button>
                      ${
                        rest
                          ? html`<button
                              type="button"
                              class="more"
                              data-link=${JSON.stringify({ kind: 'lift', branch: branch.id })}
                            >
                              ${tr('Take out as a document')}
                            </button>`
                          : nothing
                      }
                    </div>`
                  : nothing
              }
            </details>`
          : nothing
      }
    </div>
    ${
      children.length
        ? html`<ol class="under">
            ${children.map((child) => node(child, all, title, writable))}
          </ol>`
        : nothing
    }
  </li>`
}

/** The question on the left and one branch for every direction Aibo took. */
export function drawMap(map: ResearchMap, title: string, writable: boolean) {
  const ids = new Set(map.branches.map((b) => b.id))
  const first = map.branches.filter((b) => !b.parent || !ids.has(b.parent))
  return html`<div class="map" aria-label=${tr('How “{title}” was researched', { title })}>
    <div class="root">${glyph('question', 22)}</div>
    <ol class="branches">
      ${first.map((branch) => node(branch, map.branches, title, writable))}
    </ol>
  </div>`
}
