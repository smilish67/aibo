// The arguments of a tool reach the app only once all of them are there. Text comes as it is written. So
// whoever makes a document or a view writes it as text between two marks, and it can be watched.

/** A sketch is seen until the real one is there, and is never laid down. */
export type Paper = { kind: 'document' | 'view' | 'sketch'; title: string; width?: number }
type Reader = {
  begin: (paper: Paper) => void
  more: (text: string) => void
  /** `whole` is false when the writing broke off before its end mark. */
  end: (whole: boolean) => void
  /** What stands around it. */
  said: (text: string) => void
  /** The names of what shaped it. They are for the app, and nobody hears or sees them. */
  by?: (names: string) => void
}

const pair = `\\s+[a-z]+\\s*=\\s*(?:"[^"\\n]*"|'[^'\\n]*')`
const start = RegExp(`^<(document|view|sketch)((?:${pair})*)\\s*>`)
/** What may still become such a mark with the next piece. */
const unfinished = RegExp(
  `^<(?:document|view|sketch)(?:${pair})*(?:\\s+(?:[a-z]+\\s*(?:=\\s*(?:"[^"\\n]*|'[^'\\n]*)?)?)?)?$`
)
const names = /^<(by)>([^<]{0,300})<\/by>/
const marks = ['<document', '<view', '<sketch', '<by>']
const longest = 600

const attribute = (all: string, name: string) =>
  new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)
    .exec(all)
    ?.slice(1)
    .find((value) => value !== undefined)

/** Whether what comes after this text stands in code within a line. There a mark is only spoken of. */
const inCode = (text: string) => text.slice(text.lastIndexOf('\n') + 1).split('`').length % 2 === 0

/** Whether an end mark after this text belongs to an example in it. A document about prompts or pages
 * shows such marks itself. */
function quoted(text: string, kind: string) {
  if (inCode(text)) return true
  const fenced = text.split(/^[ \t]*(?:```|~~~).*$/m)
  const open = fenced.length % 2 === 0 ? fenced.at(-1)! : ''
  return open.split('<' + kind).length > open.split(`</${kind}>`).length
}

/** Tells what is written from what is said, while both arrive in pieces. */
export function written(on: Reader) {
  let buffer = ''
  let inside: Paper['kind'] | undefined
  /** All of it since the last mark that is no longer in the buffer. */
  let before = ''
  function pass(length: number) {
    const text = buffer.slice(0, length)
    if (!text) return
    before += text
    buffer = buffer.slice(length)
    if (inside) on.more(text)
    else on.said(text)
  }
  function close(whole: boolean) {
    inside = undefined
    before = ''
    on.end(whole)
  }
  /** What a `<` begins: a mark, perhaps one, or nothing but words. People talk about `<view>` and
   * `<document>` as well, so a mark has a title, or stands on a line of its own. Now and then a model
   * goes on thinking in its answer, and what it thinks about is the mark it has just written. */
  function begins(at: number) {
    if (inCode(before + buffer.slice(0, at))) return
    const rest = buffer.slice(at)
    const mark = names.exec(rest) ?? start.exec(rest)
    if (!mark) {
      const open = /^<by>[^<]{0,300}(?:<\/?b?y?)?$/.test(rest) || unfinished.test(rest)
      return (open && rest.length < longest) || marks.some((whole) => whole.startsWith(rest))
        ? 'perhaps'
        : undefined
    }
    const title = attribute(mark[2], 'title')?.trim()
    // As it stands in the rules, when a model says to itself how it is done.
    if (title && /^[.…]+$/.test(title)) return
    if (mark[1] === 'by' || title) return mark
    if (/[^\n]*$/.exec(before + buffer.slice(0, at))![0].trim()) return
    const [next] = /[^ \t]/.exec(rest.slice(mark[0].length)) ?? []
    return !next ? 'perhaps' : '\n#<'.includes(next) ? mark : undefined
  }
  /** Where the next mark stands. Without `mark` or `ends`, more has to come to tell. */
  function next(): { at: number; mark?: RegExpExecArray; ends?: true } {
    for (let at = buffer.indexOf('<'); at >= 0; at = buffer.indexOf('<', at + 1)) {
      const end = `</${inside}>`
      const rest = buffer.slice(at)
      if (inside && end.startsWith(rest.slice(0, end.length))) {
        if (rest.length < end.length) return { at }
        if (inside === 'view' || !quoted(before + buffer.slice(0, at), inside)) return { at, ends: true }
      }
      // The real one ends its sketch, also when somebody forgot to.
      if (inside && inside !== 'sketch') continue
      const mark = begins(at)
      if (mark === 'perhaps') return { at }
      if (mark && (!inside || ['document', 'view'].includes(mark[1]))) return { at, mark }
    }
    return { at: buffer.length }
  }
  function read() {
    for (;;) {
      // Nothing of the paper itself has come yet.
      if (inside && !before) buffer = buffer.trimStart()
      const { at, mark, ends } = next()
      pass(at)
      if (ends) {
        buffer = buffer.slice(`</${inside}>`.length)
        close(true)
        continue
      }
      if (!mark) return
      if (inside) close(false)
      buffer = buffer.slice(mark[0].length)
      if (mark[1] === 'by') {
        on.by?.(mark[2])
        continue
      }
      inside = mark[1] as Paper['kind']
      before = ''
      const width = Number(attribute(mark[2], 'width'))
      on.begin({
        kind: inside,
        title: attribute(mark[2], 'title')?.trim() ?? '',
        ...(width ? { width } : {})
      })
    }
  }
  return {
    push(chunk: string) {
      buffer += chunk
      read()
    },
    /** Nothing more comes. */
    end() {
      // Names are no words, even where their end is missing.
      if (inside || !/^<by>[\s,]*(?:[mc]\d+[\s,]*)*(?:<\/?b?y?)?$/.test(buffer)) pass(buffer.length)
      buffer = ''
      if (inside) close(false)
    }
  }
}
