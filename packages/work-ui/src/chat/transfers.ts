/*
 * Buzz App, Block, Inc. and Buzz contributors. Apache-2.0.
 * Changed for Aibo on 2026-12-18. Adapted session-owned upload snapshots,
 * subscriptions and file handoff to per-grant Core transfers without a relay.
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/attachment-draft.ts
 * See docs/ux/buzz-implementation.md for scope and NOTICE.
 */
import { useSyncExternalStore } from 'react'
import type { Props } from '../shared.tsx'
import type { FileInfo, Room, Row } from '../feed.ts'
import { accessKey, pruneDrafts, scope } from './preferences.ts'

export type Upload = {
  file: File
  controller: AbortController
  error?: string
  ready?: FileInfo
}
export type Tray = { items: Upload[]; previews: Map<string, File> }

// A view may disappear between a POST and its echo. The transfer owns the
// request and only the still authorized views of that exact conversation
// subscribe to its result. Never persist message bodies or File objects here.
export class Transfers {
  readonly rows = new Map<string, Row>()
  readonly trays = new Map<string, Tray>()
  readonly delivered = new Set<(row: Row) => void>()
  revoked = false
  constructor(
    readonly project: string | null,
    readonly change: () => void
  ) {}
  tray(parent = '') {
    let tray = this.trays.get(parent)
    if (!tray) {
      tray = { items: [], previews: new Map() }
      this.trays.set(parent, tray)
    }
    return tray
  }
  pending(parent?: string) {
    return (
      this.trays.get(parent ?? '')?.items.length ||
      [...this.rows.values()].some((m) => (m.parentMessageId ?? undefined) === parent)
    )
  }
  drop(id: string) {
    if (this.rows.delete(id)) this.change()
  }
  acknowledge(m: Row) {
    if (!m.clientMsgId || this.revoked) return
    const row = this.rows.get(m.clientMsgId)
    if (!row || row.channelId !== m.channelId || row.authorId !== m.authorId) return
    this.rows.delete(m.clientMsgId)
    for (const accept of this.delivered) accept(m)
    this.change()
  }
  revoke() {
    this.revoked = true
    for (const tray of this.trays.values()) {
      for (const item of tray.items) item.controller.abort()
      tray.items = []
      tray.previews.clear()
    }
    this.trays.clear()
    this.rows.clear()
    this.delivered.clear()
  }
}

// Only keep transfers in this window. React unmounts the entire channel view
// for global navigation and can replace the transport on workspace switches.
class Session {
  private listeners = new Set<() => void>()
  private revision = 0
  private grants?: string
  private transfers = new Map<string, Transfers>()
  selected?: string
  snapshot = () => this.revision
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  update = () => {
    this.revision++
    for (const listener of this.listeners) listener()
  }
  forRoom(room: Room) {
    const key = accessKey(room)
    let data = this.transfers.get(key)
    if (!data) {
      data = new Transfers(room.projectId, this.update)
      this.transfers.set(key, data)
    }
    return data
  }
  reconcile(p: Props, rooms: Room[], project?: string) {
    const valid = new Set(rooms.map(accessKey))
    const current = JSON.stringify([project, ...valid])
    if (this.grants === current) return
    this.grants = current
    for (const [key, data] of this.transfers) {
      if (valid.has(key) || (project && project !== data.project)) continue
      data.revoke()
      this.transfers.delete(key)
    }
    pruneDrafts(p, rooms, project)
  }
}
const sessions = new Map<string, Session>()
export function useTransfers(p: Props) {
  const key = scope(p)
  let session = sessions.get(key)
  if (!session) {
    session = new Session()
    sessions.set(key, session)
  }
  useSyncExternalStore(session.subscribe, session.snapshot)
  return session
}
