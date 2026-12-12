/** Only these locally authored messages cross IPC. A provider may echo headers or prompts in errors. */
export class ProviderFault extends Error {}

export function cancelled(): Error {
  return new DOMException('연결을 중단했어요.', 'AbortError')
}

export function active(signal: AbortSignal): void {
  if (signal.aborted) throw cancelled()
}

export function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/** Keep a possible prefix of the credential until later deltas disambiguate it. */
export class Reply {
  private pending = ''
  private length = 0
  private readonly parts: string[] = []

  constructor(
    private readonly signal: AbortSignal,
    private readonly onDelta: (text: string) => void,
    private readonly key = ''
  ) {}

  append(text: string): void {
    active(this.signal)
    if (!text) return
    this.length += Buffer.byteLength(text)
    if (this.length > 1024 * 1024 || this.parts.length > 100_000) {
      throw new ProviderFault('답변이 너무 길어 중단했어요. 요청을 나눠 주세요.')
    }
    this.pending += text
    if (this.key && this.pending.includes(this.key)) {
      throw new ProviderFault('서버가 인증 정보를 응답에 포함해 표시를 중단했어요.')
    }
    let cut = this.pending.length
    if (this.key) {
      let start = this.pending.indexOf(this.key[0], Math.max(0, cut - this.key.length + 1))
      while (start >= 0) {
        if (this.key.startsWith(this.pending.slice(start))) {
          cut = start
          break
        }
        start = this.pending.indexOf(this.key[0], start + 1)
      }
    }
    this.flush(cut)
  }

  private flush(cut: number): void {
    if (!cut) return
    const text = this.pending.slice(0, cut)
    this.pending = this.pending.slice(cut)
    this.parts.push(text)
    this.onDelta(text)
    active(this.signal)
  }

  finish(): string {
    active(this.signal)
    this.flush(this.pending.length)
    const answer = this.parts.join('')
    if (!answer.trim())
      throw new ProviderFault('모델이 텍스트를 보내지 않았어요. 모델을 확인해 주세요.')
    return answer
  }
}
