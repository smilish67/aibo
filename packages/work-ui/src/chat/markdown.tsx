import { Fragment, type ReactNode } from 'react'
import type { Named } from '../feed.ts'
import { WebLink } from '../web-link.tsx'

// React escapes untrusted text. Never render raw HTML, fetch remote images, or
// treat a message link as an application command. What leads into the app is
// named by the server, never by the text of the message.
const inline =
  /(`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|\[[^\]\n]{1,200}\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>"`]+|@[\p{L}\p{N}_.-]+)/gu
type Open = (name: Named) => void
// A key is not found inside a longer one. Text without spaces, such as a Korean particle, may follow.
const wordSign = /[A-Za-z0-9]/
function linked(text: string, names: Named[], open?: Open): ReactNode {
  if (!open || !names.length) return text
  const found: { at: number; name: Named }[] = []
  for (const name of [...names].sort((a, b) => b.text.length - a.text.length))
    for (let at = text.indexOf(name.text); at >= 0; at = text.indexOf(name.text, at + 1)) {
      const end = at + name.text.length
      if (wordSign.test(text.charAt(at - 1)) || wordSign.test(text.charAt(end))) continue
      if (found.every((other) => end <= other.at || at >= other.at + other.name.text.length))
        found.push({ at, name })
    }
  let plain = 0
  const parts: ReactNode[] = []
  for (const { at, name } of found.sort((a, b) => a.at - b.at)) {
    parts.push(
      text.slice(plain, at),
      <button type="button" className="bz-name" key={at} onClick={() => open(name)}>
        {name.text}
      </button>
    )
    plain = at + name.text.length
  }
  return [...parts, text.slice(plain)]
}
function spans(text: string, names: Named[], open?: Open) {
  return text.split(inline).map((item, i) => {
    const words = (part: string) => linked(part, names, open)
    if (i % 2 === 0) return <Fragment key={i}>{words(item)}</Fragment>
    if (item.startsWith('**')) return <strong key={i}>{words(item.slice(2, -2))}</strong>
    if (item.startsWith('~~')) return <s key={i}>{words(item.slice(2, -2))}</s>
    if (item.startsWith('*')) return <em key={i}>{words(item.slice(1, -1))}</em>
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
export function Markdown({ text, names = [], open }: { text: string; names?: Named[]; open?: Open }) {
  const result: ReactNode[] = []
  let lines: string[] = []
  function flush() {
    if (!lines.length) return
    result.push(<p key={result.length}>{spans(lines.join('\n'), names, open)}</p>)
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
      const body = spans(line.slice(marker.length + 1), names, open)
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
