import { useSyncExternalStore } from 'react'
import { localDate } from './model'

function subscribe(callback: () => void): () => void {
  let timer: number
  function refresh() {
    window.clearTimeout(timer)
    const now = new Date()
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    timer = window.setTimeout(refresh, midnight.getTime() - now.getTime())
    callback()
  }
  refresh()
  document.addEventListener('visibilitychange', refresh)
  return () => {
    window.clearTimeout(timer)
    document.removeEventListener('visibilitychange', refresh)
  }
}
export function useToday(): string {
  return useSyncExternalStore(subscribe, () => localDate(new Date()))
}
