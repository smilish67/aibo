import type { Draft } from './model'

const lineBreak = /\r\n?|[\n\v\f\u0085\u2028\u2029]/u

function comparable(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu, ' ')
    .trim()
}

// Local approvals can retain the entire conversation. Never use the raw text as a
// fallback when projecting an edition into a ticket, app, knowledge lookup or export.
export function directText(draft: Draft) {
  const original = draft.directReply
  const empty = { title: '', body: '', citation: '', omitted: true }
  if (!original || draft.source) {
    return empty
  }
  const lines = new Set(
    [original.request, original.quote, original.attribution ?? '', original.label ?? '']
      .flatMap((value) => value.split(lineBreak))
      .map(comparable)
      .filter(Boolean)
  )
  const blocks = [...lines]
  let omitted = false
  function field(text: string) {
    const clean = text
      .split(lineBreak)
      .filter((line) => {
        if (lines.has(comparable(line))) {
          omitted = true
          return false
        }
        return true
      })
      .join('\n')
      .trim()
    const value = comparable(clean)
    // Discard a whole field containing a wrapped or prefixed excerpt, not a fragment.
    if (value && blocks.some((block) => block.length > 1 && value.includes(block))) {
      omitted = true
      return ''
    }
    return clean
  }
  const title = field(draft.title)
  const body = field(draft.body)
  const citation = field(draft.citation)
  return { title, body, citation, omitted }
}
