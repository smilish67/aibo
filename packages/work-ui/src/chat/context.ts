import { createContext, useContext } from 'react'
import type { Channel } from '@aibo/protocol'
import type { Settings } from './preferences.ts'
import type { useTransfers } from './transfers.ts'
import type { Room } from '../feed.ts'
import type { Props, Work } from '../shared.tsx'

export type Workspace = Settings & {
  companionName: string
  nameOf: (id: string) => string
  p: Props
  w: Work
  guest: boolean
  rooms: Room[]
  active?: Room
  select: (room: Channel, messageId?: string, firstUnread?: boolean) => void
  create: (kind?: string, group?: string) => void
  options: (room: Room) => void
  explore: (view: 'activity' | 'search', roomId?: string, query?: string) => void
  settings: () => void
  notify: (label: string, undo?: () => Promise<unknown>) => void
  session: ReturnType<typeof useTransfers>
}
export const Context = createContext<Workspace | null>(null)
export const useBuzz = () => useContext(Context)!
