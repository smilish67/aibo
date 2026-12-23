import { createElement, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Nodes } from 'mdast'
import { tr } from '@aibo/words'
import { WebLink } from './web-link.tsx'

function webUrl(value: string) {
  try {
    const url = new URL(value)
    if (
      /^https?:$/.test(url.protocol) &&
      !url.username &&
      !url.password &&
      url.origin !== location.origin &&
      url.href.length <= 4096
    )
      return url.href
  } catch {}
}
// Uses the locked parser and table/strike extensions from Aibo's
// packages/work-ui/src/plane/markdown.tsx (7bd64323). BlockSuite 0.22.4
// affine-shared/src/adapters/markdown/{markdown,gfm}.ts consulted for syntax.
// Read-only React output only. Do not import blocks, assets or raw HTML.
let loaded: Parser | undefined
let loading: Promise<Parser> | undefined
// Once it is here every page is laid out at first sight.
const loadParser = () =>
  (loading ??= fetchParser().then(
    (parser) => (loaded = parser),
    (error) => {
      loading = undefined
      throw error
    }
  ))
async function fetchParser() {
  const [md, table, tasks, strike, tableSyntax, taskSyntax, strikeSyntax, strong] = await Promise.all([
    import('mdast-util-from-markdown'),
    import('mdast-util-gfm-table'),
    import('mdast-util-gfm-task-list-item'),
    import('mdast-util-gfm-strikethrough'),
    import('micromark-extension-gfm-table'),
    import('micromark-extension-gfm-task-list-item'),
    import('micromark-extension-cjk-friendly-gfm-strikethrough'),
    import('micromark-extension-cjk-friendly')
  ])
  return (source: string) =>
    md.fromMarkdown(source, {
      extensions: [
        { disable: { null: ['htmlFlow', 'htmlText', 'definition'] } },
        tableSyntax.gfmTable(),
        taskSyntax.gfmTaskListItem(),
        strikeSyntax.gfmStrikethroughCjkFriendly({ singleTilde: false }),
        // A Korean word goes on right after the bold part of it, which the plain rules do not allow.
        strong.cjkFriendlyExtension()
      ],
      mdastExtensions: [
        table.gfmTableFromMarkdown(),
        tasks.gfmTaskListItemFromMarkdown(),
        strike.gfmStrikethroughFromMarkdown()
      ]
    })
}

type Parser = Awaited<ReturnType<typeof fetchParser>>
type RowHeading = (text: string, row: number) => ReactNode
type Tick = (next: string) => void
function renderReport(source: string, parse?: Parser | null, rowHeading?: RowHeading, tick?: Tick) {
  const plain = { headings: [] as string[], content: <pre>{source}</pre> }
  // Agent reports are capped at 64k. Larger uploads can use the text viewer.
  if (!parse || source.length > 100_000) return plain
  try {
    const headings: string[] = []
    const tree = parse(source)
    if (tree.children.every((n) => n.type === 'paragraph' && n.children.every((c) => c.type === 'text')))
      return plain

    function render(node: Nodes, key: number): ReactNode {
      const children = () => 'children' in node && node.children.map(render)
      const literal = () => source.slice(node.position?.start.offset, node.position?.end.offset)
      switch (node.type) {
        case 'text':
          return node.value
        case 'heading': {
          const Heading = `h${node.depth}` as const
          const label = headingText(node).trim().replace(/\s+/gu, ' ')
          headings.push(label)
          return (
            <Heading key={key} tabIndex={-1} data-heading={label}>
              {children()}
            </Heading>
          )
        }
        case 'paragraph':
          return <p key={key}>{children()}</p>
        case 'strong':
        case 'blockquote':
          return createElement(node.type, { key }, children())
        case 'emphasis':
          return <em key={key}>{children()}</em>
        case 'delete':
          return <del key={key}>{children()}</del>
        case 'break':
          return <br key={key} />
        case 'thematicBreak':
          return <hr key={key} />
        case 'inlineCode':
          return <code key={key}>{node.value}</code>
        case 'code':
          return (
            <pre key={key}>
              <code>{node.value}</code>
            </pre>
          )
        case 'list':
          return node.ordered ? (
            <ol key={key} start={node.start ?? 1}>
              {children()}
            </ol>
          ) : (
            <ul key={key}>{children()}</ul>
          )
        case 'listItem': {
          if (node.checked == null) return <li key={key}>{children()}</li>
          const [marker] = /^(?:[-+*]|\d+[.)])[ \t]+\[[xX ]\]/.exec(literal()) ?? ['']
          const at = node.position!.start.offset! + marker.length - 2
          return (
            <li key={key} className="d-task">
              <input
                type="checkbox"
                checked={node.checked}
                disabled={!tick || !marker}
                aria-label={literal().slice(marker.length).split('\n')[0].trim() || tr('To-do')}
                onChange={(e) =>
                  tick?.(source.slice(0, at) + (e.target.checked ? 'x' : ' ') + source.slice(at + 1))
                }
              />
              {children()}
            </li>
          )
        }
        case 'table': {
          const [header, ...rows] = node.children
          const cells = (row: typeof header, Cell: 'th' | 'td', index?: number) =>
            row.children.map((cell, i) => (
              <Cell
                key={i}
                scope={Cell === 'th' ? 'col' : undefined}
                style={{ textAlign: node.align?.[i] ?? undefined }}
              >
                {(i === 0 &&
                index !== undefined &&
                cell.children.length === 1 &&
                cell.children[0].type === 'text'
                  ? rowHeading?.(cell.children[0].value, index)
                  : undefined) ?? cell.children.map(render)}
              </Cell>
            ))
          return (
            <div key={key} className="d-report-table" tabIndex={0}>
              <table>
                <thead>
                  <tr>{cells(header, 'th')}</tr>
                </thead>
                <tbody>
                  {rows.map((row, i) => (
                    <tr key={i}>{cells(row, 'td', i)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
        case 'link': {
          const href =
            /^https?:\/\/[^/?#]/i.test(node.url) &&
            !/[\s\\\p{Cc}\p{Cf}]/u.test(node.url) &&
            webUrl(node.url)
          return href ? (
            <WebLink key={key} href={href} title={href}>
              {node.children.length ? children() : href}
            </WebLink>
          ) : (
            literal()
          )
        }
        default:
          return literal()
      }
    }
    return { headings, content: tree.children.map(render) }
  } catch {
    return plain
  }
}

function headingText(node: Nodes): string {
  if ('children' in node) return node.children.map(headingText).join('')
  if ('value' in node) return node.value
  return node.type === 'image' ? (node.alt ?? '') : ' '
}

/** Markdown as it reads. With `tick`, the boxes of its tasks can be ticked and give the new text. */
export function useReportMarkdown(source: string, rowHeading?: RowHeading, tick?: Tick) {
  const [parser, setParser] = useState<Parser | null | undefined>(() => loaded)
  useEffect(() => {
    if (loaded) return
    let active = true
    void loadParser()
      .catch(() => null)
      .then((fn) => {
        if (active) setParser(() => fn)
      })
    return () => {
      active = false
    }
  }, [])
  const latest = useRef(tick)
  latest.current = tick
  const open = !!tick
  const { content, headings } = useMemo(
    () => renderReport(source, parser, rowHeading, open ? (next) => latest.current?.(next) : undefined),
    [source, parser, rowHeading, open]
  )

  return { content, headings, ready: parser !== undefined }
}
