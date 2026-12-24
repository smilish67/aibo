import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { tr, word } from '@aibo/words'
import { worktreeDestination } from '../desktop/host.ts'

// The agent CLI runs every command without asking when the user's own settings
// say so. This folder, passed to our session only, makes it ask Aibo first. The
// user's settings and project files stay untouched. A plain echo works the same
// in every shell and needs no runtime.
const hooks = JSON.stringify({
  'aibo-gate': {
    PreToolUse: [
      {
        matcher: 'run_command',
        hooks: [{ type: 'command', command: 'echo {"decision":"force_ask"}', timeout: 10 }]
      }
    ]
  }
})
const quoted = JSON.stringify({
  'aibo-gate': {
    PreToolUse: [
      {
        matcher: 'run_command',
        hooks: [{ type: 'command', command: `echo '{"decision":"force_ask"}'`, timeout: 10 }]
      }
    ]
  }
})
export async function gateFolder(dataRoot: string, host: string) {
  const native = process.platform === 'win32' && host === 'local'
  const root = join(dataRoot, 'agent-gate', native ? 'windows' : 'posix')
  const dir = join(root, '.agents')
  const file = join(dir, 'hooks.json')
  const content = native ? hooks : quoted
  await mkdir(dir, { recursive: true, mode: 0o700 })
  if ((await readFile(file, 'utf8').catch(() => '')) !== content) {
    const tmp = file + '.' + randomUUID()
    await writeFile(tmp, content, { mode: 0o600 })
    await rename(tmp, file)
  }
  return worktreeDestination(host, root)
}

