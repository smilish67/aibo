// Recovery is scoped to this login, never the origin alone. Keep the live
// window copy if either storage API is unavailable (private mode or quota).
const memory = new Map<string, unknown>()
export function recover<T>(key: string, fallback: T): T {
  if (memory.has(key)) return memory.get(key) as T
  for (const name of ['sessionStorage', 'localStorage'] as const) {
    try {
      const value = window[name].getItem(key)
      if (value !== null) return JSON.parse(value) as T
    } catch {
      /* Try the other store. */
    }
  }
  return fallback
}
export function checkpoint(key: string, value: unknown) {
  memory.set(key, value)
  for (const name of ['sessionStorage', 'localStorage'] as const) {
    try {
      if (value == null) window[name].removeItem(key)
      else window[name].setItem(key, JSON.stringify(value))
      if (name === 'sessionStorage') {
        try {
          localStorage.removeItem(key)
        } catch {
          /* Optional fallback only. */
        }
      }
      if (value == null) memory.delete(key)
      return true
    } catch {
      /* The in-memory draft still survives shell navigation. */
    }
  }
  return false
}
