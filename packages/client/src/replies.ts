// Match a socket echo with its HTTP response. Modern request IDs take
// precedence; text is only a fallback across transports for an older peer.
type Receipt = {
  id?: string
  key: string
  slot: string
  at: number
  seen: Set<'ws' | 'http'>
  line: string
}
export class ReplyReceipts {
  #recent: Receipt[] = []
  /** What the answer to a request said, once it has arrived. */
  text(slot: string, id: string) {
    const found = this.#recent.find((r) => r.slot === slot && r.id === id)
    return found && (JSON.parse(found.key)[1] as string)
  }
  receive(
    slot: string,
    via: 'http' | 'ws',
    msg: { requestId?: string; id?: string; text: string; anchorId?: string }
  ) {
    const now = Date.now()
    this.#recent = this.#recent.filter((r) => now - r.at < 60000).slice(-199)
    const id = msg.requestId || msg.id
    const key = JSON.stringify([msg.anchorId, msg.text])
    const previous =
      (id && this.#recent.find((r) => r.slot === slot && r.id === id)) ||
      this.#recent.find((r) => r.slot === slot && (!id || !r.id) && r.key === key && !r.seen.has(via))
    if (previous) {
      previous.id ??= id
      previous.seen.add(via)
      return { line: previous.line, duplicate: true }
    }
    const line = crypto.randomUUID()
    this.#recent.push({ slot, key, id, at: now, seen: new Set([via]), line })
    return { line, duplicate: false }
  }
}
