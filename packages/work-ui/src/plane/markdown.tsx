import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { Nodes, Root } from 'mdast'
import { WebLink } from '../web-link.tsx'
import {
  Bold,
  Italic,
  Strikethrough,
  Code,
  List,
  ListOrdered,
  ListChecks,
  TextQuote,
  Heading2
} from 'lucide-react'
import { tr } from '@aibo/words'

// Load only when reading or writing an issue. Keep the source usable even if
// an offline client lacks one of the parser chunks.
async function loadParser() {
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
  const parse = (source: string) =>
    md.fromMarkdown(source, {
      extensions: [
        { disable: { null: ['autolink', 'definition', 'characterReference'] } },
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
  return (source: string) => {
    try {
      return parse(source)
    } catch {
      return undefined
    }
  }
}

type Parser = (source: string) => Root | undefined
let loading: Promise<Parser | undefined> | undefined
function useParser() {
  const [parse, setParse] = useState<Parser>()
  useEffect(() => {
    let live = true
    loading ??= loadParser().catch(() => undefined)
    void loading.then((fn) => {
      if (live) setParse(() => fn)
    })
    return () => {
      live = false
    }
  }, [])
  return parse
}

function safeLink(value: string) {
  if (!/^https?:\/\/[^/?#]/i.test(value) || /[\s\\\p{Cc}\p{Cf}]/u.test(value)) return
  try {
    const url = new URL(value)
    if (!url.username && !url.password && !value.split('/')[2].includes('@')) return url.href
  } catch {
    // Invalid addresses remain literal Markdown.
  }
}

type ReadProps = { value: string; changeTask?: (next: string) => void; taskPending?: boolean }
export function Markdown({ value, changeTask, taskPending }: ReadProps) {
  const parse = useParser()
  const tree = useMemo(() => parse?.(value), [parse, value])

  function render(node: Nodes, key: number): ReactNode {
    const children = () => 'children' in node && node.children.map(render)
    const literal = () => value.slice(node.position?.start.offset, node.position?.end.offset)
    switch (node.type) {
      case 'text':
        return node.value
      case 'html':
        return (
          <span className="pl-literal" key={key}>
            {node.value}
          </span>
        )
      case 'break':
        return <br key={key} />
      case 'paragraph':
        return <p key={key}>{children()}</p>
      case 'heading': {
        const Heading = `h${node.depth}` as const
        return <Heading key={key}>{children()}</Heading>
      }
      case 'strong':
        return <strong key={key}>{children()}</strong>
      case 'emphasis':
        return <em key={key}>{children()}</em>
      case 'delete':
        return <s key={key}>{children()}</s>
      case 'inlineCode':
        return <code key={key}>{node.value}</code>
      case 'code':
        return (
          <pre key={key}>
            <code>{node.value}</code>
          </pre>
        )
      case 'thematicBreak':
        return <hr key={key} />
      case 'blockquote':
        return <blockquote key={key}>{children()}</blockquote>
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
        const start = node.position!.start.offset!
        const marker = literal().match(/^(?:[-+*]|\d+[.)])[ \t]+\[([xX ])\]/)
        const offset = marker && start + marker[0].length - 2
        return (
          <li key={key} className="pl-task">
            <input
              type="checkbox"
              checked={node.checked}
              aria-label={literal().slice(marker?.[0].length).split('\n')[0].trim() || tr('To-do')}
              disabled={(!changeTask && !taskPending) || offset == null}
              aria-disabled={taskPending || undefined}
              onClick={(e) => {
                e.stopPropagation()
                if (taskPending) e.preventDefault()
              }}
              onChange={(e) => {
                if (offset != null)
                  changeTask?.(
                    value.slice(0, offset) + (e.target.checked ? 'x' : ' ') + value.slice(offset + 1)
                  )
              }}
            />
            {children()}
          </li>
        )
      }
      case 'table': {
        const [header, ...rows] = node.children
        const cells = (row: typeof header, Tag: 'th' | 'td') =>
          row.children.map((cell, i) => (
            <Tag
              key={i}
              scope={Tag === 'th' ? 'col' : undefined}
              style={{ textAlign: node.align?.[i] ?? undefined }}
            >
              {cell.children.map(render)}
            </Tag>
          ))
        return (
          <div className="pl-table-scroll" key={key}>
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
        const href = safeLink(node.url)
        if (!href) return literal()
        return (
          <WebLink key={key} href={href} title={href}>
            {node.children.length ? children() : href}
          </WebLink>
        )
      }
      default:
        // Images (including their alt text) and unsupported nodes stay inert.
        return literal()
    }
  }
  // Preserve whitespace verbatim in unformatted notes, including blank lines.
  const plain =
    !value.includes('\\') &&
    tree?.children.every(
      (node) => node.type === 'paragraph' && node.children.every((child) => child.type === 'text')
    )
  return (
    <div className="pl-prose">
      {!tree?.children.length || plain ? <p>{value}</p> : tree.children.map(render)}
    </div>
  )
}

const marks = [
  { label: tr('Bold'), icon: Bold, token: '**', shortcut: 'b' },
  { label: tr('Italic'), icon: Italic, token: '_', shortcut: 'i' },
  { label: tr('Strikethrough'), icon: Strikethrough, token: '~~' },
  { label: tr('Code'), icon: Code, token: '`' }
]
const blocks = [
  { label: tr('Heading'), icon: Heading2, prefix: '## ' },
  { label: tr('Bulleted list'), icon: List, prefix: '- ' },
  { label: tr('Numbered list§issue'), icon: ListOrdered, prefix: '1. ' },
  { label: tr('To-do list'), icon: ListChecks, prefix: '- [ ] ' },
  { label: tr('Quote'), icon: TextQuote, prefix: '> ' }
]
const item = /^([ \t]*)([-+*]|(\d{1,9})[.)])[ \t]+(\[[ xX]\][ \t]+)?/

function lineStart(value: string, pos: number) {
  return pos === 0 ? 0 : value.lastIndexOf('\n', pos - 1) + 1
}

function listAt(node: Nodes | undefined, offset: number): boolean {
  if (!node) return false
  if (node.type === 'listItem' && node.position?.start.offset === offset) return true
  return 'children' in node && node.children.some((child) => listAt(child, offset))
}

type Props = {
  value: string
  change: (v: string) => void
  autoFocus?: boolean
  keyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void
  composing?: (active: boolean) => void
  comment?: boolean
  children?: ReactNode
}

export function BodyInput({ value, change, autoFocus, keyDown, composing, comment, children }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const ime = useRef(false)
  const parse = useParser()
  const label = comment ? tr('Comments') : autoFocus ? tr('Issue description') : tr('Description')
  const actions = [...marks, ...blocks.filter((action) => !comment || action.icon !== Heading2)]

  function replace(from: number, to: number, text: string, start: number, end = start) {
    const el = ref.current!
    if (ime.current || el.value.length + text.length - (to - from) > el.maxLength) return
    const direction = el.selectionDirection
    el.focus()
    // Insert through the browser's editing stack. A collapsed insertion at
    // the current caret otherwise coalesces with typing on either side.
    function select(left: number, right: number) {
      if (left === right && el.selectionStart === left && el.selectionEnd === right) {
        const adjacent = left ? left - 1 : 1
        el.setSelectionRange(adjacent, adjacent)
      }
      el.setSelectionRange(left, right, direction)
    }
    select(from, to)
    if (!el.ownerDocument.execCommand?.('insertText', false, text)) {
      // Older engines without insertText still support plain replacement.
      el.setRangeText(text, from, to)
      change(el.value)
    }
    select(start, end)
  }

  function format(mark: string) {
    const { value, selectionStart: from, selectionEnd: to } = ref.current!
    const selected = value.slice(from, to)
    const n = mark.length
    if (value.slice(0, from).endsWith(mark) && value.startsWith(mark, to)) {
      replace(from - n, to + n, selected, from - n, to - n)
    } else if (selected.length >= 2 * n && selected.startsWith(mark) && selected.endsWith(mark)) {
      replace(from, to, selected.slice(n, -n), from, to - 2 * n)
    } else {
      replace(from, to, mark + selected + mark, from + n, to + n)
    }
  }

  function formatLines(prefix: string) {
    const { value, selectionStart: from, selectionEnd: to } = ref.current!
    const start = lineStart(value, from)
    const end = value.indexOf('\n', to > from && value[to - 1] === '\n' ? to - 1 : to)
    const stop = end < 0 ? value.length : end
    const lines = value.slice(start, stop).split('\n')
    const list = item.test(prefix)
    const matches = lines.map((line) => {
      const indent = line.match(/^[ \t]*/)![0]
      const match = list && line.match(item)
      const kind = match ? (match[4] ? '- [ ] ' : match[3] ? '1. ' : '- ') : undefined
      const same = list ? kind === prefix : line.startsWith(prefix, indent.length)
      return {
        indent,
        same,
        length: match ? match[0].length : indent.length + (same ? prefix.length : 0)
      }
    })
    const remove = matches.every((m) => m.same)
    let first = from,
      last = to
    const text = lines
      .map((line, i) => {
        const { indent, length, same } = matches[i]
        const marker = prefix === '1. ' ? `${i + 1}. ` : prefix
        const next = remove ? indent : same ? line.slice(0, length) : indent + marker
        const delta = next.length - length
        if (!i) first = Math.max(start + next.length, from + delta)
        last += delta
        return next + line.slice(length)
      })
      .join('\n')
    replace(start, stop, text, first, Math.max(first, last))
  }

  function continueList(e: KeyboardEvent<HTMLTextAreaElement>) {
    const { value, selectionStart: pos, selectionEnd } = e.currentTarget
    if (pos !== selectionEnd) return
    const start = lineStart(value, pos)
    const before = value.slice(start, pos)
    const match = before.match(item)
    if (!match) return
    const [prefix, indent, bullet, number, task] = match
    // A line beginning with a dash in a code fence is not a list.
    if (!listAt(parse?.(value), start + indent.length)) return
    e.preventDefault()
    if (before === prefix && (!value[pos] || value[pos] === '\n')) {
      replace(start, pos, '', start)
    } else {
      const next =
        '\n' + indent + (number ? Number(number) + 1 + bullet.at(-1)! : bullet) + (task ? ' [ ] ' : ' ')
      replace(pos, pos, next, pos + next.length)
    }
  }

  return (
    <div className="pl-markdown">
      <textarea
        ref={ref}
        autoFocus={autoFocus}
        rows={comment ? 2 : autoFocus ? 6 : 5}
        name={comment ? 'bodyMd' : 'descriptionMd'}
        aria-label={label}
        maxLength={comment ? 32768 : 100000}
        placeholder={comment ? tr('Write a comment§issue') : tr('Add a description…')}
        value={value}
        onChange={(e) => change(e.target.value)}
        onCompositionStart={() => {
          ime.current = true
          composing?.(true)
        }}
        onCompositionEnd={() => {
          ime.current = false
          composing?.(false)
        }}
        onKeyDown={(e) => {
          if (ime.current || e.nativeEvent.isComposing || e.keyCode === 229) {
            e.stopPropagation()
            return
          }
          const key = e.key.toLowerCase()
          if (e.metaKey && !e.ctrlKey && !e.altKey && key === 'z') {
            if (e.currentTarget.ownerDocument.execCommand?.(e.shiftKey ? 'redo' : 'undo'))
              e.preventDefault()
            return
          }
          const mark = marks.find((m) => m.shortcut === key)
          if (mark && (e.ctrlKey || e.metaKey) && !e.altKey) {
            e.preventDefault()
            format(mark.token)
          } else if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
            continueList(e)
          } else keyDown?.(e)
        }}
      />
      <div className="pl-format">
        <div role="group" aria-label={tr('Formatting for {label}', { label })}>
          {actions.map((action) => {
            const Icon = action.icon
            const shortcut = 'shortcut' in action && action.shortcut
            return (
              <button
                key={action.label}
                type="button"
                aria-label={action.label}
                title={action.label + (shortcut ? ' (Ctrl / ⌘ ' + shortcut.toUpperCase() + ')' : '')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => ('token' in action ? format(action.token) : formatLines(action.prefix))}
              >
                <Icon />
              </button>
            )
          })}
        </div>
        {children}
      </div>
    </div>
  )
}
