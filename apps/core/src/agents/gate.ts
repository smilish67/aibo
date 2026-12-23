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

const local = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:[/?#'"\s]|$)/i
// Things a later undo cannot reach: publishing, sending, deploying, and wiping
// files. Everything else a developer does all day runs without a question.
const rules: [RegExp, string][] = [
  [/\bgit\b[^|;&\n]*\s(?:push|send-email)\b/, word('Push to a remote repository')],
  [
    /\bgh\s+(?:pr\s+(?:create|merge|close|comment|review|edit|ready)|issue\s+(?:create|close|comment|edit|delete)|release\s+(?:create|delete|upload|edit)|repo\s+(?:create|delete|edit|rename|archive)|workflow\s+run|secret|variable|gist\s+create|api\b[^|;&\n]*(?:-X|--method|-f|-F|--field|--input))/,
    word('Put it on GitHub')
  ],
  [/\b(?:npm|pnpm|yarn|bun)\s+(?:publish|unpublish|deprecate)\b/, word('Publish a package')],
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
    /\brm\s+(?:-\S+\s+)*(?:-\S*[rR]\S*|--recursive)\s+(?:-\S+\s+)*(?:["']?(?:\/|~|\$HOME|\.\.|\*|\.(?:\s|$|\/\s)))/,
    word('Delete a whole folder')
  ],
  [/\b(?:Remove-Item|rd|rmdir|del)\b[^|;&\n]*(?:-Recurse|\/s)\b/i, word('Delete a whole folder')],
  [
    /\bgit\b[^|;&\n]*\s(?:reset\s+--hard|clean\s+-\S*f\S*|branch\s+-D|filter-branch|filter-repo)\b/,
    word("Throw away changes that aren't saved")
  ],
  [
    /\bgit\b[^|;&\n]*\s(?:checkout|restore)\s+(?:--\s+)?\.(?:\s|$)/,
    word("Throw away changes that aren't saved")
  ],
  [
    /\b(?:mkfs\S*|dd\s+[^|;&\n]*of=\/dev|shutdown|reboot|diskpart)\b|\bformat\s+[a-z]:/,
    word('Change the state of the PC')
  ],
  [/\b(?:dropdb|DROP\s+(?:DATABASE|TABLE)|TRUNCATE\s+TABLE)\b/i, word('Delete a database')]
]
const sends =
  /\b(?:curl|wget|xh|http|https)\b[^|;&\n]*\s(?:-X\s*(?:POST|PUT|PATCH|DELETE)|--request[ =]?(?:POST|PUT|PATCH|DELETE)|-d|--data\S*|--json|-F|--form\S*|-T|--upload-file|--post-data|--post-file|POST|PUT|PATCH|DELETE)(?:[\s=]|$)/i
const psSends =
  /\b(?:Invoke-RestMethod|Invoke-WebRequest|irm|iwr)\b[^|;&\n]*-Method\s+(?:Post|Put|Patch|Delete)/i

/** Why this command needs the user's word, or undefined when it can simply run. */
export function irreversible(command: string): string | undefined {
  for (const [rule, reason] of rules) if (rule.test(command)) return tr(reason)
  const sending = sends.exec(command) ?? psSends.exec(command)
  if (sending && !local.test(command)) return tr('Send to an outside service')
}
