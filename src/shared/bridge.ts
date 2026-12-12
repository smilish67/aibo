import type { RoomFile } from './workroom'
import type { AppEvent } from './domain'

export interface AiboBridge {
  invoke<T = any>(op: string, args?: unknown): Promise<T>
  drop(characterId: string, files: File[]): Promise<RoomFile[]>
  on(listener: (event: AppEvent) => void): () => void
  platform: string
  mode: 'desk' | 'companion'
}
declare global {
  interface Window {
    aibo: AiboBridge
  }
}
