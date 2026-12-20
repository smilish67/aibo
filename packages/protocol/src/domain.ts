import { z } from 'zod'

export const protocolVersion = 1
export const spotlightDuration = 2500
export const challengeTtlMs = 120_000
export const backoffMs = [1000, 2000, 5000, 10000] as const
export const indexLimit = { lines: 200, bytes: 25_000 } as const
export const Id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/)
export const Label = z.string().trim().min(1).max(200)
export const Color = z.string().regex(/^#[0-9a-f]{6}$/i)
export const Slug = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)
export const Role = z.enum(['owner', 'member', 'guest'])
export type Role = z.infer<typeof Role>
export const User = z.object({
  id: Id,
  email: z.email(),
  name: Label,
  avatarUrl: z.string().nullable().optional()
})
export type User = z.infer<typeof User>
export const Workspace = z.object({ id: Id, name: Label, slug: Slug, role: Role })
export type Workspace = z.infer<typeof Workspace>
export const Project = z.object({
  id: Id,
  workspaceId: Id,
  name: Label,
  keyPrefix: z.string().regex(/^[A-Z][A-Z0-9]{0,9}$/),
  description: z.string().max(10_000).default(''),
  archivedAt: z.string().nullable().optional()
})
export type Project = z.infer<typeof Project>
export const Tier = z.union([z.literal(0), z.literal(1), z.literal(2)])
export type Tier = z.infer<typeof Tier>
export const AnchorStatus = z.enum([
  'active',
  'waiting_approval',
  'waiting_2fa',
  'completed',
  'archived'
])
export type AnchorStatus = z.infer<typeof AnchorStatus>
export const SessionAnchor = z.object({
  id: Id,
  projectId: Id,
  title: Label,
  goalPrompt: z.string().trim().min(1).max(32_768),
  colorAccent: Color,
  ownedTabIds: z.array(Id).max(128),
  status: AnchorStatus,
  createdAt: z.string(),
  closedAt: z.string().nullable().optional()
})
export type SessionAnchor = z.infer<typeof SessionAnchor>
export const TabKind = z.enum(['board', 'web', 'file', 'terminal', 'vm'])
export type TabKind = z.infer<typeof TabKind>
// The shell resolves a detected agent against its own catalog. This value
// cannot supply an executable, command arguments or an environment.
export const AgentChoice = z.strictObject({
  agent: z.enum(['shell', 'agy', 'codex', 'gemini', 'opencode', 'copilot', 'claude']),
  model: z
    .string()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/)
    .optional()
})
export type AgentChoice = z.infer<typeof AgentChoice>
export const ProjectArea = z.strictObject({
  id: Id,
  name: Label,
  kind: z.enum(['managed', 'folder', 'worktree']),
  host: Label,
  folder: z.string().nullable(),
  branch: z.string().nullable()
})
export type ProjectArea = z.infer<typeof ProjectArea>
export const Tab = z
  .strictObject({
    id: Id,
    kind: TabKind,
    title: Label,
    anchorId: Id.optional(),
    url: z.string().max(4096).optional(),
    resourceId: Id.optional(),
    launch: AgentChoice.optional(),
    viewChanges: z.boolean().optional()
  })
  .superRefine((tab, ctx) => {
    if (tab.kind !== 'terminal' && tab.launch)
      ctx.addIssue({ code: 'custom', message: 'Only terminals have an agent choice' })
    if (tab.kind === 'board' && tab.anchorId)
      ctx.addIssue({ code: 'custom', message: 'Board cannot be owned' })
    if (tab.kind !== 'file' && tab.viewChanges !== undefined)
      ctx.addIssue({ code: 'custom', message: 'Only file views support changes' })
    if (tab.url && !/^https?:\/\//i.test(tab.url))
      ctx.addIssue({ code: 'custom', message: 'Expected web URL' })
  })
export type Tab = z.infer<typeof Tab>
export const TabSpace = z
  .strictObject({
    projectId: Id,
    tabs: z.array(Tab).min(1).max(128),
    activeTabId: Id
  })
  .refine(
    ({ tabs, activeTabId }) =>
      tabs[0]?.kind === 'board' &&
      tabs.slice(1).every((t) => t.kind !== 'board') &&
      new Set(tabs.map((t) => t.id)).size === tabs.length &&
      tabs.some((t) => t.id === activeTabId),
    'A tab space has one pinned board and one active tab'
  )
export type TabSpace = z.infer<typeof TabSpace>
export const StateGroup = z.enum(['backlog', 'unstarted', 'started', 'completed', 'cancelled'])
export const Priority = z.enum(['urgent', 'high', 'medium', 'low', 'none'])
export const AuthorType = z.enum(['user', 'aibo'])
export const ChannelKind = z.enum(['public', 'private', 'dm', 'group_dm'])
export const CardType = z.enum(['material', 'live_ref', 'anchor', 'artifact'])
export type CardType = z.infer<typeof CardType>
export const Payload = z.record(z.string(), z.unknown())
export const BoardCard = z.object({
  id: Id,
  projectId: Id,
  cardType: CardType,
  payload: Payload,
  x: z.number(),
  y: z.number(),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  revision: z.int().nonnegative().optional(),
  personal: z.literal(true).optional()
})
export type BoardCard = z.infer<typeof BoardCard>
export const Emotion = z.enum(['neutral', 'thinking', 'alert', 'happy', 'apologetic'])
export type Emotion = z.infer<typeof Emotion>
const Motion = z.strictObject({ expression: Label, motion: Label })
const MountPath = z
  .string()
  .regex(/^\/data\/characters\/[a-z0-9_-]+\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.json$/)
export const CharacterManifest = z
  .strictObject({
    handle: Slug,
    displayName: Label,
    live2d: z.strictObject({ modelJsonPath: MountPath, idleMotion: Label, lipSyncParam: Label }),
    voice: z.strictObject({
      provider: Label,
      voiceId: Label,
      speed: z.number().min(0.25).max(4),
      pitch: z.number().min(-24).max(24)
    }),
    personaPrompt: z.string().max(32_768),
    // The example in §5.1 omits apologetic. Resolve an unset expression to neutral on playback.
    emotionMap: z.strictObject({
      neutral: Motion,
      thinking: Motion,
      alert: Motion,
      happy: Motion,
      apologetic: Motion.optional()
    })
  })
  .refine(
    (m) => m.live2d.modelJsonPath.startsWith('/data/characters/' + m.handle + '/'),
    'Wrong character mount'
  )
export type CharacterManifest = z.infer<typeof CharacterManifest>
const ToolName = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)
const Widget = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('progress'), key: Id, label: Label }),
  z.strictObject({
    type: z.literal('slider'),
    key: Id,
    min: z.number(),
    max: z.number(),
    step: z.number().positive(),
    label: Label.optional()
  }),
  z.strictObject({ type: z.literal('action'), tool: ToolName, label: Label })
])
export const AppManifest = z
  .strictObject({
    id: Slug,
    name: Label,
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    schedule: z
      .string()
      .trim()
      .max(128)
      .regex(/^(?:[0-9*,\/-]+\s+){4}[0-9*,\/-]+$/),
    entrypoint: z.string().regex(/^\.\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:ts|mjs|js)$/),
    mcpTools: z
      .array(z.strictObject({ name: ToolName, description: Label }))
      .min(1)
      .max(32),
    mobileSheet: z.strictObject({ widgets: z.array(Widget).max(32) })
  })
  .refine(
    (m) =>
      new Set(m.mcpTools.map((t) => t.name)).size === m.mcpTools.length &&
      m.mobileSheet.widgets.every((w) =>
        w.type === 'action'
          ? m.mcpTools.some((t) => t.name === w.tool)
          : w.type !== 'slider' || w.max > w.min
      ),
    'Invalid tool or widget configuration'
  )
export type AppManifest = z.infer<typeof AppManifest>
