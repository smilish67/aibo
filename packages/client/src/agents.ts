import type { AgentChoice } from '@aibo/protocol'

// Plain monograms. The vendors' logos are trademarks and are not bundled.
export const agentMarks: Partial<
  Record<AgentChoice['agent'], [mark: string, hue: number, name: string]>
> = {
  agy: ['A', 214, 'AGY'],
  codex: ['C', 160, 'Codex'],
  claude: ['Cl', 18, 'Claude Code'],
  gemini: ['G', 262, 'Gemini CLI'],
  opencode: ['O', 40, 'OpenCode'],
  copilot: ['Co', 290, 'Copilot']
}

/** What a person needs to know about a session. An agent at rest needs no words. */
export function doing({ state, kind }: { state?: string; kind?: string }) {
  if (state === 'working') return '일하는 중'
  if (state === 'blocked')
    return kind === 'question' ? '질문 있음' : kind === 'auth' ? '로그인 필요' : '확인 필요'
  if (state === 'done') return '끝남'
  if (state === 'error') return '오류'
}
