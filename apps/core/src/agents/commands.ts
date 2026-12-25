import { posix } from 'node:path'
import { tr, word } from '@aibo/words'
import { named, readings, unread, type Brackets, type Command, type Shell } from './shell.ts'

// An agent runs its commands without a question, except for what cannot be taken back: publishing,
// sending, deploying, and deleting a lot at once. A line is read as the commands it is made of, so that
// neither what stands beside a command nor what a text merely mentions decides about it. Not every
// program can be known. Where it stays unclear whether one runs what it is given, it is taken to do so.

const github = word('Put it on GitHub')
const publish = word('Publish a package')
const images = word('Push or clear container images')
const deploy = word('Deploy to a service')
const infrastructure = word('Change the infrastructure')
const cluster = word('Change the cluster')
const cloud = word('Run a cloud command')
const computer = word('Connect to another computer')
const mail = word('Send mail')
const administrator = word('Run as administrator')
const machine = word('Change the state of the PC')
const wholeFolder = word('Delete a whole folder')
const database = word('Delete a database')
const push = word('Push to a remote repository')
const discard = word("Throw away changes that aren't saved")
const send = word('Send to an outside service')

/** What is known where a line runs. */
type Line = {
  /** The folder of the project. Deleting something in it is no more than deleting it by its name. */
  folder?: string
  /** The folders in which it may stand by now. */
  at: string[]
  /** What it has set before, by name. */
  values: Map<string, string[]>
  shell: Shell
  /** It may be no command at all, so only programs that are known count. */
  guess?: boolean
  depth: number
  /** How much more may be looked at. A line that takes longer is one that nobody can read. */
  patience: { left: number }
}
type Place = Line & {
  /** What the command reads. */
  heard: string[]
  command: Command
}
type Judge = (args: string[], place: Place) => string | undefined

/** The arguments that are no options, and where each stands. An option in `takes` has a value behind it. */
const plainOf = (args: string[], takes?: RegExp) => {
  const plain: { text: string; at: number }[] = []
  for (let at = 0; at < args.length; at++)
    if (!args[at].startsWith('-')) plain.push({ text: args[at], at })
    else if (takes?.test(args[at])) at++
  return plain
}
/** Whether one of the arguments is this option, also as a letter among others behind one dash. */
const has = (args: string[], letter: string, long: string) =>
  args.some((a) => a === long || (letter && new RegExp('^-[A-Za-z]*' + letter).test(a)))
const dry = (args: string[]) =>
  args.some((a) => /^(?:-h|--help|--dry-run(?:=(?!none|false).*)?)$/.test(a))

const git: Judge = (args, place) => {
  const [first] = plainOf(args, /^(?:-C|-c|--git-dir|--work-tree|--namespace|--config-env)$/)
  // Its own names for commands can run anything.
  for (const said of args.slice(0, first?.at)) {
    const alias = /^alias\.[^=]+=([\s\S]*)$/.exec(said)?.[1]
    if (alias) return inner(alias.startsWith('!') ? alias.slice(1) : 'git ' + alias, place)
  }
  if (!first) return
  // What cannot be read may be options.
  if (/^[_$]/.test(first.text)) return git(args.slice(first.at + 1), place)
  const sub = first.text
  const rest = args.slice(first.at + 1)
  if ((sub === 'push' && !has(rest, 'n', '--dry-run')) || sub === 'send-email')
    return dry(rest) ? undefined : push
  if ((sub === 'subtree' || sub === 'lfs') && rest.includes('push')) return push
  if (sub === 'filter-branch' || sub === 'filter-repo') return discard
  if (sub === 'reset' && rest.includes('--hard')) return discard
  if (sub === 'stash' && /^(?:drop|clear)$/.test(rest[0])) return discard
  if (sub === 'worktree' && rest[0] === 'remove' && has(rest, 'f', '--force')) return discard
  if (sub === 'clean' && has(rest, 'f', '--force') && !has(rest, 'n', '--dry-run')) return discard
  if (
    sub === 'branch' &&
    (has(rest, 'D', '-D') || (has(rest, 'd', '--delete') && has(rest, 'f', '--force')))
  )
    return discard
  if (sub === 'checkout' && (rest.includes('.') || has(rest, 'f', '--force'))) return discard
  if (sub === 'switch' && (has(rest, 'f', '--force') || rest.includes('--discard-changes')))
    return discard
  if (sub === 'restore' && rest.includes('.'))
    if (!has(rest, 'S', '--staged') || has(rest, 'W', '--worktree')) return discard
  if (sub === 'submodule' && rest.includes('foreach'))
    return inner(rest.slice(rest.indexOf('foreach') + 1).join(' '), place)
  if (sub === 'bisect' && rest[0] === 'run') return program(rest.slice(1), place)
  if (sub === 'rebase')
    for (const [at, said] of rest.entries()) {
      const run = /^(?:-x|--exec)(?:=([\s\S]*))?$/.exec(said)
      const why = run && inner(run[1] ?? rest[at + 1], place)
      if (why) return why
    }
}

/** What somebody has called a script tells what it is for: deploy.sh, release:web, docs:publish. */
function calledFor(name: string) {
  const parts = named(name)
    .replace(/\.(?:sh|bash|zsh|ps1|[cm]?[jt]s|py|rb)$/, '')
    .split(':')
  const words = parts.map((part) => part.split(/[._-]/))
  if (words.flat().some((w) => /^(?:check|dry|notes?|tests?|verify|build|plan|prepare|lint)$/.test(w)))
    return
  for (const [verb] of [words[0], words.at(-1)!]) {
    if (verb === 'deploy') return deploy
    if (verb === 'publish' || verb === 'release') return publish
  }
}

