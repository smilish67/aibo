import { createContext, useContext } from 'react'
import type { Settings } from './preferences.ts'
import type { Room, Row } from '../feed.ts'
import type { Props, Work } from '../shared.tsx'

export type Workspace = Settings & {
  p: Props
  w: Work
  guest: boolean
  rooms: Room[]
  active?: Room
  select: (room: Room, messageId?: string, firstUnread?: boolean) => void
  create: (kind?: string, group?: string) => void
  options: (room: Room) => void
  explore: (view: 'activity' | 'search', roomId?: string) => void
  settings: () => void
  notify: (label: string, undo?: () => Promise<unknown>) => void
  outbox: Map<string, Row>
}
export const Context = createContext<Workspace | null>(null)
export const useBuzz = () => useContext(Context)!
