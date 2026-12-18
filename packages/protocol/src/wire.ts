import { z } from 'zod'
import { AuthorType, Id, Label, Priority, ChannelKind, StateGroup } from './domain.ts'
import type { ServerEvent, ClientEvent } from './events.ts'

export const IssueState = z.object({
  id: Id,
  projectId: Id,
  name: Label,
  stateGroup: StateGroup,
  color: z.string(),
  position: z.number()
})
export type IssueState = z.infer<typeof IssueState>
export const Issue = z.object({
  id: Id,
  projectId: Id,
  sequenceId: z.int().positive(),
  issueKey: z.string().regex(/^[A-Z][A-Z0-9]*-\d+$/),
  title: z.string().trim().min(1).max(255),
  descriptionMd: z.string(),
  stateId: Id,
  priority: Priority,
  assigneeId: Id.nullable(),
  reporterId: Id,
  cycleId: Id.nullable(),
  moduleId: Id.nullable(),
  dueDate: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  labelIds: z.array(Id).optional()
})
export type Issue = z.infer<typeof Issue>
export const Channel = z.object({
  id: Id,
  workspaceId: Id,
  projectId: Id.nullable(),
  name: Label,
  kind: ChannelKind,
  topic: z.string(),
  createdBy: Id,
  createdAt: z.string()
})
export type Channel = z.infer<typeof Channel>
export const Message = z.object({
  id: Id,
  channelId: Id,
  parentMessageId: Id.nullable(),
  authorId: Id,
  authorType: AuthorType,
  contentMd: z.string(),
  clientMsgId: Id.nullable(),
  isPinned: z.boolean(),
  linkedIssueId: Id.nullable(),
  createdAt: z.string(),
  editedAt: z.string().nullable(),
  deletedAt: z.string().nullable()
})
export type Message = z.infer<typeof Message>

/** A single workspace transport, shared by both shells and work views. */
export interface AiboClient {
  request<T>(path: string, init?: RequestInit): Promise<T>
  send(event: ClientEvent): void
  subscribe(fn: (event: ServerEvent) => void): () => void
}
export interface WorkViewProps {
  client: AiboClient
  workspaceId: string
  userId: string
  projectId?: string
  currentProjectId?: string
  focusId?: string
  onOpen?: (kind: 'issue' | 'thread' | 'board', id: string, projectId?: string) => void
  onDelegate?: (prompt: string, projectId?: string) => void
  onBoard?: (projectId: string, payload: Record<string, unknown>) => void
  compact?: boolean
}
