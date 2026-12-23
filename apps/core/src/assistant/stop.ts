/** The person pressed stop. Otherwise they only cut in, and what is under way goes on. */
export const stopped = (signal: AbortSignal) =>
  signal.aborted && (signal.reason as Error | undefined)?.message === 'stop'
export const calledOff = (why: 'stop' | 'next') => new DOMException(why, 'AbortError')
