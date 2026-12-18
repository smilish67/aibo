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
import { Edits } from './edit.tsx'
import { Recovery, recoveryIndex, grantKey, type ForwardAttempt } from './recovery.ts'
export type ForwardNote = {
  destination: string
  comment: string
  attempt?: ForwardAttempt
  status?: 'sending' | 'failed' | 'unknown'
}
export const forwardKey = (source: string, destination: string) => JSON.stringify([source, destination])

export type Upload = {
  file: File
  controller: AbortController
  error?: string
  ready?: FileInfo
}
export type Tray = { items: Upload[]; previews: Map<string, File> }

// A view may disappear between a POST and its echo. The transfer owns the
// request and only the still authorized views of that exact conversation
// subscribe to its result. File objects stay in this window.
export class Transfers {
  readonly rows = new Map<string, Row>()
  readonly trays = new Map<string, Tray>()
  readonly delivered = new Set<(row: Row) => void>()
  readonly forwards = new Map<string, ForwardNote>()
  readonly recovery: Recovery
  readonly edits: Edits
  private restored = false
  restoring = false
  revoked = false
  constructor(
    readonly room: Room,
    readonly change: () => void
  ) {
    this.recovery = new Recovery(room)
    this.edits = new Edits(this.recovery)
  }
  private accepts = (_destination: string) => true
  reconcile(index: Map<string, string[]>, valid: Set<string>, project?: string) {
    this.accepts = (destination) =>
      valid.has(destination) || (!!project && project !== JSON.parse(destination)[2])
    for (const [key, draft] of this.forwards) {
      if (this.accepts(draft.destination)) continue
      if (draft.attempt) this.recovery.forget(draft.attempt.id)
      this.forwards.delete(key)
    }
    if (this.restored) return
    this.restored = true
    if (!this.recovery.hasRecords(index)) return
    this.restoring = true
    void this.recovery
      .restore(index, (entry) => {
        if (this.revoked) return
        if ('edit' in entry) return this.edits.restore(entry.edit)
        if ('row' in entry) {
          if (!this.rows.has(entry.row.id)) this.rows.set(entry.row.id, entry.row)
        } else {
          const { forward } = entry
          const key = forwardKey(forward.source, forward.destination)
          if (!this.accepts(forward.destination)) return this.recovery.forget(forward.id)
          if (!this.forwards.has(key))
            this.forwards.set(key, {
              destination: forward.destination,
              comment: forward.comment,
              attempt: forward,
              status: 'unknown'
            })
        }
      })
      .finally(() => {
        this.restoring = false
        if (!this.revoked) this.change()
      })
  }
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
    this.edits.discard(id)
    if (this.rows.delete(id)) {
      this.recovery.forget(id)
      this.change()
    }
  }
  acknowledge(m: Row) {
    if (!m.clientMsgId || this.revoked) return
    if (m.channelId !== this.room.id || m.authorId !== this.room.viewerId) return
    // An echo can beat asynchronous decryption on a fast reload.
    this.recovery.forget(m.clientMsgId, true)
    const row = this.rows.get(m.clientMsgId)
    if (!row) return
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
    this.recovery.revoke()
    this.edits.revoke()
    this.forwards.clear()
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
  private previous?: string
  private location(r: Room) {
    return 'aibo.buzz.selected.v1.' + JSON.stringify([r.viewerId, r.workspaceId])
  }
  remember(room: Room) {
    if (!room.viewerSession) return
    this.previous = grantKey(room)
    try {
      sessionStorage.setItem(this.location(room), this.previous)
    } catch {
      // In-memory selection still works across global navigation.
    }
  }
  lastRoom(rooms: Room[]) {
    if (!rooms.length) return
    let previous = this.previous
    try {
      previous ??= sessionStorage.getItem(this.location(rooms[0])) ?? undefined
    } catch {
      // Storage disabled.
    }
    return rooms.find((room) => grantKey(room) === previous)?.id
  }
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
    const key = grantKey(room)
    let data = this.transfers.get(key)
    if (!data) {
      data = new Transfers(room, this.update)
      this.transfers.set(key, data)
    }
    return data
  }
  reconcile(p: Props, rooms: Room[], project?: string) {
    const valid = new Set(rooms.map(grantKey))
    const current = JSON.stringify([project, ...valid])
    if (this.grants === current) return
    this.grants = current
    const login = rooms[0]?.viewerSession
    if (login) {
      // A different login can replace this window without unmount callbacks
      // in the channel tree. Release outstanding files in other workspaces too.
      for (const session of sessions.values()) {
        for (const [key, data] of session.transfers) {
          if (data.room.viewerSession === login) continue
          data.revoke()
          session.transfers.delete(key)
          session.grants = undefined
        }
      }
    }
    const index = recoveryIndex(p.userId, p.workspaceId, rooms, project)
    const access = new Set(rooms.map(accessKey))
    for (const room of rooms) this.forRoom(room)
    for (const [key, data] of this.transfers) {
      if (valid.has(key) || (project && project !== data.room.projectId)) {
        data.reconcile(index, access, project)
        continue
      }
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
