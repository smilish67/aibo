import { sameMediaBytes } from '../same-media-bytes'
import { saveNativeChatAttachment } from '@/components/native-chat/media/files/native-chat-attachment-save'
import { encodeBase64Bytes } from '@/lib/base64-bytes'
import { sameStructuredAgentSessionOwnerInputs } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import { STAGED_FILE_SAVE_CHUNK_BYTES } from '../../../../../../shared/file-write/staged-file-save'
import { createNonSecureContextUuid } from '../../../../../../shared/identifiers/non-secure-context-uuid'
import { workspaceKeyOfRow } from '../../../../../../shared/workspace/identity/workspace-scope'
import { currentWorkspaceId } from '../../area-catalog'
import { areaRoute } from '../../area-navigation'
import { checkAreaWrites, updateArea, useAreas, type Area } from '../../area-store'
import { colleagueSchema, savedRoster, type Colleague } from '../../colleagues/model'
import { releaseDetachedCopy } from '../../files/appearance-copies'
import { importAreaFiles, readCopy, removeCopy, type AreaFile } from '../../files/file-library'
import { savePeople } from '../../sessions/delegation'
import type { SessionAgents } from '../../sessions/session-actions'
import { teamWorkspace } from '../../sessions/team-routing'
import { readMedia } from '../assets'
import {
  characterFilename,
  encodeCharacter,
  toCharacterDraft,
  type CharacterPackage
} from './format'

export type ExchangeContext = {
  area: Area
  profileId: string
  worktreeId: string
  isCurrent: () => boolean
  getAgents: () => SessionAgents
}

function current(ctx: ExchangeContext, brain?: TuiAgent): boolean {
  const { area, profileId, worktreeId } = ctx
  const data = useAreas.getState()
  const app = useAppStore.getState()
  if (
    !ctx.isCurrent() ||
    !profileId ||
    !worktreeId ||
    !data.ready ||
    data.conflict ||
    data.error ||
    data.profileId !== profileId ||
    app.activeOrcaProfileId !== profileId ||
    app.activeView !== 'terminal' ||
    app.orcaProfileSwitching ||
    !app.workspaceSessionReady ||
    app.activePendingCreationId ||
    currentWorkspaceId(app) !== worktreeId ||
    (app.activeWorkspaceKey && app.activeWorkspaceKey !== workspaceKeyOfRow(worktreeId)) ||
    (app.activeWorktreeId && app.activeWorktreeId !== worktreeId) ||
    !data.areas.includes(area) ||
    data.areas.filter((a) => a.id === area.id).length !== 1 ||
    area.archived
  ) {
    return false
  }
  const workspace = teamWorkspace(app, area)
  const tab = selectActiveTabForWorktree(app, worktreeId)
  const route = tab?.contentType === 'aibo' && areaRoute(tab.entityId)
  if (
    !workspace ||
    workspace.id !== worktreeId ||
    (app.activeWorkspaceExecutionHostId && app.activeWorkspaceExecutionHostId !== workspace.host) ||
    !tab ||
    tab.worktreeId !== worktreeId ||
    (tab.executionHostId && tab.executionHostId !== workspace.host) ||
    !route ||
    route.kind !== 'characters' ||
    route.areaId !== area.id
  ) {
    return false
  }
  if (brain === undefined) {
    return true
  }
  const agents = ctx.getAgents()
  return !!agents && agents.host === workspace.host && agents.chats.includes(brain)
}

type Guard = () => void

async function guarded<T>(
  ctx: ExchangeContext,
  brain: TuiAgent | undefined,
  run: (check: Guard) => Promise<T>
) {
  let stale = false
  const check = () => {
    if (stale || !current(ctx, brain)) {
      throw new DOMException('Character exchange target changed', 'AbortError')
    }
  }
  check()
  // Observe even a switch away and back while a native dialog is open.
  const invalidate = () => {
    stale ||= !current(ctx, brain)
  }
  const stopAreas = useAreas.subscribe(invalidate)
  const stopApp = useAppStore.subscribe((next, previous) => {
    if (
      next.activeOrcaProfileId !== previous.activeOrcaProfileId ||
      next.activeView !== previous.activeView ||
      next.orcaProfileSwitching !== previous.orcaProfileSwitching ||
      next.workspaceSessionReady !== previous.workspaceSessionReady ||
      next.activePendingCreationId !== previous.activePendingCreationId ||
      next.activeWorkspaceKey !== previous.activeWorkspaceKey ||
      !sameStructuredAgentSessionOwnerInputs(next, previous) ||
      selectActiveTabForWorktree(next, ctx.worktreeId) !==
        selectActiveTabForWorktree(previous, ctx.worktreeId)
    ) {
      invalidate()
    }
  })
  try {
    return await run(check)
  } finally {
    stopApp()
    stopAreas()
  }
}

type Attachment = NonNullable<CharacterPackage['media']>
const reviewed = new WeakMap<
  Blob,
  { person: Colleague; file: AreaFile; extension: Attachment['extension'] }
>()

const imageExtensions = new Map<string, Attachment['extension']>([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp']
])

function checkMember(area: Area, person: Colleague) {
  const matches = area.people.filter((row) => row.id === person.id)
  if (matches.length !== 1 || matches[0] !== person) {
    throw new Error('Character changed')
  }
}

