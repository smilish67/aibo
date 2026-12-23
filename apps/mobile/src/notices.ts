import type { ShellProps } from '@aibo/client'
import { updated } from './host'

// Notifications come from the phone's own service. The PC writes them so that only this phone can
// read them (Core: desktop/push.ts).
type Known = { publicKey: string; notified: boolean }
export const noticesPossible = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const bytes = (text: string) =>
  Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

export async function allowNotices(client: ShellProps['client']) {
  if (!noticesPossible()) return false
  // The phone only asks right after a touch, so this comes before anything that takes time.
  if ((await Notification.requestPermission()) !== 'granted') return false
  const [{ publicKey }, worker] = await Promise.all([
    client.request<Known>('/api/phone'),
    navigator.serviceWorker.ready
  ])
  const old = await worker.pushManager.getSubscription()
  await old?.unsubscribe()
  const now = await worker.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: bytes(publicKey)
  })
  const { endpoint, keys } = now.toJSON()
  await client.request('/api/phone/push', updated('PUT', { endpoint, keys }))
  return true
}
export async function stopNotices(client: ShellProps['client']) {
  await client.request('/api/phone/push', { method: 'DELETE' })
  const worker = await navigator.serviceWorker.ready
  await (await worker.pushManager.getSubscription())?.unsubscribe()
}
