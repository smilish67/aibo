import { createElement, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Nodes } from 'mdast'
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
async function loadParser() {
  const [md, table, strike, tableSyntax, strikeSyntax] = await Promise.all([
    import('mdast-util-from-markdown'),
    import('mdast-util-gfm-table'),
    import('mdast-util-gfm-strikethrough'),
    import('micromark-extension-gfm-table'),
    import('micromark-extension-gfm-strikethrough')
  ])
  return (source: string) =>
    md.fromMarkdown(source, {
      extensions: [
        { disable: { null: ['htmlFlow', 'htmlText', 'definition'] } },
        tableSyntax.gfmTable(),
        strikeSyntax.gfmStrikethrough({ singleTilde: false })
      ],
      mdastExtensions: [table.gfmTableFromMarkdown(), strike.gfmStrikethroughFromMarkdown()]
    })
}

type Parser = Awaited<ReturnType<typeof loadParser>>
function renderReport(source: string, parse?: Parser | null) {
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
        case 'listItem':
          return <li key={key}>{children()}</li>
        case 'table': {
          const [header, ...rows] = node.children
          const cells = (row: typeof header, Cell: 'th' | 'td') =>
            row.children.map((cell, i) => (
              <Cell
                key={i}
                scope={Cell === 'th' ? 'col' : undefined}
                style={{ textAlign: node.align?.[i] ?? undefined }}
              >
                {cell.children.map(render)}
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
                    <tr key={i}>{cells(row, 'td')}</tr>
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

export function useReportMarkdown(source: string) {
  const [parser, setParser] = useState<Parser | null>()
  useEffect(() => {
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
  const { content, headings } = useMemo(() => renderReport(source, parser), [source, parser])

  return { content, headings, ready: parser !== undefined }
}