// Things a later undo cannot reach: publishing, sending, deploying, and wiping
// files. Everything else a developer does all day runs without a question.
const rules: [RegExp, string][] = [
  [
    /\bgh\s+(?:pr\s+(?:create|merge|close|comment|review|edit|ready)|issue\s+(?:create|close|comment|edit|delete)|release\s+(?:create|delete|upload|edit)|repo\s+(?:create|delete|edit|rename|archive)|workflow\s+run|secret|variable|gist\s+create|api\b[^|;&\n]*(?:-X|--method|-f|-F|--field|--input))/,
    word('Put it on GitHub')
  ],
  [
    /\b(?:cargo|gem|poetry|uv|flit|hatch)\s+(?:publish|push)\b|\btwine\s+upload\b/,
    word('Publish a package')
  ],
  [
    /\b(?:docker|podman)\s+(?:push|system\s+prune|volume\s+(?:rm|prune))\b/,
    word('Push or clear container images')
  ],
  [
    /\b(?:vercel|netlify|wrangler|fly|flyctl|heroku|firebase|railway|surge|serverless|sls|cdk|pulumi)\b(?!\s+(?:--version|-v|help|dev|login|whoami|list|ls|logs|status)\b)/,
    word('Deploy to a service')
  ],
  [/\bterraform\s+(?:apply|destroy|import|state)\b/, word('Change the infrastructure')],
  [
    /\b(?:kubectl|helm|oc)\s+(?!get\b|describe\b|logs\b|version\b|config\b|explain\b|list\b|status\b)/,
    word('Change the cluster')
  ],
  [
    /\b(?:aws|gcloud|az|gsutil|doctl)\s+(?!--version|help\b|configure\s+list)/,
    word('Run a cloud command')
  ],
  [/(?:^|[\s;&|(])(?:ssh|scp|sftp|rsync\s[^;&|\n]*\S+:)\s*/, word('Connect to another computer')],
  [/(?:^|[\s;&|(])(?:sendmail|mail|mutt|msmtp)\s/, word('Send mail')],
  [/(?:^|[\s;&|(])(?:sudo|doas|runas)\s/, word('Run as administrator')],
  [
    /\b(?:mkfs\S*|dd\s+[^|;&\n]*of=\/dev|shutdown|reboot|diskpart)\b|\bformat\s+[a-z]:/,
    word('Change the state of the PC')
  ]
]
const deletes = [
  /^rm\s+(?:-\S+\s+)*(?:-\S*[rR]\S*|--recursive)\s+(?:-\S+\s+)*(?:\/|~|\$HOME|\.\.|\*|\.(?:\s|$|\/\s))/,
  /^(?:remove-item|rd|rmdir|del)\b.*(?:-recurse|\/s)\b/i
]
// This one is also looked for in strings, because that is where a query stands.
const databases = /\b(?:dropdb|DROP\s+(?:DATABASE|TABLE)|TRUNCATE\s+TABLE)\b/i

// A command line is judged as the simple commands it is made of, so that neither what is chained to
// one nor what merely stands in a string of another decides about it. Bash, PowerShell and cmd do not
// agree on how to read a line. Where they differ, it is read in each way, and one that asks is enough.
function split(text: string, escapes: boolean) {
  const commands: string[][] = []
  /** What an opening bracket interrupted. */
  const outer: { words: string[]; tick: boolean }[] = []
  let words: string[] = []
  let word: string | undefined
  let comment = false
  const add = (more: string) => (word = (word ?? '') + more)
  const endWord = () => {
    if (word !== undefined) words.push(word)
    word = undefined
  }
  const end = () => {
    endWord()
    if (words.length) commands.push(words)
    words = []
  }
  const open = (tick: boolean) => {
    endWord()
    outer.push({ words, tick })
    words = []
  }
  const close = () => {
    end()
    const before = outer.pop()
    // The command around it goes on, with something in that place that cannot be read.
    if (before) words = [...before.words, '_']
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    const next = text[i + 1] ?? ''
    if ((c === '\\' || c === '`') && /[\r\n]/.test(next)) {
      endWord()
      i += next === '\r' && text[i + 2] === '\n' ? 2 : 1
    } else if (escapes && c === '\\' && next && '"\' \\;&|()$<>`#'.includes(next)) {
      add(next)
      i++
    } else if ((c === '"' || c === "'") && !comment) {
      let at = i + 1
      while (at < text.length && text[at] !== c) at += escapes && c === '"' && text[at] === '\\' ? 2 : 1
      if (at >= text.length) add(c)
      else {
        const inner = text.slice(i + 1, at)
        add(escapes && c === '"' ? inner.replace(/\\(["\\$`])/g, '$1') : inner)
        // Between double quotes a command in $( ) or backticks still runs.
        if (c === '"')
          for (const [, dollar, tick] of inner.matchAll(/\$\(([\s\S]*)\)|`([^`]*)`/g))
            commands.push(...split(dollar ?? tick, escapes))
        i = at
      }
    } else if (c === '#' && word === undefined) {
      comment = true
      add(c)
    } else if (c === '(' || (c === '$' && next === '(')) {
      open(false)
      if (c === '$') i++
    } else if (c === ')') close()
    else if (c === '`') outer.at(-1)?.tick ? close() : open(true)
    else if (c === '&' && (/[<>]$/.test(word ?? '') || next === '>')) add(c)
    else if (';|&\n\r'.includes(c)) {
      if (c === '\n') comment = false
      end()
    } else if (/\s/.test(c)) endWord()
    else add(c)
  }
  end()
  while (outer.length) close()
  return commands
}

/** The program a word names, wherever it lies. */
const named = (word: string) =>
  word.includes('://')
    ? ''
    : word
        .split(/[\\/]/)
        .pop()!
        .toLowerCase()
        .replace(/\.(?:exe|cmd|bat|ps1)$/, '')
/** A word as the rules see it. A text with spaces cannot be read, unless it is the path of a program. */
const shown = (word: string) =>
  !/\s/.test(word) ? word : /[\\/][^\\/\s]+\.(?:exe|cmd)$/i.test(word) ? named(word) : '_'

const wholeFolder = word('Delete a whole folder')
const push = word('Push to a remote repository')
const discard = word("Throw away changes that aren't saved")
const publish = word('Publish a package')
const send = word('Send to an outside service')

/** What a git command does, by the subcommand behind the options of git itself. */
function git(rest: string[]) {
  let at = 0
  while (rest[at]?.startsWith('-'))
    at += /^(?:-C|-c|--git-dir|--work-tree|--namespace|--config-env)$/.test(rest[at]) ? 2 : 1
  const sub = rest[at]
  const args = rest.slice(at + 1)
  const has = (letter: string, long: string) =>
    args.some((a) => a === long || new RegExp('^-[A-Za-z]*' + letter).test(a))
  if (sub === 'push' || sub === 'send-email') return push
  if ((sub === 'subtree' || sub === 'lfs') && args.includes('push')) return push
  if (sub === 'filter-branch' || sub === 'filter-repo') return discard
  if (sub === 'reset' && args.includes('--hard')) return discard
  if (sub === 'clean' && has('f', '--force') && !has('n', '--dry-run')) return discard
  if (sub === 'branch' && (has('D', '-D') || (has('d', '--delete') && has('f', '--force'))))
    return discard
  if (sub === 'checkout' && args.includes('.')) return discard
  if (sub === 'restore' && args.includes('.'))
    if (!has('S', '--staged') || has('W', '--worktree')) return discard
}

/** Whether a package manager publishes, wherever its options stand. */
function publishes(rest: string[]) {
  const publishing = (w?: string) => /^(?:publish|unpublish|deprecate)$/.test(w ?? '')
  const valued =
    /^(?:-w|-C|-F|--workspace|--prefix|--filter|--dir|--cwd|--registry|--otp|--tag|--access)$/
  const said: string[] = []
  for (let i = 0; i < rest.length; i++)
    if (!rest[i].startsWith('-')) said.push(rest[i])
    else if (valued.test(rest[i]) && !publishing(rest[i + 1])) i++
  for (;;)
    if (said[0] === 'npm' || said[0] === 'recursive' || said[0] === 'multi') said.shift()
    else if (said[0] === 'workspace') said.splice(0, 2)
    else break
  return said[0] === 'workspaces' ? said.some(publishing) : publishing(said[0])
}

const here = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:[/?#]|$)/i
const writes = /^(?:POST|PUT|PATCH|DELETE)$/i
const powershell = /^(?:invoke-restmethod|invoke-webrequest|irm|iwr)$/
/** Letters of curl and wget after which the rest of the word, or the next one, belongs to them. */
const takes: Record<string, string> = { curl: 'oHXdFTuAebcmwxKDrYyzCEPQthU', wget: 'oOPtTUeaiBlARDIQ' }
const sent = /^--(?:data.*|json|form.*|upload-file|post-data|post-file|body-data|body-file)$/
const valued =
  /^--(?:data.*|json|form.*|upload-file|post-data|post-file|body-data|body-file|request|method|header|output|user|url|proxy|connect-to|resolve|config|input-file|max-time|connect-timeout|retry|retry-delay|write-out|user-agent|cookie|cookie-jar|referer|cacert|cert|key)$/

/** Whether a program that fetches something also sends something, and to which addresses. */
function fetching(program: string, args: string[]) {
  const to: string[] = []
  let sends = false
  const unknown = () => to.push('')
  const method = (value = '') => (sends ||= writes.test(value))
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    const ps = /^-(?:me(?:t(?:h(?:od?)?)?)?|custommethod)(?::(.*))?$/i.exec(a)
    if (/^\d*[<>]/.test(a)) {
      if (/^\d*[<>]+$/.test(a)) i++
    } else if (ps) method(ps[1] || args[++i])
    else if (powershell.test(program)) {
      if (/^-(?:body|headers)$/i.test(a)) i++
      else if (/^-uri$/i.test(a)) to.push(args[++i] ?? '')
      else if (a.includes('://') || (i === 0 && !a.startsWith('-'))) to.push(a)
    } else if (program === 'http' || program === 'https' || program === 'xh') {
      if (/^(?:-f|--form|--raw.*|--json)$/.test(a)) sends = true
      else if (/^(?:-o|-a|--auth|--output)$/.test(a)) i++
      else if (a === '--proxy') to.push(args[++i] ?? '')
      else if (writes.test(a)) sends = true
      else if (!a.startsWith('-'))
        if (!to.length && !/^get$/i.test(a)) to.push(a)
        else if (/^[^-=:@\s]*(?::=@|:=|=@|=(?!=)|@)/.test(a)) sends = true
    } else if (a.startsWith('--')) {
      const [, flag, glued] = /^([^=]*)(?:=([\s\S]*))?$/.exec(a)!
      const value = glued ?? (valued.test(flag) ? args[++i] : undefined)
      if (sent.test(flag)) sends = true
      else if (flag === '--request' || flag === '--method') method(value)
      else if (flag === '--url' || flag === '--proxy') to.push(value ?? '')
      else if (/^--(?:connect-to|resolve|config|input-file)$/.test(flag)) unknown()
    } else if (a.startsWith('-') && a.length > 1) {
      for (let j = 1; j < a.length; j++) {
        const letter = a[j]
        if (!takes[program]?.includes(letter)) continue
        const value = a.slice(j + 1) || args[++i]
        if (program === 'curl') {
          if ('dFT'.includes(letter)) sends = true
          else if (letter === 'X') method(value)
          else if (letter === 'x') to.push(value ?? '')
          else if (letter === 'K') unknown()
        } else if (letter === 'i') unknown()
        break
      }
    } else to.push(a)
  }
  const local = (url: string) => here.test(url) || /^:\d*(?:\/|$)/.test(url)
  if (sends && !(to.length && to.every(local))) return send
}

/** Why one simple command needs the user's word. */
function judged(words: string[], depth: number): string | undefined {
  const line = words.map(shown).join(' ')
  for (const [rule, reason] of rules)
    // gh takes the repository in front of what it does.
    if (rule.test(line.replace(/(\bgh)\s+(?:-R|--repo)(?:\s+|=)\S+/, '$1'))) return reason
  const inner = (text: string | undefined) =>
    text && depth < 4 ? reasonFor(text, depth + 1) : undefined
  for (const [i, word] of words.entries()) {
    const program = named(word)
    const rest = words.slice(i + 1)
    const after = (flag: RegExp) => {
      const at = rest.findIndex((a) => flag.test(a))
      return at < 0 ? undefined : rest.slice(at + 1)
    }
    let why: string | undefined
    if (program === 'git') why = git(rest)
    else if (/^(?:npm|pnpm|yarn|bun)$/.test(program)) why = publishes(rest) ? publish : undefined
    else if (/^(?:curl|wget|xh|https?)$/.test(program) || powershell.test(program))
      why = fetching(program, rest)
    else if (/^(?:sh|bash|zsh|dash|ksh|fish|su)$/.test(program)) why = inner(after(/^-[a-z]*c$/)?.[0])
    else if (program === 'cmd') why = inner(after(/^\/[ck]$/i)?.join(' '))
    else if (program === 'powershell' || program === 'pwsh')
      why = inner(
        (after(/^-c(?:o(?:m(?:m(?:a(?:nd?)?)?)?)?)?$/i) ?? rest.filter((a) => /\s/.test(a))).join(' ')
      )
    else if (/^(?:eval|iex|invoke-expression)$/.test(program)) why = inner(rest.join(' '))
    else if (program === 'wsl')
      why = inner((after(/^(?:--|-e|--exec)$/) ?? rest.filter((a) => /\s/.test(a))).join(' '))
    else if (/^(?:rm|remove-item|rd|rmdir|del)$/.test(program)) {
      // Which folder it is stands in the words as they are, also when it has spaces.
      const whole = [program, ...rest].join(' ')
      why = deletes.find((rule) => rule.test(whole)) ? wholeFolder : undefined
    }
    if (why) return why
  }
}

function reasonFor(command: string, depth = 0): string | undefined {
  const readings = [split(command, true)]
  if (command.includes('\\')) readings.push(split(command, false))
  // The quotes in a here-document are none, so there every line is read by itself as well.
  if (command.includes('<<')) for (const row of command.split('\n')) readings.push(split(row, true))
  for (const words of readings.flat()) {
    const why = judged(words, depth)
    if (why) return why
  }
  if (databases.test(command)) return word('Delete a database')
}

/** Why this command needs the user's word, or undefined when it can simply run. */
export function irreversible(command: string): string | undefined {
  const why = reasonFor(command)
  return why && tr(why)
}
