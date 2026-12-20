import { Fragment, type ReactNode } from 'react'
import { WebLink } from '../web-link.tsx'

// React escapes untrusted text. Never render raw HTML, fetch remote images, or
// treat a message link as an application command.
const inline =
  /(`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|\[[^\]\n]{1,200}\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>"`]+|@[\p{L}\p{N}_.-]+)/gu
function spans(text: string) {
  return text.split(inline).map((item, i) => {
    if (i % 2 === 0) return item
    if (item.startsWith('**')) return <strong key={i}>{item.slice(2, -2)}</strong>
    if (item.startsWith('~~')) return <s key={i}>{item.slice(2, -2)}</s>
    if (item.startsWith('*')) return <em key={i}>{item.slice(1, -1)}</em>
    if (item.startsWith('`')) return <code key={i}>{item.slice(1, -1)}</code>
    if (item.startsWith('@'))
      return (
        <span className="bz-mention" key={i}>
          {item}
        </span>
      )
    const split = item.indexOf('](')
    const link = item.startsWith('[') ? item.slice(split + 2, -1) : item
    try {
      const url = new URL(link)
      if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password)
        return (
          <WebLink key={i} href={url.href}>
            {item.startsWith('[') ? item.slice(1, split) : item}
          </WebLink>
        )
    } catch {
      /* malformed URLs stay plain text */
    }
    return item
  })
}
export function Markdown({ text }: { text: string }) {
  const result: ReactNode[] = []
  let lines: string[] = []
  function flush() {
    if (!lines.length) return
    result.push(<p key={result.length}>{spans(lines.join('\n'))}</p>)
    lines = []
  }
  const source = text.split('\n')
  for (let i = 0; i < source.length; i++) {
    const line = source[i]
    if (line.startsWith('```')) {
      flush()
      const start = ++i
      while (i < source.length && !source[i].startsWith('```')) i++
      result.push(
        <pre key={result.length}>
          <code>{source.slice(start, i).join('\n')}</code>
        </pre>
      )
    } else if (/^(?:>|#{1,3}|[-*]|\d+\.) /.test(line)) {
      flush()
      const marker = line.slice(0, line.indexOf(' '))
      const body = spans(line.slice(marker.length + 1))
      result.push(
        <Fragment key={result.length}>
          {marker === '>' ? (
            <blockquote>{body}</blockquote>
          ) : marker.startsWith('#') ? (
            <h4>{body}</h4>
          ) : (
            <div className="bz-bullet">
              <span>{marker.length === 1 ? '•' : marker}</span>
              <div>{body}</div>
            </div>
          )}
        </Fragment>
      )
    } else lines.push(line)
  }
  flush()
  return <div className="bz-markdown">{result}</div>
}
