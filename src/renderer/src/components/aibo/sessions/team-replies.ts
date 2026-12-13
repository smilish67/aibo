import { hmac } from '@noble/hashes/hmac'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils'
import type { Message, SharedChannels, Thread } from '../records/model'
import type { Dispatch } from './delegation'

// The shared thread contains the receipt, never the group's private nonce or session identifiers.
function reviewReceipt(
  row: Dispatch,
  message: Message,
  replies: readonly Message[],
  index = replies.length
): string | undefined {
  if (!row.groupId || row.origin?.kind !== 'channels') {
    return
  }
  const content = JSON.stringify([
    'aibo-reviewed-reply-v1',
    row.origin.channelId,
    row.origin.id,
    row.origin.sourceRevision,
    row.token,
    ...(row.clientMessageId ? [row.clientMessageId] : []),
    row.sender,
    row.agent,
    row.sessionId,
    row.tabId,
    row.host,
    row.worktreeId,
    row.createdAt,
    row.at,
    message.id,
    message.author,
    message.text,
    message.at,
    index,
    replies[index - 1]?.reviewReceipt
  ])
  return bytesToHex(hmac(sha256, utf8ToBytes(row.groupId), utf8ToBytes(content)))
}

export function withReviewedReply(thread: Thread, row: Dispatch, comment: Message): Thread {
  const receipt = reviewReceipt(row, comment, thread.replies)
  const reply = receipt ? { ...comment, reviewReceipt: receipt } : comment
  return { ...thread, replies: [...thread.replies, reply] }
}

function sameTarget(a: Dispatch, b: Dispatch): boolean {
  return (
    a.origin?.kind === 'channels' &&
    b.origin?.kind === 'channels' &&
    !!a.origin.channelId &&
    a.origin.channelId === b.origin.channelId &&
    a.origin.id === b.origin.id &&
    a.origin.title === b.origin.title &&
    a.origin.suggested === b.origin.suggested &&
    !!a.origin.sourceRevision &&
    a.origin.sourceRevision === b.origin.sourceRevision
  )
}

function sameDispatch(a: Dispatch, b: Dispatch): boolean {
  return (
    a.clientMessageId === b.clientMessageId &&
    a.sender === b.sender &&
    a.agent === b.agent &&
    a.at === b.at &&
    a.sessionId === b.sessionId &&
    a.tabId === b.tabId &&
    a.host === b.host &&
    a.worktreeId === b.worktreeId &&
    a.createdAt === b.createdAt
  )
}

// Only a contiguous suffix of individually confirmed replies can follow the exact original.
export function threadAtDispatch(
  shared: SharedChannels,
  thread: Thread,
  row: Dispatch,
  peers: readonly Dispatch[]
): Thread | undefined {
  if (!row.groupId) {
    return thread
  }
  const members = new Map<string, Dispatch>()
  for (const peer of peers) {
    if (peer.groupId !== row.groupId) {
      continue
    }
    if (!sameTarget(row, peer) || members.has(peer.token)) {
      return
    }
    members.set(peer.token, peer)
  }
  const own = members.get(row.token)
  if (
    !own ||
    !sameDispatch(own, row) ||
    peers.some((peer) => peer.groupId !== row.groupId && members.has(peer.token))
  ) {
    return
  }
  const used = new Set<string>()
  for (const channel of shared.channels) {
    if (members.has(channel.id)) {
      return
    }
    for (const subject of channel.threads) {
      if (members.has(subject.id)) {
        return
      }
      for (const reply of subject.replies) {
        if (!members.has(reply.id)) {
          continue
        }
        if (subject !== thread || used.has(reply.id)) {
          return
        }
        used.add(reply.id)
      }
    }
  }

  const start = thread.replies.findIndex((reply) => members.has(reply.id))
  if (start === -1) {
    return thread
  }
  for (let i = start; i < thread.replies.length; i++) {
    const reply = thread.replies[i]
    const member = members.get(reply.id)
    if (
      !member ||
      reply.file ||
      reply.author !== member.sender ||
      !reply.reviewReceipt ||
      reply.reviewReceipt !== reviewReceipt(member, reply, thread.replies, i)
    ) {
      return
    }
  }
  return { ...thread, replies: thread.replies.slice(0, start) }
}
