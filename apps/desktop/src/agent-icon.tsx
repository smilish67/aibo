import { useState, type ReactNode } from 'react'
import { SquareTerminal } from 'lucide-react'
import { agentMarks } from '@aibo/client'
import type { AgentChoice } from '@aibo/protocol'

export function AgentIcon({ agent }: { agent: AgentChoice['agent'] }) {
  const mark = agentMarks[agent]
  if (!mark) return <SquareTerminal aria-hidden="true" />
  return (
    <i className="d-agent" aria-hidden="true" style={{ '--hue': mark[1] } as React.CSSProperties}>
      {mark[0]}
    </i>
  )
}

/** A site's own icon, or the given one when the site has none or serves a broken file. */
export function Favicon({ src, children }: { src?: string; children: ReactNode }) {
  const [broken, setBroken] = useState<string>()
  return src && src !== broken ? <img src={src} alt="" onError={() => setBroken(src)} /> : children
}