export async function readCharacter(
  ctx: ExchangeContext,
  person: Colleague
): Promise<CharacterPackage> {
  return guarded(ctx, undefined, async (check) => {
    checkMember(ctx.area, person)
    const draft = toCharacterDraft(person)
    const id = person.character?.modelId
    if (!id) {
      return { draft }
    }
    const [file, duplicate] = ctx.area.files.filter((row) => row.id === id)
    if (!file || duplicate) {
      throw new Error('Appearance missing or ambiguous')
    }
    const media = await readMedia(ctx.area.id, file)
    check()
    const extension = media.kind === 'vrm' ? 'vrm' : imageExtensions.get(media.blob.type)
    if (!extension) {
      throw new Error('Unsupported appearance')
    }
    reviewed.set(media.blob, { person, file, extension })
    return { draft, media: { extension, blob: media.blob } }
  })
}

function reviewedFile(area: Area, person: Colleague, media: Attachment) {
  const source = reviewed.get(media.blob)
  if (
    !source ||
    source.person !== person ||
    source.extension !== media.extension ||
    person.character?.modelId !== source.file.id ||
    !area.files.includes(source.file)
  ) {
    throw new Error('Unreviewed appearance')
  }
  return source.file
}

async function verifySource(area: Area, file: AreaFile, media: Attachment, check: Guard) {
  const { blob } = await readCopy(area.id, file.id)
  check()
  if (!(await sameMediaBytes(blob, media.blob, check))) {
    throw new Error('Appearance changed')
  }
}

export async function saveCharacterFile(
  ctx: ExchangeContext,
  person: Colleague,
  value: CharacterPackage
): Promise<void> {
  return guarded(ctx, undefined, async (check) => {
    checkMember(ctx.area, person)
    const media = value.media && { ...value.media }
    const file = media && reviewedFile(ctx.area, person, media)
    const blob = await encodeCharacter({ draft: { ...value.draft }, ...(media && { media }) })
    check()
    let started = false
    async function* chunks() {
      started = true
      check()
      // The source could have changed while the native save picker was open.
      if (media && file) {
        await verifySource(ctx.area, file, media, check)
      }
      for (let start = 0; start < blob.size; start += STAGED_FILE_SAVE_CHUNK_BYTES) {
        const bytes = await blob.slice(start, start + STAGED_FILE_SAVE_CHUNK_BYTES).arrayBuffer()
        check()
        yield encodeBase64Bytes(new Uint8Array(bytes))
      }
    }
    await saveNativeChatAttachment(characterFilename(value.draft.name), chunks(), check)
    if (!started) {
      throw new DOMException('Save canceled', 'AbortError')
    }
  })
}

function duplicateId(area: Area, id: string): boolean {
  return (
    id === area.companionId ||
    savedRoster(area).some((row) => row.id === id || row.character?.modelId === id) ||
    area.dispatches.some((row) => row.personId === id) ||
    !!area.folderRules?.some((rule) => rule.personId === id) ||
    !!area.recordHints?.hidden.some((hint) => hint.personId === id) ||
    !!area.preferences?.some((rule) => rule.personId === id) ||
    area.files.some((file) => file.id === id)
  )
}

export async function addCharacter(
  ctx: ExchangeContext,
  value: CharacterPackage,
  brain: TuiAgent
): Promise<Colleague> {
  if (!brain) {
    throw new Error('Choose a chat agent')
  }
  return guarded(ctx, brain, async (check) => {
    const { area } = ctx
    const input = structuredClone(value)
    const { draft, media } = input
    const id = createNonSecureContextUuid()
    const name = draft.name.trim().normalize().toLowerCase()
    const roster = savedRoster(area)
    if (
      duplicateId(area, id) ||
      new Set(roster.map((p) => p.id)).size !== roster.length ||
      roster.some((p) => p.name.trim().normalize().toLowerCase() === name)
    ) {
      throw new Error('Duplicate character')
    }
    // Validate the edited draft and its optional media with the same boundaries as the file.
    await encodeCharacter(input)
    check()
    let copy: AreaFile | undefined
    let person: Colleague
    try {
      if (media) {
        const file = new File([media.blob], `friend-${id}.${media.extension}`)
        const copies = await importAreaFiles(area.id, [file])
        copy = copies[0]
        check()
        if (!copy || copy.id === id || duplicateId(area, copy.id)) {
          throw new Error('Invalid appearance copy')
        }
      }
      person = colleagueSchema.parse({
        id,
        name: draft.name,
        instructions: draft.instructions,
        agent: brain,
        character: {
          modelId: copy?.id,
          line: draft.line,
          voice: { uri: '', rate: draft.rate, pitch: draft.pitch }
        }
      })

      check()
      updateArea(area.id, {
        ...savePeople(area, [...area.people, person]),
        ...(copy && { files: [copy, ...area.files] })
      })
    } catch (error) {
      const orphan = copy
      const live = useAreas.getState().areas.find((row) => row.id === area.id)
      if (orphan && !live?.files.includes(orphan)) {
        await removeCopy(area.id, orphan.id)
      }
      throw error
    }
    if (copy) {
      void releaseDetachedCopy(ctx.profileId, area.id, copy, 'add').catch(() => {
        console.warn('Could not remove an unused character file copy.')
      })
    }
    // A failed document write stays in the recovery queue and still owns its file.
    if (!(await checkAreaWrites())) {
      throw new Error('Character pending recovery')
    }
    return person
  })
}
