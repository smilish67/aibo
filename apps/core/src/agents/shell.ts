/** A program with its arguments, in the order they stand. */
export type Command = {
  words: string[]
  /** Texts it is given to read. */
  fed: string[]
  /** The command whose output it reads. */
  from?: Command
  /** What follows it runs only when it went well. */
  and?: boolean
  /** What stands in brackets of its own leaves the folder outside as it is. */
  within: Brackets
}
export type Brackets = { outside?: Brackets }

/** Nobody says which shell a line is for, and they do not agree on how to read it. */
export type Shell = 'sh' | 'powershell' | 'cmd'

/** Something that is worked out only when it runs stands for itself in a command. */
export const unread = '_'
/** The few that are known beforehand. */
const worked = (text: string) =>
  /^\s*mktemp\b/.test(text)
    ? '/tmp/' + unread
    : /^\s*(?:pwd|git\s+rev-parse\s+--show-toplevel|Get-Location)\s*[)`]/i.test(text)
      ? '.'
      : unread

/** A line as the commands it is made of, the way one of the shells would take it. */
function commandsIn(text: string, shell: Shell) {
  const all: Command[] = []
  /** Whether something shows that the line is for this shell, or that it is not. */
  const signs = { its: false, others: false }
  /** Where a quote was opened that nobody closes. Then it is a sign like any other. */
  const open = new Set<number>()
  const [sh, ps, cmd] = [shell === 'sh', shell === 'powershell', shell === 'cmd']
  const escape = { sh: '\\', powershell: '`', cmd: '^' }[shell]
  let within: Brackets = {}
  let i = 0
  const lineEnd = (at: number) =>
    text[at] === '\r' && text[at + 1] === '\n' ? 2 : text[at] === '\n' ? 1 : 0

  /** The text of the string that begins here, and leaves off at the quote that closes it. */
  function string(): string | undefined {
    const [start, quote] = [i, text[i]]
    if (cmd && quote === "'") {
      if (/^'[^']*'(?:[\s;|&)]|$)/.test(text.slice(i))) signs.others = true
      return
    }
    if (open.has(start)) return
    let said = ''
    for (i++; i < text.length; i++) {
      const [c, next] = [text[i], text[i + 1]]
      if (c === quote) {
        if (!ps || next !== quote) return said
        said += quote
        i++
      } else if (quote === "'" || cmd) said += c
      else if (c === escape && next !== undefined) {
        const end = lineEnd(i + 1)
        if (!end) said += sh && !'"\\$`'.includes(next) ? c + next : next
        i += end || 1
      } else if ((c === '$' && next === '(') || c === '`') {
        i += c === '$' ? 2 : 1
        said += worked(text.slice(i))
        read(c === '$' ? ')' : '`')
      } else {
        own()
        said += c
      }
    }
    open.add(start)
    i = start
  }

  const own = () => {
    if (ps && /^\$env:/i.test(text.slice(i, i + 5))) signs.its = true
  }
  /** Takes in commands up to the sign that closes them, or to the end. */
  function read(close = '') {
    const outside = within
    if (close) within = { outside }
    let now: Command = { words: [], fed: [], within }
    let said: string | undefined
    let quoted = false
    /** What the word behind a redirection is: a file, a text, or the mark that ends one. */
    let next: 'file' | 'text' | 'mark' | undefined
    const papers: { mark: string; quoted: boolean; to: Command }[] = []
    const add = (more: string) => (said = (said ?? '') + more)
    const endWord = () => {
      if (said === undefined) return
      if (next === 'text') now.fed.push(said)
      else if (next === 'mark') papers.push({ mark: said, quoted, to: now })
      else if (!next) now.words.push(said)
      said = next = undefined
      quoted = false
    }
    const end = ({ piped = false, and = false } = {}) => {
      endWord()
      next = undefined
      if (now.words.length) all.push(Object.assign(now, { and }))
      now = { words: [], fed: [], within, ...(piped ? { from: now } : {}) }
    }
    /** The texts between the lines, each up to its mark. */
    const take = () => {
      for (const { mark, quoted, to } of papers.splice(0)) {
        const lines: string[] = []
        while (i < text.length) {
          const stop = text.indexOf('\n', i)
          const line = text.slice(i, stop < 0 ? undefined : stop).replace(/\r$/, '')
          i = stop < 0 ? text.length : stop + 1
          if (line.replace(/^\t+/, '') === mark) {
            signs.its = true
            break
          }
          lines.push(line)
        }
        const body = lines.join('\n')
        to.fed.push(body)
        if (!quoted)
          for (const [, inner, ticks] of body.matchAll(/(?<!\\)\$\(([\s\S]*?)\)|(?<!\\)`([^`]*)`/g))
            all.push(...commandsIn(inner ?? ticks, shell).commands)
      }
    }
    for (; i < text.length; i++) {
      const c = text[i]
      const after = text[i + 1] ?? ''
      if (c === close) break
      if (sh && said === undefined && /^[a-z]:\\[^\\]/i.test(text.slice(i, i + 4))) signs.others = true
      if (c === escape && after) {
        const lines = lineEnd(i + 1)
        if (!lines) add(after)
        quoted = true
        i += lines || 1
      } else if (c === '\n') {
        end()
        if (!papers.length) continue
        i++
        take()
        i--
      } else if (/\s/.test(c)) endWord()
      else if (sh && c === '$' && (after === "'" || after === '"')) continue
      else if (ps && c === '@' && /^@(["'])\r?\n/.test(text.slice(i, i + 4))) {
        const stop = text.indexOf('\n' + after + '@', i)
        if (stop > 0) signs.its = true
        add(text.slice(i + 2, stop < 0 ? undefined : stop))
        i = stop < 0 ? text.length : stop + 2
      } else if (c === '"' || c === "'") {
        const inner = string()
        add(inner ?? c)
        if (inner !== undefined) quoted = true
      } else if (c === '#' && said === undefined && !cmd) {
        const stop = text.indexOf('\n', i)
        i = (stop < 0 ? text.length : stop) - 1
      } else if (ps && c === '<' && after === '#') {
        const stop = text.indexOf('#>', i)
        i = stop < 0 ? text.length : stop + 1
      } else if (c === '$' && after === '{' && text.indexOf('}', i) > 0) {
        const stop = text.indexOf('}', i)
        add(text.slice(i, stop + 1))
        i = stop
      } else if (c === '(' || (c === '$' && after === '(') || (ps && c === '{') || (sh && c === '`')) {
        i += c === '$' ? 2 : 1
        const is = c === '$' || c === '`' ? worked(text.slice(i)) : unread
        read(c === '{' ? '}' : c === '`' ? '`' : ')')
        add(is)
      } else if (c === ')' || (ps && c === '}')) end()
      else if (c === '<' || c === '>' || (sh && c === '&' && after === '>')) {
        if (/^(?:\d+|\*)$/.test(said ?? '')) said = undefined
        endWord()
        // Behind this sign a command stands, not a file.
        if (sh && after === '(') continue
        const [sign] = /^(?:<<<|<<-?|&>>?|<>|>>|>\||[<>]&|[<>])/.exec(text.slice(i, i + 3))!
        i += sign.length - 1
        next = sh && sign === '<<<' ? 'text' : sh && sign.startsWith('<<') ? 'mark' : 'file'
      } else if (c === '|') {
        end({ piped: after !== '|' })
        if (after === '|' || after === '&') i++
      } else if (c === '&') end({ and: after === '&' })
      else if (c === ';' && !cmd) end()
      else {
        own()
        add(c)
      }
    }
    end()
    within = outside
  }
  while (i < text.length) {
    read()
    i++
  }
  return { commands: all, ...signs }
}

/** The line in every way it can be meant. */
export function readings(line: string) {
  const all = (['sh', 'powershell', 'cmd'] as const).map((shell) => ({
    shell,
    ...commandsIn(line, shell)
  }))
  const its = all.find((reading) => reading.its)
  return its ? [its] : all.filter((reading) => !reading.others)
}

/** The program a word names, wherever it lies. */
export const named = (path: string) =>
  path.includes('://') || (/\s/.test(path) && !/^(?:[A-Za-z]:|[\\/~%$]|\.{1,2}[\\/])/.test(path))
    ? ''
    : path
        .split(/[\\/]/)
        .pop()!
        .toLowerCase()
        .replace(/\.(?:exe|cmd|bat|com)$/, '')
