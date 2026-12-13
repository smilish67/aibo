import { createHash } from 'node:crypto'
import { handoffRequest } from '../../shared/aibo/companion-handoff'

export function createHandoffFilter(): (value: unknown, now: number) => string | undefined {
  const recent = new Map<string, number>()
  return (value, now) => {
    const text = handoffRequest(value)
    if (!text) {
      return
    }
    for (const [digest, until] of recent) {
      if (now >= until) {
        recent.delete(digest)
      }
    }
    const key = createHash('sha256')
      .update(text.normalize('NFKC').replace(/ +/gu, ' '))
      .digest('hex')
    if (recent.has(key) || recent.size >= 4) {
      return
    }
    recent.set(key, now + 15000)
    return text
  }
}
