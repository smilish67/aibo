import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { worktreeDestination } from './host.ts'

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
  [/\bgit\b[^|;&\n]*\s(?:push|send-email)\b/, '원격 저장소에 올리기'],
  [
    /\bgh\s+(?:pr\s+(?:create|merge|close|comment|review|edit|ready)|issue\s+(?:create|close|comment|edit|delete)|release\s+(?:create|delete|upload|edit)|repo\s+(?:create|delete|edit|rename|archive)|workflow\s+run|secret|variable|gist\s+create|api\b[^|;&\n]*(?:-X|--method|-f|-F|--field|--input))/,
    'GitHub에 반영하기'
  ],
  [/\b(?:npm|pnpm|yarn|bun)\s+(?:publish|unpublish|deprecate)\b/, '패키지 공개하기'],
  [/\b(?:cargo|gem|poetry|uv|flit|hatch)\s+(?:publish|push)\b|\btwine\s+upload\b/, '패키지 공개하기'],
  [/\b(?:docker|podman)\s+(?:push|system\s+prune|volume\s+(?:rm|prune))\b/, '이미지 올리기 또는 정리'],
  [
    /\b(?:vercel|netlify|wrangler|fly|flyctl|heroku|firebase|railway|surge|serverless|sls|cdk|pulumi)\b(?!\s+(?:--version|-v|help|dev|login|whoami|list|ls|logs|status)\b)/,
    '서비스에 배포하기'
  ],
  [/\bterraform\s+(?:apply|destroy|import|state)\b/, '인프라 변경하기'],
  [
    /\b(?:kubectl|helm|oc)\s+(?!get\b|describe\b|logs\b|version\b|config\b|explain\b|list\b|status\b)/,
    '클러스터 변경하기'
  ],
  [/\b(?:aws|gcloud|az|gsutil|doctl)\s+(?!--version|help\b|configure\s+list)/, '클라우드 명령 실행하기'],
  [/(?:^|[\s;&|(])(?:ssh|scp|sftp|rsync\s[^;&|\n]*\S+:)\s*/, '다른 컴퓨터에 접속하기'],
  [/(?:^|[\s;&|(])(?:sendmail|mail|mutt|msmtp)\s/, '메일 보내기'],
  [/(?:^|[\s;&|(])(?:sudo|doas|runas)\s/, '관리자 권한으로 실행하기'],
  [
    /\brm\s+(?:-\S+\s+)*(?:-\S*[rR]\S*|--recursive)\s+(?:-\S+\s+)*(?:["']?(?:\/|~|\$HOME|\.\.|\*|\.(?:\s|$|\/\s)))/,
    '폴더 통째로 지우기'
  ],
  [/\b(?:Remove-Item|rd|rmdir|del)\b[^|;&\n]*(?:-Recurse|\/s)\b/i, '폴더 통째로 지우기'],
  [
    /\bgit\b[^|;&\n]*\s(?:reset\s+--hard|clean\s+-\S*f\S*|branch\s+-D|filter-branch|filter-repo)\b/,
    '저장하지 않은 변경 버리기'
  ],
  [/\bgit\b[^|;&\n]*\s(?:checkout|restore)\s+(?:--\s+)?\.(?:\s|$)/, '저장하지 않은 변경 버리기'],
  [
    /\b(?:mkfs\S*|dd\s+[^|;&\n]*of=\/dev|shutdown|reboot|diskpart)\b|\bformat\s+[a-z]:/,
    'PC 상태 바꾸기'
  ],
  [/\b(?:dropdb|DROP\s+(?:DATABASE|TABLE)|TRUNCATE\s+TABLE)\b/i, '데이터베이스 지우기']
]
const sends =
  /\b(?:curl|wget|xh|http|https)\b[^|;&\n]*\s(?:-X\s*(?:POST|PUT|PATCH|DELETE)|--request[ =]?(?:POST|PUT|PATCH|DELETE)|-d|--data\S*|--json|-F|--form\S*|-T|--upload-file|--post-data|--post-file|POST|PUT|PATCH|DELETE)(?:[\s=]|$)/i
const psSends =
  /\b(?:Invoke-RestMethod|Invoke-WebRequest|irm|iwr)\b[^|;&\n]*-Method\s+(?:Post|Put|Patch|Delete)/i

/** Why this command needs the user's word, or undefined when it can simply run. */
export function irreversible(command: string): string | undefined {
  for (const [rule, reason] of rules) if (rule.test(command)) return reason
  const sending = sends.exec(command) ?? psSends.exec(command)
  if (sending && !local.test(command)) return '외부 서비스로 보내기'
}
