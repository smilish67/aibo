import { html, nothing, type TemplateResult } from 'lit'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmStrikethroughFromMarkdown } from 'mdast-util-gfm-strikethrough'
import { gfmTableFromMarkdown } from 'mdast-util-gfm-table'
import { gfmTaskListItemFromMarkdown } from 'mdast-util-gfm-task-list-item'
import { cjkFriendlyExtension } from 'micromark-extension-cjk-friendly'
import { gfmStrikethroughCjkFriendly } from 'micromark-extension-cjk-friendly-gfm-strikethrough'
import { gfmTable } from 'micromark-extension-gfm-table'
import { gfmTaskListItem } from 'micromark-extension-gfm-task-list-item'
import { tr } from '@aibo/words'

// Documents and memos read the same on the canvas as when they are open. This
// draws text only: no markup, no images from the web, no address that acts.
type Tree = ReturnType<typeof fromMarkdown>
type Node = Tree['children'][number]
type View = TemplateResult | string | typeof nothing | View[]

function web(value: string) {
  try {
    const url = new URL(value)
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : undefined
  } catch {}
}

function words(node: any): string {
  return 'value' in node ? node.value : (node.children ?? []).map(words).join('')
}

function draw(node: any, source: string): View {
  const inner = () => node.children.map((child: Node) => draw(child, source)) as View[]
  switch (node.type) {
    case 'text':
      return node.value
    case 'break':
      return html`<br />`
    case 'strong':
      return html`<b>${inner()}</b>`
    case 'emphasis':
      return html`<i>${inner()}</i>`
    case 'delete':
      return html`<s>${inner()}</s>`
    case 'inlineCode':
      return html`<code>${node.value}</code>`
    case 'link':
    case 'image': {
      const url = web(node.url)
      const label = node.type === 'image' ? node.alt || node.url : inner()
      return url
        ? html`<button
            type="button"
            class="link"
            title=${url.href}
            data-link=${JSON.stringify({ kind: 'page', url: url.href })}
          >
            ${label}
          </button>`
        : html`${label}`
    }
    case 'paragraph':
      return html`<p>${inner()}</p>`
    case 'heading':
      return node.depth < 3 ? html`<h3>${inner()}</h3>` : html`<h4>${inner()}</h4>`
    case 'thematicBreak':
      return html`<hr />`
    case 'code':
      return html`<pre>${node.value}</pre>`
    case 'blockquote':
      return html`<blockquote>${inner()}</blockquote>`
    case 'list': {
      const items = node.children.map((item: any) => {
        const task = typeof item.checked === 'boolean'
        const body = item.children.map((child: any, i: number) =>
          // The first line stays next to its mark.
          i === 0 && child.type === 'paragraph'
            ? child.children.map((c: any) => draw(c, source))
            : draw(child, source)
        )
        return task
          ? html`<li class="task" ?data-done=${item.checked}>
              <em role="img" aria-label=${item.checked ? tr('Ticked') : tr('Not ticked')}></em>
              <div>${body}</div>
            </li>`
          : html`<li>${body}</li>`
      })
      return node.ordered
        ? html`<ol start=${node.start ?? 1}>
            ${items}
          </ol>`
        : html`<ul>
            ${items}
          </ul>`
    }
    case 'table': {
      const [head, ...rows] = node.children
      const cells = (row: any) =>
        row.children.map((c: any) => c.children.map((x: any) => draw(x, source)))
      return html`<table>
        <thead>
          <tr>
            ${cells(head).map((c: View) => html`<th>${c}</th>`)}
          </tr>
        </thead>
        <tbody>
          ${rows.map(
            (row: any) =>
              html`<tr>
                ${cells(row).map((c: View) => html`<td>${c}</td>`)}
              </tr>`
          )}
        </tbody>
      </table>`
    }
    default:
      return source.slice(node.position?.start.offset, node.position?.end.offset)
  }
}

const known = new Map<string, Tree>()
function parse(source: string) {
  const kept = known.get(source)
  if (kept) return kept
  const tree = fromMarkdown(source, {
    extensions: [
      { disable: { null: ['htmlFlow', 'htmlText', 'definition', 'codeIndented'] } },
      gfmTable(),
      // Korean and Japanese put particles right after a mark: **"유지"**로
      cjkFriendlyExtension(),
      gfmStrikethroughCjkFriendly({ singleTilde: false }),
      gfmTaskListItem()
    ],
    mdastExtensions: [
      gfmTableFromMarkdown(),
      gfmStrikethroughFromMarkdown(),
      gfmTaskListItemFromMarkdown()
    ]
  })
  known.set(source, tree)
  if (known.size > 300) known.delete(known.keys().next().value!)
  return tree
}

/** The text below a card's title. A first line that repeats the title is left out. */
export function markdown(source: string, title: string) {
  const { children } = parse(source.replace(/\r\n?/g, '\n'))
  const [first] = children
  const repeated =
    first && ['heading', 'paragraph'].includes(first.type) && words(first).trim() === title.trim()
  const shown = repeated ? children.slice(1) : children
  return shown.length ? html`<div class="md">${shown.map((node) => draw(node, source))}</div>` : nothing
}
