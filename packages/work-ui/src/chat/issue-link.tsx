import { useLayoutEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Link2Off, Trash2 } from 'lucide-react'
import { tr } from '@aibo/words'
import type { Props } from '../shared.tsx'
import { viewerHeaders, type Chat, type Room, type Row } from '../feed.ts'

export type IssueLink =
  | { status: 'active'; issueKey: string; projectId: string; stateName: string; stateColor: string }
  | { status: 'trashed'; issueKey: string; projectName: string }
  | { status: 'unavailable' }
  | { status: 'offline' }

type Snapshot = { messageId: string; linkedIssueId: string; linkedIssue: IssueLink }
type Observer = { issueId: string | null; update: (link: IssueLink) => void }

// One live subscription per room. Initial values come from message history.
// A thread root and its copy in the channel share a refresh, even on reconnect.
export class IssueLinks {
  private observers = new Map<string, Set<Observer>>()
  private latest = new Map<string, symbol>()
  constructor(
    private p: Props,
    private room: Room,
    private path: string
  ) {}
  observe(messageId: string, observer: Observer) {
    const group = this.observers.get(messageId) ?? new Set<Observer>()
    this.observers.set(messageId, group)
    group.add(observer)
    return () => {
      group.delete(observer)
      if (!group.size) {
        this.observers.delete(messageId)
        this.latest.delete(messageId)
      }
    }
  }
  connect() {
    const dirty = new Set<string>()
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = this.p.client.subscribe((event) => {
      if (event.type !== 'issue:changed' && event.type !== 'ws:ready') return
      for (const [id, group] of this.observers) {
        if (event.type === 'ws:ready' || [...group].some((x) => x.issueId === event.issueId)) {
          dirty.add(id)
          this.latest.delete(id)
        }
      }
      if (timer || !dirty.size) return
      timer = setTimeout(() => {
        const ids = [...dirty].filter((id) => this.observers.has(id))
        dirty.clear()
        timer = undefined
        for (let start = 0; start < ids.length; start += 60)
          void this.refresh(ids.slice(start, start + 60))
      }, 30)
    })
    return () => {
      clearTimeout(timer)
      this.latest.clear()
      unsubscribe()
    }
  }
  async refresh(ids: string[]) {
    const ticket = Symbol()
    for (const id of ids) this.latest.set(id, ticket)
    let rows: Snapshot[] = []
    let missing: IssueLink = { status: 'unavailable' }
    try {
      rows = await this.p.client.request<Snapshot[]>(this.path + '/issue-links?ids=' + ids.join(','), {
        headers: viewerHeaders(this.p, this.room),
        signal: AbortSignal.timeout(10000)
      })
    } catch (e) {
      if (![401, 403, 404].includes((e as { status?: number }).status ?? 0))
        missing = { status: 'offline' }
    }
    const byMessage = new Map(rows.map((row) => [row.messageId, row]))
    for (const id of ids) {
      if (this.latest.get(id) !== ticket) continue
      const snapshot = byMessage.get(id)
      for (const observer of this.observers.get(id) ?? []) {
        observer.update(snapshot?.linkedIssueId === observer.issueId ? snapshot.linkedIssue : missing)
      }
    }
    if (ids.length === 1 && this.latest.get(ids[0]) === ticket) return byMessage.get(ids[0])
  }
}

export function useIssueLinks(p: Props, room: Room, path: string) {
  // The conversation remounts whenever the authenticated grant changes.
  const links = useMemo(() => new IssueLinks(p, room, path), [p.client, path])
  useLayoutEffect(() => links.connect(), [links])
  return links
}

export function IssueChip({ chat, message }: { chat: Chat; message: Row }) {
  const { issueLinks, p } = chat
  const { id, linkedIssueId, linkedIssue } = message
  const [value, update] = useState(linkedIssue)
  const [busy, wait] = useState(false)
  useLayoutEffect(() => {
    update(linkedIssue)
    return issueLinks.observe(id, { issueId: linkedIssueId, update })
  }, [issueLinks, id, linkedIssueId, linkedIssue])

  if (value?.status === 'trashed') {
    return (
      <span className="bz-issue bz-issue-removed" data-issue-status="trashed">
        <Trash2 aria-hidden />
        <span>
          {tr('{issueKey} was deleted · it is in the trash of {projectName}{note}', {
            issueKey: value.issueKey,
            projectName: value.projectName,
            note: chat.room.viewerGuest
              ? tr('. Ask a member to restore it.')
              : tr(', where you can restore it.')
          })}
        </span>
      </span>
    )
  }
  if (value?.status === 'offline')
    return (
      <span className="bz-issue" data-issue-status="offline">
        {tr("Couldn't check it")}
        <button type="button" onClick={() => void issueLinks.refresh([id])}>
          {tr('Check again')}
        </button>
      </span>
    )
  if (value?.status !== 'active' || !linkedIssueId)
    return (
      <span className="bz-issue" data-issue-status="unavailable">
        <Link2Off aria-hidden />
        {tr("You can't see the linked issue.")}
      </span>
    )

  const text = value.issueKey + ' · ' + value.stateName
  const label = (
    <>
      <i aria-hidden style={{ backgroundColor: value.stateColor }} />
      <strong>{value.issueKey}</strong>
      <span>{value.stateName}</span>
    </>
  )
  if (!p.onOpen)
    return (
      <span className="bz-issue" data-issue-status="active" title={text}>
        {label}
      </span>
    )
  return (
    <button
      type="button"
      className="bz-issue"
      data-issue-status="active"
      title={text}
      aria-label={tr('Open issue {text}', { text })}
      aria-busy={busy}
      onClick={async (e) => {
        if (busy) return
        const button = e.currentTarget
        const currentLocation = chat.trackLocation()
        wait(true)
        // The socket can be disconnected or a deletion can race a click.
        const current = await issueLinks.refresh([id])
        wait(false)
        if (
          !button.isConnected ||
          !currentLocation() ||
          current?.linkedIssueId !== linkedIssueId ||
          current.linkedIssue.status !== 'active' ||
          current.linkedIssue.projectId !== value.projectId
        )
          return
        p.onOpen?.('issue', linkedIssueId, current.linkedIssue.projectId)
      }}
    >
      {label}
      <ArrowUpRight aria-hidden />
    </button>
  )
}