const valued = /^(?:-C|-F|-p|--prefix|--filter|--dir|--cwd|--registry|--otp|--tag|--access|--package)$/
const valuedByNpm = /^(?:-w|--workspace|--prefix|--registry|--otp|--tag|--access|--package)$/
/** Package managers. All but npm run a script or a program of the project by its name alone. */
const packages =
  (byName: boolean): Judge =>
  (args, place) => {
    const plain = plainOf(args, byName ? valued : valuedByNpm)
    for (;;)
      if (/^(?:npm|recursive|multi)$/.test(plain[0]?.text)) plain.shift()
      else if (plain[0]?.text === 'workspace') plain.splice(0, 2)
      else if (plain[0]?.text === 'workspaces') plain.splice(0, plain[1]?.text === 'foreach' ? 2 : 1)
      else break
    const [first, second] = plain
    if (!first) return
    if (/^(?:publish|unpublish|deprecate)$/.test(first.text)) return dry(args) ? undefined : publish
    if (first.text === 'dist-tag' && /^(?:add|rm)$/.test(second?.text)) return publish
    if (/^(?:run|run-script)$/.test(first.text)) return second && calledFor(second.text)
    if (/^(?:exec|x|dlx)$/.test(first.text)) return starting(args.slice(first.at + 1), place)
    if (byName) return starting(args.slice(first.at), place)
  }
/** Runs the program that is named first, once what belongs to itself is over. */
const starting = (args: string[], place: Place) => {
  const text = args.findIndex((a) => a === '-c' || a === '--call')
  if (text >= 0 && !plainOf(args.slice(0, text), valued).length) return inner(args[text + 1], place)
  const [first] = plainOf(args, valued)
  return first && program(args.slice(first.at), place)
}

const hub: Judge = (args) => {
  const [first, second] = plainOf(args, /^(?:-R|--repo|-H|--header|-q|--jq|-t|--template|--hostname)$/)
  if (!first || dry(args)) return
  if (
    /^(?:auth|browse|search|status|config|alias|completion|extension|help|version|co)$/.test(first.text)
  )
    return
  if (first.text === 'api') {
    const method = args.findIndex((a) => /^(?:-X|--method)/.test(a))
    const said = method < 0 ? '' : args[method].replace(/^(?:-X|--method)=?/, '') || args[method + 1]
    if (second?.text === 'graphql') return args.some((a) => /\bmutation\b/.test(a)) ? github : undefined
    if (said) return /^get$/i.test(said) ? undefined : github
    return args.some((a) => /^(?:-f|-F|--(?:raw-)?field|--input)/.test(a)) ? github : undefined
  }
  const looks =
    /^(?:list|ls|view|status|diff|checks?|checkout|watch|download|clone|get|item-list|field-list|verify)$/
  return second && !looks.test(second.text) ? github : undefined
}

const docker: Judge = (args, place) => {
  const [first, second] = plainOf(args, /^(?:--context|-H|--host|-l|--log-level|-f|--file|-p)$/)
  const said = `${first?.text} ${second?.text}`
  if (first?.text === 'push' || second?.text === 'push' || /^(?:image|system) prune$/.test(said))
    return images
  if (/^volume (?:rm|prune)$/.test(said) || args.includes('--push')) return images
  if (/^compose down$/.test(said) && has(args, 'v', '--volumes')) return images
  // Something may run inside.
  return anywhere(args, place)
}

/** Tools of a project that also start other programs, such as `uv run twine upload`. */
const projects: Judge = (args, place) => {
  const [first] = plainOf(args)
  if (first?.text === 'run') return starting(args.slice(first.at + 1), place)
  return /^(?:publish|push)$/.test(first?.text) && !dry(args) ? publish : undefined
}

/** Asks unless one of the first words says that it only looks. */
const unless =
  (reason: string, looks: RegExp, words = 1, takes?: RegExp): Judge =>
  (args) => {
    const plain = plainOf(args, takes)
    if (dry(args) || (!plain.length && args.some((a) => /^(?:-v|-V|--version)$/.test(a)))) return
    return plain.slice(0, words).some(({ text }) => looks.test(text)) ? undefined : reason
  }
const onlyFor =
  (reason: string, does: RegExp): Judge =>
  (args) =>
    does.test(plainOf(args)[0]?.text ?? '') && !dry(args) ? reason : undefined

const service = unless(
  deploy,
  /^(?:help|dev|login|logout|whoami|list|ls|logs|status|init|link|open|pull|tail|types|info|synth|diff|preview|emulators:.*)$/
)
const kubernetes = unless(
  cluster,
  /^(?:get|describe|logs|version|config|explain|list|ls|status|top|diff|wait|port-forward|template|show|search|lint|repo|history|api-resources|api-versions|cluster-info|completion|help|env)$/,
  1,
  /^(?:-n|--namespace|--context|--kube-context|--kubeconfig|--cluster|--user|--as|--token|-s|--server|-o|--output|-l|--selector)$/
)
const cloudValues =
  /^--(?:profile|region|output|project|subscription|zone|format|endpoint-url|query|exclude|include)$/
const looking = unless(
  cloud,
  /^(?:ls|list(?:-.*)?|describe(?:-.*)?|get-.*|show|help|version|info|wait|whoami|configure|config|tail|filter-log-events)$/,
  4,
  cloudValues
)
const clouds: Judge = (args, place) => {
  const [service, verb, from, to] = plainOf(args, cloudValues).map((a) => a.text)
  // Fetching from the store changes nothing there.
  if (service === 's3' && /^(?:cp|sync)$/.test(verb) && from?.startsWith('s3://') && to)
    if (!meant(to, place).some((said) => said.startsWith('s3://')))
      return args.includes('--delete') && wide(to, place) ? wholeFolder : undefined
  return looking(args, place)
}
const terraform = onlyFor(infrastructure, /^(?:apply|destroy|import|state|taint|untaint|force-unlock)$/)

