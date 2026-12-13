import { z } from 'zod'
import {
  isBrainKey,
  isBrainRegistrationId,
  type BrainRegistrationId
} from '../../../../shared/aibo/brain-registry'
import type { HomeLayout } from './home/home-layout'
import type { AreaRecords } from './records/model'
import { isArtifact, type Artifact } from './studio/artifact'
import type { AreaFile } from './files'
import { isSessionSnapshot, type SessionSnapshot } from './session-archive/metadata'
import { hintSettings } from './knowledge/hint-model'
import { preferenceSettings } from './knowledge/preferences'
import { folderRulesSchema } from './characters/folder-rules'
import {
  colleagueSchema,
  savedBrain,
  savedColleague,
  savedRoster,
  splitRoster
} from './colleagues/model'
import { dispatchSchema, requestOrigin } from './sessions/delegation'

export const areaEnvelope = z
  .object({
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
    defaultBrain: savedBrain.optional().catch(undefined),
    companionId: z.string().min(1).max(128).optional(),
    guideMotion: z.boolean().optional().catch(false),
    people: z.array(savedColleague).default([]),
    externalBrains: z
      .array(
        z
          .strictObject({
            personId: z.string().refine(isBrainKey),
            registrationId: z.custom<BrainRegistrationId>(isBrainRegistrationId)
          })
          .nullable()
          .catch(null)
      )
      .transform((rows) => rows.filter((row) => row !== null))
      .optional()
      .catch(undefined),
    folderRules: folderRulesSchema,
    recordHints: hintSettings,
    preferences: preferenceSettings,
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
  .transform(({ people, defaultBrain, ...raw }) => {
    const known = colleagueSchema.shape.agent.safeParse(defaultBrain)
    return {
      ...raw,
      ...splitRoster(people),
      defaultBrain: known.success ? known.data : undefined,
      missingDefault: known.success ? undefined : defaultBrain
    }
  })
export type Area = Omit<
  z.infer<typeof areaEnvelope>,
  'layout' | 'records' | 'missingBrains' | 'missingDefault' | 'defaultBrain'
> & {
  missingBrains?: ReturnType<typeof splitRoster>['missingBrains']
  missingDefault?: string
  defaultBrain?: z.infer<typeof colleagueSchema.shape.agent>
  layout: HomeLayout
  records: AreaRecords
}

// Keep the existing storage format so a version that recognizes this provider can reopen it.
export function areaDocument({ missingBrains, missingDefault, ...area }: Area) {
  return {
    ...area,
    defaultBrain: area.defaultBrain ?? missingDefault,
    people: savedRoster({ people: area.people, missingBrains })
  }
}
