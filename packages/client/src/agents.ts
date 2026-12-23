import type { AgentChoice } from '@aibo/protocol'
import { tr } from '@aibo/words'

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
  if (state === 'working') return tr('Working')
  if (state === 'blocked')
    return kind === 'question'
      ? tr('Has a question')
      : kind === 'auth'
        ? tr('Login needed')
        : tr('Needs you')
  if (state === 'done') return tr('Finished')
  if (state === 'error') return tr('Error')
}
