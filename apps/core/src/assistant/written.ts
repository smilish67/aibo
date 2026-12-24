// The arguments of a tool reach the app only once all of them are there. Text comes as it is written. So
// whoever makes a document or a view writes it as text between two marks, and it can be watched.

export type Paper = { kind: 'document' | 'view'; title: string; width?: number }
type Reader = {
  begin: (paper: Paper) => void
  more: (text: string) => void
  /** `whole` is false when the writing broke off before its end mark. */
  end: (whole: boolean) => void
  /** What stands around it. */
  said: (text: string) => void
}

const start = /<(document|view)((?:\s+[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*>/
const marks = ['<document', '<view']

/** How much at the end of a text may be the beginning of a mark. */
function tail(text: string, mark: string) {
  for (let n = Math.min(mark.length - 1, text.length); n > 0; n--)
    if (text.endsWith(mark.slice(0, n))) return n
  return 0
}
const attribute = (all: string, name: string) =>
  new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)
    .exec(all)
    ?.slice(1)
    .find((value) => value !== undefined)

/** Tells what is written from what is said, while both arrive in pieces. */
export function written(on: Reader) {
  let buffer = ''
  let inside: Paper['kind'] | undefined
  /** Nothing of the paper itself has come yet. */
  let blank = false
  function pass(to: (text: string) => void, length: number) {
    if (length > 0) to(buffer.slice(0, length))
    buffer = buffer.slice(Math.max(length, 0))
  }
  function read() {
    for (;;) {
      if (inside) {
        if (blank) buffer = buffer.trimStart()
        blank &&= !buffer
        const mark = `</${inside}>`
        const at = buffer.indexOf(mark)
        if (at < 0) return pass(on.more, buffer.length - tail(buffer, mark))
        pass(on.more, at)
        buffer = buffer.slice(mark.length)
        inside = undefined
        on.end(true)
        continue
      }
      const found = start.exec(buffer)
      if (found) {
        pass(on.said, found.index)
        buffer = buffer.slice(found[0].length)
        inside = found[1] as Paper['kind']
        blank = true
        const width = Number(attribute(found[2], 'width'))
        on.begin({
          kind: inside,
          title: attribute(found[2], 'title')?.trim() ?? '',
          ...(width ? { width } : {})
        })
        continue
      }
      const open = marks.map((mark) => buffer.indexOf(mark)).filter((at) => at >= 0)
      const held = open.length
        ? Math.min(...open)
        : buffer.length - Math.max(...marks.map((m) => tail(buffer, m)))
      return pass(on.said, held)
    }
  }
  return {
    push(chunk: string) {
      buffer += chunk
      read()
    },
    /** Nothing more comes. */
    end() {
      const left = buffer
      buffer = ''
      if (!inside) return left && on.said(left)
      if (left) on.more(left)
      inside = undefined
      on.end(false)
    }
  }
}
