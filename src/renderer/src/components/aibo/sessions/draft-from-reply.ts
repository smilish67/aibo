import { stamp, channelSource } from '../records/citation'
import {
  newId,
  type Note,
  type AreaRecords,
  type SharedChannels,
  type Source
} from '../records/model'
import { destinationState, type Dispatch } from './delegation'

function reference(
  records: AreaRecords,
  channels: SharedChannels,
  row: Dispatch,
  peers?: readonly Dispatch[]
): Source | undefined {
  const { origin } = row
  const target = destinationState({ records }, channels, row, peers)
  if (!origin || !target || target.posted) {
    return
  }
  if (origin.kind === 'channels') {
    const snapshot = target.snapshot
    return snapshot && channelSource(snapshot.channel, snapshot.thread, row.at)
  }
  const ticket = records.tickets.find((t) => t.id === origin.id)
  if (ticket) {
    return {
      id: ticket.id,
      kind: 'tickets',
      title: ticket.title,
      quote: [ticket.title, ticket.details].filter(Boolean).join('\n'),
      at: row.at
    }
  }
  return undefined
}

export function noteFromReply(
  records: AreaRecords,
  channels: SharedChannels,
  row: Dispatch,
  reply: string,
  peers?: readonly Dispatch[]
): Note {
  const source = reference(records, channels, row, peers)
  if (!source || !reply.trim()) {
    throw new Error('Missing reply source')
  }
  return {
    id: newId(),
    versions: [],
    draft: {
      title: source.title,
      body: reply.trim(),
      citation: `${row.sender} · ${row.agent} · ${stamp(row.at)} 요청에 대한 답변`,
      source
    }
  }
}
