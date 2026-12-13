import { z } from 'zod'
import type { HomeLayout } from './home/home-layout'
import type { AreaRecords } from './records/model'
import { isArtifact, type Artifact } from './studio/artifact'
import type { AreaFile } from './files'
import { isSessionSnapshot, type SessionSnapshot } from './session-archive/metadata'
import { hintSettings } from './knowledge/hint-model'
import { folderRulesSchema } from './characters/folder-rules'
import { colleagueSchema } from './colleagues/model'
import { dispatchSchema, requestOrigin } from './sessions/delegation'

export const areaEnvelope = z.object({
  id: z.uuid(),
  title: z.string().min(1).max(120),
  projectId: z.string(),
  project: z.string(),
  binding: z.string(),
  instance: z.string().optional(),
  archived: z.boolean(),
  linkedIds: z.array(z.string()),
  history: z.array(z.custom<SessionSnapshot>(isSessionSnapshot)).default([]),
  draft: z.string().optional(),
  draftOrigin: requestOrigin.optional(),
  draftKey: z.uuid().optional(),
  defaultBrain: colleagueSchema.shape.agent.optional().catch(undefined),
  companionId: z.string().min(1).max(128).optional(),
  guideMotion: z.boolean().optional().catch(false),
  people: z.array(colleagueSchema).default([]),
  folderRules: folderRulesSchema,
  recordHints: hintSettings,
  dispatches: z.array(dispatchSchema).default([]),
  generated: z.string().optional(),
  visitedAt: z.number().optional(),
  files: z.array(
    z.custom<AreaFile>(
      (file) =>
        !!file &&
        typeof file === 'object' &&
        'id' in file &&
        typeof file.id === 'string' &&
        'title' in file &&
        typeof file.title === 'string'
    )
  ),
  layout: z.unknown(),
  apps: z.array(z.custom<Artifact>(isArtifact)),
  records: z.unknown()
})
export type Area = Omit<z.infer<typeof areaEnvelope>, 'layout' | 'records'> & {
  layout: HomeLayout
  records: AreaRecords
}
