import type { AreaFile } from '../files/file-library'
import type { Reading } from '../files/document-text'
import type { Message, Thread, Watch } from './model'

type Ref = NonNullable<Message['file']>
type Permission = NonNullable<Watch['files']>
export type Readings = ReadonlyMap<AreaFile, Reading>
export type Library = { files: readonly AreaFile[]; readings: Readings }

export function originalRefs(thread: Thread, replies: number): Permission['original'] {
  const atApproval = [thread, ...thread.replies.slice(0, replies)]
  return atApproval.flatMap(({ file }) =>
    file ? [[file.areaId, file.id, file.title] satisfies [string, string, string]] : []
  )
}

export type Attachment = { ref: Ref; reply?: number; file?: AreaFile; reading?: Reading }
export type FilePlan = {
  attachments: Attachment[]
  issue?: 'scope' | 'limit' | 'original'
  send: boolean
}

export function planAttachments(
  areaId: string,
  channelId: string | undefined,
  watch: Watch,
  thread: Thread,
  replyCount: number,
  added: Message[],
  library?: Library
): FilePlan | undefined {
  const access = watch.files
  if (!access) {
    return
  }
  const send = watch.auto?.sendFiles === access.token
  if (areaId !== access.area || channelId !== access.channel || access.thread !== thread.id) {
    return { issue: 'scope', attachments: [], send }
  }
  const original = originalRefs(thread, replyCount)
  if (
    thread.replies.length < replyCount ||
    JSON.stringify(original) !== JSON.stringify(access.original)
  ) {
    return { issue: 'original', attachments: [], send }
  }
  const items: Attachment[] = original.map(([areaId, id, title]) => ({
    ref: { areaId, id, title }
  }))
  added.forEach(({ file }, reply) => {
    if (file) {
      items.push({ ref: file, reply })
    }
  })
  if (!items.length) {
    return
  }
  if (items.length > 12) {
    return { issue: 'limit', attachments: [], send }
  }
  for (const item of items) {
    const { ref } = item
    if (ref.areaId !== areaId) {
      return { issue: 'scope', attachments: [], send }
    }
    const matches = library?.files.filter((f) => f.id === ref.id)
    if (matches?.length !== 1 || matches[0].title !== ref.title) {
      item.reading = { state: 'missing' }
    } else {
      item.file = matches[0]
      item.reading = library?.readings.get(matches[0])
    }
  }
  return { attachments: items, send }
}

export function includeText(files: FilePlan, baseline: string, replies: string[]) {
  if (files.issue || files.attachments.some((item) => item.reading?.state !== 'read')) {
    return
  }
  const later = replies.slice()
  let prior = baseline
  for (const { reading, reply } of files.attachments) {
    if (reading?.state !== 'read') {
      return
    }
    const text = `\n${reading.text}`
    if (reply === undefined) {
      prior += text
    } else {
      later[reply] += text
    }
  }
  return { baseline: prior, replies: later }
}