/** An address of this computer. The port may be one that is filled in only when it runs, or follow
 * behind the text. */
const here =
  /^(?:(?:https?|wss?):\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::(?:\d+|\$(?:env:)?\w+|\$?\{[^{}]*\}|%\w+%))?(?:[/?#]|:?$)/i
const writes = /^(?:POST|PUT|PATCH|DELETE)$/i
/** Letters of curl and wget after which the rest of the word, or the next one, belongs to them. */
const takes: Record<string, string> = { curl: 'oHXdFTuAebcmwxKDrYyzCEPQthU', wget: 'oOPtTUeaiBlARDIQ' }
const sent = /^--(?:data.*|json|form.*|upload-file|post-data|post-file|body-data|body-file)$/
const withValue =
  /^--(?:data.*|json|form.*|upload-file|post-data|post-file|body-data|body-file|request|method|header|output|user|url|proxy|connect-to|resolve|config|input-file|max-time|connect-timeout|retry|retry-delay|write-out|user-agent|cookie|cookie-jar|referer|cacert|cert|key)$/
/** A program that fetches something. It asks when it sends something, unless only to this computer. */
const fetching =
  (program: 'curl' | 'wget' | 'http' | 'powershell'): Judge =>
  (args) => {
    const to: string[] = []
    let sends = false
    const unknown = () => to.push('')
    const method = (value = '') => (sends ||= writes.test(value))
    for (let i = 0; i < args.length; i++) {
      const a = args[i]
      const ps = /^-(?:me(?:t(?:h(?:od?)?)?)?|custommethod)(?::(.*))?$/i.exec(a)
      if (ps) method(ps[1] || args[++i])
      else if (program === 'powershell') {
        if (/^-(?:body|headers)$/i.test(a)) i++
        else if (/^-uri$/i.test(a)) to.push(args[++i] ?? '')
        else if (a.includes('://') || (i === 0 && !a.startsWith('-'))) to.push(a)
      } else if (program === 'http') {
        if (/^(?:-f|--form|--raw.*|--json)$/.test(a)) sends = true
        else if (/^(?:-o|-a|--auth|--output)$/.test(a)) i++
        else if (a === '--proxy') to.push(args[++i] ?? '')
        else if (writes.test(a)) sends = true
        else if (!a.startsWith('-'))
          if (!to.length && !/^get$/i.test(a)) to.push(a)
          else if (/^[^-=:@\s]*(?::=@|:=|=@|=(?!=)|@)/.test(a)) sends = true
      } else if (a.startsWith('--')) {
        const [, flag, glued] = /^([^=]*)(?:=([\s\S]*))?$/.exec(a)!
        const value = glued ?? (withValue.test(flag) ? args[++i] : undefined)
        if (sent.test(flag)) sends = true
        else if (flag === '--request' || flag === '--method') method(value)
        else if (flag === '--url' || flag === '--proxy') to.push(value ?? '')
        else if (/^--(?:connect-to|resolve|config|input-file)$/.test(flag)) unknown()
      } else if (a.startsWith('-') && a.length > 1) {
        for (let j = 1; j < a.length; j++) {
          const letter = a[j]
          if (!takes[program].includes(letter)) continue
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
    // Read by the rules of another shell, a text falls apart. Its pieces are no addresses.
    const places = to.filter((a) => !/^[^$]*["'{}\\,]/.test(a))
    if (sends && !(places.length && places.every(local))) return send
  }

/** What every shell has set beforehand. */
const given: [RegExp, string[]][] = [
  [/^(?:tmpdir|temp|tmp)$/i, ['/tmp']],
  [/^(?:HOME|USERPROFILE)$/, ['~']],
  [/^PWD$/, ['.']]
]
/** Every way a text can be meant, with what the line has set before. */
function meant(said: string, line: Line, depth = 0): string[] {
  look(line, said.length / 100)
  const names = line.shell === 'cmd' ? /%(\w+)%/ : /\$(?:env:)?(\w+)|\$\{(?:env:)?(\w+)[^}]*\}/i
  const found = names.exec(said)
  const name = found?.[1] ?? found?.[2] ?? ''
  const known = line.values.get(name) ?? given.find(([names]) => names.test(name))?.[1]
  if (!found || !known || depth > 4) return [said]
  return known.slice(0, 50).flatMap((value) =>
    meant(
      said.replace(found[0], () => value),
      line,
      depth + 1
    )
  )
}
/** A path the way Linux writes it, also when it is one of Windows or stands in another system. */
const slashes = (path: string) =>
  path
    .replaceAll('\\', '/')
    .replace(/^\/\/(?:wsl\.localhost|wsl\$)\/[^/]+/i, '')
    .replace(/^\/(?:mnt\/)?([a-z])(?=\/|$)/i, '$1:')
/** Whether a path begins somewhere else than in the folder the line stands in. */
const away = (path: string, { shell }: Pick<Line, 'shell'>) =>
  (shell === 'cmd' ? /^(?:[%/\\]|[A-Za-z]:)/ : /^(?:[~$/\\]|[A-Za-z]:)/).test(path)
/** Whether deleting this takes more with it than something inside the project. */
function wide(target: string, line: Line): boolean {
  const top = line.folder && posix.normalize(slashes(line.folder)).replace(/\/+$/, '').toLowerCase()
  const home = /^(?:\/home|\/users|[a-z]:\/users)\/[^/]+/.exec(top ?? '')?.[0]
  return meant(target, line).some((said) =>
    (away(said, line) ? [''] : line.at).some((at) => {
      let path = posix.normalize(slashes(at ? at + '/' + said : said)).replace(/(.)\/+$/, '$1')
      if (home) path = path.replace(/^~(?=\/)/, () => home)
      if (top && path.toLowerCase().startsWith(top + '/')) path = path.slice(top.length + 1)
      if (/^\/(?:private\/)?(?:var\/)?tmp\/+[^/*]/.test(path)) return false
      if (/^[a-z]:\/users\/[^/]+\/appdata\/local\/temp\/+[^/*]/i.test(path)) return false
      // Nothing but dots, stars and slashes is everything there is.
      return (
        /^[*./]*$/.test(path) || /^\.\.\//.test(path) || away(path, line) || /(?:^|\/)\.git$/.test(path)
      )
    })
  )
}
/** What finds files by their name in a part of the project. */
const narrows = ({ words }: Command, line: Line) =>
  /^(?:find|fd|fdfind|gci|get-childitem|dir|ls|rg)$/.test(named(words[0])) &&
  words.some((w) => /^-(?:i?name|i?path|i?regex|type|filter|include)$/i.test(w)) &&
  !words.slice(1).some((w) => (away(w, line) || w.startsWith('..')) && wide(w, line))
/** Whether one of the words that stand in front of the arguments names one of these. */
const calledBy = ({ words }: Command, names: RegExp) => words.some((w) => names.test(named(w)))
/** A listing that reaches every folder below and hands over what it finds, so that deleting that is
 * deleting a folder with all that is in it. */
function listing({ command }: Place) {
  for (let { from } = command; from; { from } = from) {
    // In other shells `ls -r` only turns the order around.
    const lists =
      calledBy(from, /^(?:gci|get-childitem)$/) ||
      (calledBy(command, /^(?:ri|remove-item)$/) && calledBy(from, /^(?:dir|ls)$/))
    if (lists && from.words.some((w) => /^(?:-r(?:e(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?)?|-s|\/s)$/i.test(w)))
      return from
  }
}
const deleting: Judge = (args, place) => {
  const about = /^-(?:erroraction|ea|include|exclude|filter|depth)$/i
  const plain = (all: string[]) =>
    all.filter(
      (a, i) => !/^(?:-.|\/[a-z]$)/i.test(a) && !(i && about.test(all[i - 1])) && a !== '{}' && a !== '+'
    )
  const targets = plain(args)
  if (!args.some((a) => /^(?:-[dfiIvrR]*[rR][dfiIvrR]*|--recursive|-r(?:e(?:c.*)?)?|\/s)$/i.test(a))) {
    const from = listing(place)
    if (from) {
      const listed = plain(
        from.words.slice(from.words.findIndex((w) => /^(?:gci|get-childitem|dir|ls)$/i.test(w)) + 1)
      )
      const folders = listed.length ? listed : ['.']
      return !narrows(from, place) && folders.some((folder) => wide(folder, place))
        ? wholeFolder
        : undefined
    }
    // Everything in a folder, also without the folder itself.
    const emptied =
      calledBy(place.command, /^(?:del|erase|ri|remove-item)$/) &&
      targets.some((target) => {
        const folder = /^([\s\S]*[\\/])?\*(?:\.\*)?$/.exec(target)
        return folder && wide((folder[1] ?? '') + unread, place)
      })
    return emptied ? wholeFolder : undefined
  }
  if (targets.length) return targets.some((target) => wide(target, place)) ? wholeFolder : undefined
  return place.command.from && !narrows(place.command.from, place) ? wholeFolder : undefined
}
const finding: Judge = (args, place) => {
  const run = args.findIndex((a) => /^-(?:exec|execdir|ok|okdir)$/.test(a))
  const search = { ...place.command, words: ['find', ...args], from: undefined }
  if (run >= 0) {
    const why = judged({ ...search, words: args.slice(run + 1), from: search }, place)
    if (why) return why
  }
  const deletes = args.includes('-delete') || (run >= 0 && /^(?:rm|unlink)$/.test(named(args[run + 1])))
  return deletes && !narrows(search, place) ? wholeFolder : undefined
}

const databases =
  /\b(?:dropdb|DROP\s+(?:DATABASE|TABLE|SCHEMA)|TRUNCATE\s+TABLE|flushall|flushdb|dropDatabase\s*\()/i

const shell: Judge = (args, place) => {
  const text = args.findIndex((a) => /^-[a-z]*c$/.test(a))
  if (text >= 0)
    return inner(
      args.slice(text + 1).find((a) => a !== '--'),
      place
    )
  const [script] = plainOf(args, /^(?:-o|-O|--rcfile|--init-file)$/)
  if (script && script.text !== '-') return calledFor(script.text)
  return inner(place.heard.join('\n'), place)
}
const prompt: Judge = (args, place) => {
  const text = args.findIndex((a) => /^\/[ck]/i.test(a))
  if (text < 0) return inner(place.heard.join('\n'), place)
  return inner([args[text].slice(2), ...args.slice(text + 1)].join(' ').trim(), place)
}
const powershell: Judge = (args, place) => {
  const at = (flag: RegExp) => args.findIndex((a) => flag.test(a))
  const text = at(/^-c(?:o(?:m(?:m(?:a(?:nd?)?)?)?)?)?$/i)
  if (text >= 0) return inner(args.slice(text + 1).join(' '), place)
  // Nobody can tell what this one does.
  if (at(/^-e(?:c|nc.*)?$/i) >= 0) return word('Run a command')
  const file = at(/^-f(?:i(?:le?)?)?$/i)
  if (file >= 0) return calledFor(args[file + 1] ?? '')
  return inner(args.filter((a) => /\s/.test(a)).join(' ') || place.heard.join('\n'), place)
}
const wsl: Judge = (args, place) => {
  if (args.some((a) => /^(?:--shutdown|--terminate|-t|--unregister)$/.test(a))) return machine
  const own = /^(?:-d|--distribution|-u|--user|--cd|--shell-type|--system)$/
  const [first] = plainOf(args, own)
  return first && program(args.slice(first.at), place)
}
/** A text in code, and what belongs to a comment. Comments are matched so that a quote in one opens
 * nothing. */
const literals = /((?:^|\s)(?:#|\/\/)[^\n]*)|("""|'''|["'`])((?:\\[\s\S]|(?!\2)[^\\])*)\2/g
/** Calls that delete a folder with all that is in it. */
const removes =
  /\b(rmtree|removedirs|rimraf(?:\.sync|Sync)?|rm_rf|rm_r|remove_dir|remove_entry_secure|remove_tree|rm|rmSync|rmdir|rmdirSync)\b(?:(?:\.sync)?\s*\(|[ \t]+(?="))/g
const sends =
  /\b(?:(?:requests|httpx|axios)\.(post|put|patch|delete)|(fetch|axios|requests\.request|httpx\.request|https?\.request|urlopen|Request))\s*\(/g
/** How a path of the home folder is written. */
const homes =
  /(?:(?:pathlib\.)?Path\.home|(?:os\.)?homedir|Dir\.home)\(\)|process\.env\.(?:HOME|USERPROFILE)\b|(?:os\.environ\[|(?:os\.)?(?:environ\.get|getenv)\(|ENV\[)\s*"~"\s*[\])]/g
/** Calls around a path that leave it where it is. */
const around =
  /^(?:new\s+)?(?:[\w$]+\.)*(?:Path|PurePath|join|resolve|normalize|str|expanduser|fspath)\s*\(/

/** What is between the brackets that open before `at`, and where its first comma stands. */
function between(code: string, at: number) {
  let depth = 0
  let comma = -1
  let end = at
  for (; end < code.length && end < at + 2000; end++) {
    const c = code[end]
    if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) {
      if (!depth--) break
    } else if (c === ',' && !depth && comma < 0) comma = end - at
    else if ((c === '\n' || c === ';') && !depth) break
  }
  const all = code.slice(at, end)
  return {
    all,
    first: comma < 0 ? all : all.slice(0, comma),
    rest: comma < 0 ? '' : all.slice(comma + 1)
  }
}
/** The path an expression stands for, as far as it can be read. Nothing when it is all in names. */
function pathIn(said: string, texts: string[]) {
  const parts: string[] = []
  let left = said
    .replace(/"(\d+)"/g, (kept, i) => (/^(?:HOME|USERPROFILE)$/.test(texts[Number(i)]) ? '"~"' : kept))
    .replace(homes, '"~"')
  while ((left = left.replace(/^[\s,/+)]+/, ''))) {
    const literal = /^[rbuf]{0,2}"(\d+|~)"/i.exec(left)
    const wrapper = around.exec(left)
    if (literal) {
      const text = literal[1] === '~' ? '~' : texts[Number(literal[1])]
      // It begins with a name.
      if (/^\$?\{/.test(text)) break
      parts.push(text)
      left = left.slice(literal[0].length)
    } else if (wrapper) left = left.slice(wrapper[0].length)
    else break
  }
  if (parts.length) return parts.join('/') + (left ? '/' + unread : '')
}
/** What code deletes or sends by the functions of its language. */
function byCalls(written: string, place: Place) {
  if (
    !/\b(?:rm|rmdir|rmSync|rmdirSync|rmtree|removedirs|rimraf|rm_rf|rm_r|remove_\w+|post|put|patch|delete|fetch|axios|request|urlopen|Request)\b/.test(
      written
    )
  )
    return
  const texts: string[] = []
  // From here on a text is only its number, so that code that is merely quoted is not taken for code.
  const bare = written
    .replace(literals, (_, comment, quote, text) => (comment ? ' ' : `"${texts.push(text) - 1}"`))
    // require('rimraf').sync is rimraf.sync.
    .replace(/\brequire\("(\d+)"\)/g, (kept, i) =>
      /^[\w-]+$/.test(texts[Number(i)]) ? texts[Number(i)] : kept
    )
  const textsOf = (said: string) => said.replace(/"(\d+)"/g, (_, i) => texts[Number(i)])
  for (const found of bare.matchAll(removes)) {
    look(place, 10)
    const [, name] = found
    const { all, first } = between(bare, found.index + found[0].length)
    if (/^(?:rm|rmSync|rmdir|rmdirSync)$/.test(name) && !/recursive\s*(?::|=>|=)\s*true/i.test(all))
      continue
    const path = pathIn(first, texts)
    if (path !== undefined && wide(path, place)) return wholeFolder
  }
  // Every address that stands in the code, also one that is kept under a name.
  const hosts = new Set<number>()
  for (const [, key, name, value] of bare.matchAll(/(?:"(\d+)"|\b(host(?:name)?))\s*[:=]\s*"(\d+)"/g))
    if (name || /^host(?:name)?$/.test(texts[Number(key)])) hosts.add(Number(value))
  const addresses = texts.filter((said, i) => hosts.has(i) || /^(?:https?|wss?):\/\//i.test(said))
  if (addresses.length && addresses.every((address) => here.test(address))) return
  for (const found of bare.matchAll(sends)) {
    look(place, 10)
    const [, method, name] = found
    if (method) return send
    const { all, rest } = between(bare, found.index + found[0].length)
    const said = textsOf(all)
    if (/\bmethod["']?\s*[:=]\s*["']?(?:post|put|patch|delete)\b/i.test(said)) return send
    if (/^requests|^httpx/.test(name) && /^\s*["']?(?:post|put|patch|delete)\b/i.test(said)) return send
    if (/^(?:urlopen|Request)$/.test(name) && /\bdata\s*=(?!\s*None\b)/.test(all)) return send
    if (name === 'urlopen' && rest && !/^\s*(?:\w+\s*=|None\b)/.test(rest)) return send
  }
}

/** What is written in another language. Only the texts in it and a few calls can be read. */
const code: Judge = (args, place) => {
  // python -m twine upload is twine upload.
  const at = args.indexOf('-m')
  if (at >= 0 && args.slice(0, at).every((a, i) => a.startsWith('-') || /^-[WX]$/.test(args[i - 1]))) {
    const [module = '', ...rest] = args.slice(at + 1)
    const name = module === 'awscli' ? 'aws' : module
    // Only this module takes what to do with a database as its argument.
    if (name === 'sqlite3' && rest.some((a) => databases.test(a))) return database
    const judge = known.get(name) ?? byPlace.get(name)
    return judge ? judge(rest, place) : calledFor(name)
  }
  const text = args.findIndex((a) => /^(?:-[a-zA-Z]*[ce]|--eval|-p|--print|-r)$/.test(a))
  const [script] = plainOf(args, /^(?:-m|--import|--require|--loader|-r|-W|-X)$/)
  if (text < 0 && script && script.text !== '-') return calledFor(script.text)
  const written = text >= 0 ? (args[text + 1] ?? '') : place.heard.join('\n')
  if (databases.test(written)) return database
  const does = byCalls(written, place)
  if (does) return does
  const maybe = { ...place, guess: true }
  // execFileSync('git', ['push'])
  let words: string[] = []
  let end = 0
  for (const { 0: whole, 2: said, index } of written.matchAll(/(['"`])((?:\\[\s\S]|(?!\1)[^\\])*)\1/g)) {
    if (!/^[\s,[(]*$/.test(written.slice(end, index))) words = []
    end = index + whole.length
    words.push(said)
    const why = /\s/.test(said) ? inner(said, maybe) : words.length > 1 && program(words, maybe)
    if (why) return why
  }
}
const all =
  (reason: string): Judge =>
  () =>
    reason
const list = (names: string) => names.split(' ')
const each = (names: string, judge: Judge) => list(names).map((name): [string, Judge] => [name, judge])

/** Programs that are taken for themselves wherever they stand in a command. */
const known = new Map<string, Judge>([
  ['git', git],
  ...each('gh glab', hub),
  ['npm', packages(false)],
  ...each('pnpm yarn bun', packages(true)),
  ...each('npx pnpx bunx', starting),
  ...each('docker podman', docker),
  ['docker-compose', (args, place) => docker(['compose', ...args], place)],
  ...each('terraform tofu', terraform),
  ...each('kubectl helm', kubernetes),
  ...each('gem flit deno jsr vsce ovsx lerna', onlyFor(publish, /^(?:publish|push)$/)),
  ...each('poetry uv hatch pipenv', projects),
  // cargo +nightly publish
  [
    'cargo',
    (args, place) =>
      onlyFor(publish, /^(?:publish|push)$/)(
        args.filter((a) => !a.startsWith('+')),
        place
      )
  ],
  ['twine', onlyFor(publish, /^upload$/)],
  ['dotnet', (args) => (plainOf(args)[1]?.text === 'push' ? publish : undefined)],
  ['svn', onlyFor(push, /^(?:commit|ci|import)$/)],
  ['curl', fetching('curl')],
  ['wget', fetching('wget')],
  ...each('http https xh', fetching('http')),
  ...each('invoke-restmethod invoke-webrequest irm iwr', fetching('powershell')),
  ...each('sh bash zsh dash ksh fish', shell),
  ['cmd', prompt],
  ...each('powershell pwsh', powershell),
  ...each('eval iex invoke-expression', (args, place) =>
    inner([args.join(' '), ...place.heard].join('\n'), place)
  ),
  ['wsl', wsl],
  ...each('node python python3 py ruby perl php tsx ts-node', code),
  ...each('rm remove-item ri rd rmdir', deleting),
  // With /s these look for the name in every folder below.
  ...each('del erase', (args, place) =>
    args.some((a) => /^\/s$/i.test(a)) ? wholeFolder : deleting(args, place)
  ),
  ['find', finding],
  ...each('sudo doas runas gsudo pkexec', all(administrator)),
  ['dropdb', all(database)],
  // They push to the database of the project.
  ...each('prisma drizzle-kit', (args) =>
    args.some((a) => /^(?:reset|--force-reset)$/.test(a)) ? database : undefined
  ),
  ...each('ssh scp sftp', (args) =>
    plainOf(args).length && !/^-[VGQ]/.test(args[0]) ? computer : undefined
  )
])
/** These names are words or packages as well, so they count only where a program has to stand. */
const byPlace = new Map<string, Judge>([
  ...each(
    'vercel netlify wrangler fly flyctl heroku firebase railway surge serverless sls cdk pulumi',
    service
  ),
  ...each('aws gcloud az gsutil doctl', clouds),
  ['oc', kubernetes],
  [
    'supabase',
    (args) => {
      const [first, second] = plainOf(args).map((a) => a.text)
      const remote = args.some((a) => /^--(?:linked|db-url)(?:=|$)/.test(a))
      return first === 'db' && second === 'reset' && remote ? database : worded(args)
    }
  ],
  ['rsync', (args) => (args.some((a) => /^[^/\\-][^/\\]*:/.test(a)) ? computer : undefined)],
  ...each('sendmail mail mailx mutt msmtp send-mailmessage', all(mail)),
  ...each('su', all(administrator)),
  ...each(
    'shutdown reboot poweroff halt diskpart restart-computer stop-computer format-volume clear-disk',
    all(machine)
  ),
  ['dd', (args) => (args.some((a) => a.startsWith('of=/dev')) ? machine : undefined)],
  ['format', (args) => (args.some((a) => /^[a-z]:/i.test(a)) ? machine : undefined)],
  ['crontab', (args) => (args.length && !args.includes('-l') ? machine : undefined)],
  ['reg', onlyFor(machine, /^delete$/i)],
  [
    'systemctl',
    (args) => (args.some((a) => /^(?:poweroff|reboot|halt|suspend)$/.test(a)) ? machine : undefined)
  ]
])
/** What these are given is read, shown, moved or installed, and never run. */
const readers = new Set(
  list(
    'echo printf cat less more head tail bat ls dir tree stat file wc sort uniq cut tr tee diff cmp comm ' +
      'grep egrep fgrep rg ag ack findstr sls sed awk gawk jq yq cd pushd popd pwd mkdir md touch cp copy ' +
      'xcopy robocopy mv move ren rename ln chmod chown which where whereis type man help info rem test ' +
      '[ [[ true false exit export set unset alias read service journalctl ps ' +
      'pgrep pkill kill killall lsof ss netstat ping dig nslookup host apt apt-get brew pip pip3 pipx ' +
      'choco winget scoop snap dnf yum pacman go rustup vim vi nano code cursor subl open xdg-open ' +
      'explorer tar zip unzip gzip gunzip 7z base64 md5sum sha256sum'
  )
)
const cmdlet =
  /^(?:get|select|where|write|test|set|measure|format|sort|new|copy|move|add|out|convertto|convertfrom|import|export|join|split|resolve|compare|group|rename)-/
/** What stands in front of a program: words of a shell, and programs that only start another one. */
const before = new Set(
  list(
    'if then elif else while until do ! { } & . @ time command exec builtin nohup env nice ionice ' +
      'timeout stdbuf setsid unbuffer caffeinate xargs call start start-process return sshpass corepack ' +
      'winpty dotenv busybox foreach-object % source'
  )
)
/** Behind these stands something to read, whatever the program. */
const text = /^(?:-m|-k|-t|--(?:message|title|body|notes?|description|comment|grep|filter|name))$/

/** Whatever a tool is called, these words of its own mean the same. */
const worded = (args: string[]) => {
  if (dry(args)) return
  const [first, second] = plainOf(args, text).map((a) => a.text)
  if (first === 'deploy' || second === 'deploy') return deploy
  if (first === 'publish' || second === 'publish' || first === 'release') return publish
  if (first === 'push' || second === 'push' || first === 'upload') return send
}

/** Options of the programs in front after which the next word belongs to them: letters, and long ones. */
const valuesOf: Record<string, [string, RegExp?]> = {
  timeout: ['sk', /^--(?:signal|kill-after)$/],
  nice: ['n', /^--adjustment$/],
  ionice: ['cnpPu', /^--(?:class|classdata|pid)$/],
  env: ['uCS', /^--(?:unset|chdir|split-string)$/],
  xargs: ['InPLdasE', /^--(?:max-args|max-procs|max-lines|max-chars|delimiter|arg-file)$/],
  time: ['fo', /^--(?:format|output)$/],
  stdbuf: ['ioe', /^--(?:input|output|error)$/],
  sshpass: ['pfdP'],
  exec: ['a'],
  caffeinate: ['tw'],
  start: ['', /^\/d$/i]
}
/** An option of one of them: its name, its value, and whether that is the next word. */
function option(program: string, word: string, next = '') {
  const [letters, long] = valuesOf[program] ?? ['']
  const [, name, glued] = /^(--[\w-]+|\/[a-z])(?:=([\s\S]*))?$/i.exec(word) ?? []
  if (name)
    return long?.test(name)
      ? { name, value: glued ?? next, more: glued === undefined }
      : { name, value: glued }
  if (!/^-[^-]/.test(word)) return
  for (let i = 1; i < word.length; i++)
    if (letters.includes(word[i]))
      return { name: word[i], value: word.slice(i + 1) || next, more: i === word.length - 1 }
    else if (program === 'xargs' && word[i] === 'i') return { name: 'I', value: word.slice(i + 1) }
}
/** Start-Process takes the program and what it is given apart. Put together again it is a line. */
function started(words: string[], line: Line) {
  let program = ''
  const given: string[] = []
  let to = ''
  for (const word of words) {
    const flag =
      /^-(FilePath|Arg\w*|Wait|NoNewWindow|PassThru|WorkingDirectory|WindowStyle|Verb|Credential|Redirect\w+|UseNewEnvironment|LoadUserProfile|ErrorAction)$/i.exec(
        word
      )?.[1]
    if (flag)
      to = /^(?:Wait|NoNewWindow|PassThru|UseNewEnvironment|LoadUserProfile)$/i.test(flag) ? '' : flag
    else if (/^file/i.test(to)) [program, to] = [word, '']
    else if (/^arg/i.test(to)) given.push(word)
    else if (to) to = ''
    else if (program) given.push(word)
    else program = word
  }
  if (program) return inner([`"${program}"`, ...given].join(' ').replace(/,/g, ' '), line)
}

const inner = (text: string | undefined, line: Line) => {
  if (!text?.trim()) return
  if (line.depth > 7) throw Error('unreadable')
  return reasonFor(text, { ...line, depth: line.depth + 1 })
}
const look = ({ patience }: Line, much = 1) => {
  if ((patience.left -= much) < 0) throw Error('unreadable')
}
const program = (words: string[], place: Line) => judged({ words, fed: [], within: {} }, place)

/** Whether a program among these is known, or a text among them is a command. A program that nobody
 * knows may run what it is given. */
function anywhere(words: string[], place: Place): string | undefined {
  if ([...words, ...place.heard].some((said) => databases.test(said))) return database
  const first = words.findIndex((said) => !said.startsWith('-'))
  for (const [i, said] of words.entries()) {
    const name = named(said)
    const rest = () => {
      look(place, words.length / 100)
      return words.slice(i + 1)
    }
    const why = /\s/.test(said)
      ? !name && !text.test(words[i - 1] ?? '') && inner(said, { ...place, guess: true })
      : words[i - 1] === '--' && !said.startsWith('-')
        ? program([said, ...rest()], place)
        : /^(?:[\w.-]+$|\/|[A-Za-z]:)/.test(said) &&
          (known.get(name) ?? (i === first && i < words.length - 1 ? byPlace.get(name) : undefined))?.(
            rest(),
            place
          )
    if (why) return why
  }
}

/** Why one command needs the user's word. */
function judged(command: Command, line: Line): string | undefined {
  let { words } = command
  // $out = git push
  if (/^\[?\$/.test(words[0]) && /^\+?=$/.test(words[1])) words = words.slice(2)
  const glued = /^\$[\w:.]+\+?=([\s\S]+)$/.exec(words[0] ?? '')?.[1]
  if (glued) words = [glued, ...words.slice(1)]
  let at = 0
  /** The program in front whose options are being passed. */
  let front = ''
  /** What xargs puts its input in place of. */
  let hole = ''
  const small = /^(?:-.*|\d+(?:\.\d+)?[smhd]?|\{\}|\/[a-z]{1,4}|)$/i
  while (
    at < words.length - 1 &&
    (/^[A-Za-z_]\w*\+?=/.test(words[at]) ||
      before.has(named(words[at])) ||
      (at > 0 && small.test(words[at])))
  ) {
    const word = words[at++]
    if (before.has(named(word))) {
      front = named(word)
      const rest = words.slice(at)
      if (front === 'start-process' || (front === 'start' && rest.some((w) => /^-arg/i.test(w))))
        return started(rest, line)
      continue
    }
    const found = option(front, word, words[at])
    if (!found) continue
    if (front === 'env' && /^(?:S|--split-string)$/.test(found.name))
      return inner([found.value, ...words.slice(at + (found.more ? 1 : 0))].join(' '), line)
    if (front === 'xargs' && /^(?:I|--replace)$/.test(found.name)) hole = found.value || '{}'
    if (found.more) at++
  }
  const name = named(words[at] ?? '')
  // Whatever xargs was told to call it, it stands for what comes in.
  const filled = hole && new RegExp('(?<!\\w)' + hole.replace(/[^\w\s]/g, '\\$&') + '(?!\\w)', 'g')
  const args = words.slice(at + 1).map((w) => (filled ? w.replace(filled, '{}') : w))
  // command -v git
  if (words[at - 2] === 'command' && /^-[vV]$/.test(words[at - 1])) return
  const heard = [...command.fed]
  for (let { from } = command; from; { from } = from) {
    look(line, from.words.length / 100)
    const said = from.words.slice(1)
    heard.push(...from.fed, said.join(' '), ...said.filter((a) => /\s/.test(a)))
  }
  const place = { ...line, heard, command }
  const own = (line.guess ? undefined : byPlace.get(name)) ?? known.get(name)
  if (own) return own(args, { ...place, guess: false })
  if (line.guess || readers.has(name) || cmdlet.test(name)) return
  const called = calledFor(words[at] ?? '')
  if (called) return called
  const does = worded(args)
  if (does) return does
  return anywhere(name ? args : words.slice(at), place)
}

/** Keeps what a command sets for those behind it: names with their values, and the folder. */
function follow({ words, and, within }: Command, line: Line, folders: Map<Brackets, string[]>) {
  const set = (name: string, values: string[]) =>
    line.values.set(
      name,
      values.flatMap((value) => meant(value, line))
    )
  const plain = /^(?:export|local|declare|readonly|set)$/i.test(words[0]) ? words.slice(1) : words
  const given = plain.map((word) => /^\$?(?:env:)?([A-Za-z_]\w*)=([\s\S]*)$/i.exec(word))
  if (given.every(Boolean)) for (const [, name, value] of given as RegExpExecArray[]) set(name, [value])
  else if (/^\$\w/.test(words[0]) && words[1] === '=' && words.length === 3)
    set(words[0].slice(1).replace(/^env:/i, ''), [words[2]])
  else if (words[0] === 'for' && words[2] === 'in') set(words[1], words.slice(3))
  const read = words.indexOf('read')
  if (read === 0 || (read === 1 && words[0] === 'while'))
    for (const { text } of plainOf(words.slice(read + 1))) set(text, [unread])
  if (!/^(?:cd|chdir|pushd|popd|sl|set-location|push-location|pop-location)$/i.test(words[0])) return
  const [to] = words.slice(1).filter((a) => a === '-' || !/^(?:-|\/d$)/i.test(a))
  const back = /^pop/i.test(words[0]) || to === '-'
  const next = back ? [''] : meant(to ?? '~', line)
  const now = line.at.flatMap((at) =>
    next.map((said) => (at && !away(said, line) ? at + '/' + said : said))
  )
  // Where nothing makes sure that it got there, it may still stand where it was.
  folders.set(within, and ? now : [...new Set([...line.at, ...now])].slice(0, 20))
}

function reasonFor(text: string, line: Line) {
  look(line, text.length / 100)
  for (const { shell, commands } of readings(text)) {
    const folders = new Map<Brackets, string[]>()
    const values = new Map(line.values)
    for (const command of commands) {
      look(line)
      let place: Brackets | undefined = command.within
      while (place && !folders.has(place)) place = place.outside
      const now = { ...line, shell, values, at: (place && folders.get(place)) ?? line.at }
      const why = judged(command, now)
      if (why) return why
      follow(command, now, folders)
    }
  }
}

/** Why this command needs the user's word, or undefined when it can simply run. `folder` is that of the
 * project, `at` the one it runs in, when the agent says so. */
export function irreversible(
  command: string,
  { folder, at = '' }: { folder?: string; at?: string } = {}
) {
  const line: Line = {
    folder,
    at: [at],
    values: new Map(),
    shell: 'sh',
    depth: 0,
    patience: { left: 100_000 }
  }
  let why: string | undefined
  try {
    why = reasonFor(command, line)
  } catch {
    why = word('Run a command')
  }
  return why && tr(why)
}
