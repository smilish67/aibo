import { useId, useState } from 'react'
import { ArrowRight, House, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { SecuritySurface } from '@/components/ui/security-surface'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type { SetupEnvironment } from '../../../../../shared/aibo/setup-environment'
import {
  currentWorkspaceId,
  matchWorkspace,
  workspaceCatalog,
  type WorkspaceLink
} from '../area-catalog'
import { openArea, useNavigation, workspaceArea } from '../area-navigation'
import { createArea, updateArea, useAreas, type Area } from '../area-store'
import { ColleagueEditor, type Edit } from '../colleagues/ColleagueEditor'
import type { Colleague } from '../colleagues/model'
import { BrainSettings } from './BrainSettings'
import { amadeusFocus } from '../companion/CompanionSlots'
import { savePeople, type Dispatch } from '../sessions/delegation'
import { BrainPicker } from './BrainPicker'
import { Environment } from './Environment'
import { offerFirstRequest } from './first-request'
import { SetupRequest } from './SetupRequest'
import { SetupReceipt } from './SetupReceipt'
import { useSetupBrains } from './useSetupBrains'
import type { Suggestion } from './proposal'

export default function SetupPage({ workspace }: { workspace: WorkspaceLink }) {
  const areas = useAreas((s) => s.areas)
  const profile = useAreas((s) => s.profileId)
  const active = useAppStore((s) => !s.orcaProfileSwitching && s.activeOrcaProfileId === profile)
  const chosen = useNavigation((s) => s.selected[workspace.key])
  const area = workspaceArea(areas, workspace, undefined, chosen)
  // Keep the form for a retry when its own first submit creates the area.
  const [created, setCreated] = useState<{ id?: string; key: number }>({ key: 0 })
  const owner = area ? (area.id === created.id ? created.key : area.id) : created.key + 1
  if (!active || !profile) {
    return null
  }
  return (
    <SetupForm
      key={JSON.stringify([profile, workspace.key, workspace.instance, workspace.projectId, owner])}
      workspace={workspace}
      profile={profile}
      area={area}
      onCreated={(id) => setCreated({ id, key: created.key + 1 })}
    />
  )
}

function SetupForm({
  workspace,
  profile,
  area,
  onCreated
}: {
  workspace: WorkspaceLink
  profile: string
  area?: Area
  onCreated: (id: string) => void
}) {
  const t = useTranslate()
  const id = useId()
  const brains = useSetupBrains(workspace)
  const [choice, choose] = useState<Colleague['agent']>()
  const [device, setDevice] = useState<SetupEnvironment>()
  const [pending, setPending] = useState(false)
  const [editing, setEdit] = useState<{
    edit: Edit
    target?: string
    plan?: string
    source?: Dispatch
  }>()
  const location = [workspace.project, workspace.title, area?.title]
    .filter((name, index, list) => name && list.indexOf(name) === index)
    .join(' / ')
  const selected = choice ?? area?.defaultBrain ?? brains.preferred
  const agent = selected && brains.chats.includes(selected) ? selected : undefined
  const row = area?.dispatches.find((r) => r.setup)
  const agents =
    brains.state === 'ready' && brains.host === workspace.host
      ? {
          chats: brains.chats,
          terminals: brains.terminals,
          preferred: brains.preferred ?? ('blank' as const),
          terminalPending: false,
          host: brains.host
        }
      : null
  const changed = t(
    'aibo.setup_changed',
    'The active area or host changed. Check the target and try again.'
  )

  function resolve() {
    const state = useAppStore.getState()
    const store = useAreas.getState()
    const current = matchWorkspace(
      workspaceCatalog(state),
      currentWorkspaceId(state),
      state.activeWorkspaceExecutionHostId
    )
    const active = workspaceArea(
      store.areas,
      current,
      undefined,
      useNavigation.getState().selected[workspace.key]
    )
    if (
      !profile ||
      store.profileId !== profile ||
      state.orcaProfileSwitching ||
      state.activeOrcaProfileId !== profile ||
      !store.ready ||
      store.error ||
      store.conflict ||
      !current ||
      current.key !== workspace.key ||
      current.instance !== workspace.instance ||
      current.projectId !== workspace.projectId ||
      active !== area
    ) {
      toast.error(changed)
      return
    }
    if (active) {
      return active
    }
    const created = createArea(current, current.project)
    onCreated(created.id)
    return created
  }

  function create(proposal?: Suggestion, source?: Dispatch) {
    if (!agent) {
      return
    }
    setEdit({
      target: area?.id,
      plan: proposal?.plan,
      source,
      edit: {
        draft: {
          id: createNonSecureContextUuid(),
          name: proposal?.name ?? '',
          instructions: proposal?.instructions ?? '',
          agent
        }
      }
    })
  }

  function save(person: Colleague) {
    if (editing?.target !== area?.id || !agents?.chats.includes(person.agent)) {
      toast.error(changed)
      return
    }
    const target = resolve()
    if (target) {
      updateArea(target.id, (current) => savePeople(current, [...current.people, person]))
      if (editing?.source && editing.edit.draft.id === person.id) {
        offerFirstRequest(target, editing.source, person)
      }
      setEdit(undefined)
      openArea(target.id, 'characters', person.id)
    }
  }

  return (
    <div
      data-aibo-page="setup"
      className="min-w-0 h-full overflow-y-auto scrollbar-sleek bg-background text-foreground @container/setup"
    >
      <div className="mx-auto max-w-3xl px-4 py-6 @xl/setup:px-8 @xl/setup:py-10 text-sm">
        <header className="space-y-2 pb-4 border-b">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="mr-auto text-xl font-semibold">
              {t('aibo.setup_title', 'Set up Aibo')}
            </h1>
            <Button
              variant="ghost"
              size="sm"
              disabled={pending || !!editing}
              onClick={() => {
                const target = resolve()
                if (target) {
                  openArea(target.id)
                }
              }}
            >
              <House />
              {t('aibo.setup_home', 'Open area home')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground break-words">
            {workspace.host === 'local' ? t('aibo.setup_local', 'This computer') : workspace.host} ·{' '}
            {location}
          </p>
        </header>
        {editing ? (
          <SecuritySurface>
            <section className="pt-4 space-y-3">
              <h2 className="font-medium">
                {editing.plan
                  ? t('aibo.setup_proposal', 'Review the proposed colleague')
                  : t('aibo.setup_manual', 'Create a colleague')}
              </h2>
              {editing.plan && (
                <>
                  <p className="whitespace-pre-wrap break-words text-sm">{editing.plan}</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {t(
                      'aibo.setup_plan_hint',
                      'The plan is for reference. Check the instructions before you save. No model or voice will be installed.'
                    )}
                  </p>
                </>
              )}
              <ColleagueEditor
                worktreeId={workspace.id}
                edit={editing.edit}
                people={area?.people ?? []}
                reserved={area?.missingBrains}
                agents={agents}
                onEdit={(edit) => setEdit({ ...editing, edit })}
                onCancel={() => setEdit(undefined)}
                onSave={save}
              />
            </section>
          </SecuritySurface>
        ) : (
          <fieldset className="min-w-0" disabled={pending}>
            <BrainPicker
              id={id}
              workspace={workspace.id}
              brains={brains}
              selected={agent}
              saved={area?.defaultBrain}
              choose={choose}
              save={(brain) => {
                const target = resolve()
                if (target) {
                  updateArea(target.id, { defaultBrain: brain })
                  choose(undefined)
                }
              }}
            />
            <Environment data={device} onResult={setDevice} />
            <section className="py-4 border-t flex gap-2 flex-wrap items-center">
              <h2 className="mr-auto font-medium">{t('aibo.setup_colleague', 'Your colleague')}</h2>
              {window.aiboWorkspace && (
                <Button
                  size="sm"
                  variant="outline"
                  type="button"
                  onClick={() => {
                    const target = resolve()
                    if (target) {
                      openArea(target.id, 'characters', amadeusFocus)
                    }
                  }}
                >
                  {t('aibo.setup_amadeus', 'Open Amadeus setup')}
                  <ArrowRight />
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!agent}
                onClick={() => create()}
              >
                <UserPlus />
                {t('aibo.setup_manual', 'Create a colleague')}
              </Button>
            </section>
            {row && area && (
              <SetupReceipt
                key={row.token}
                area={area}
                row={row}
                onReview={create}
                available={!!agent}
              />
            )}
            <SetupRequest
              scope={JSON.stringify([
                profile,
                workspace.key,
                workspace.instance,
                area?.id,
                location,
                brains.contextKey
              ])}
              worktreeId={workspace.id}
              agent={agent}
              data={device}
              agents={agents}
              resolve={resolve}
              onPending={setPending}
            />
          </fieldset>
        )}
        {!editing && workspace.host === 'local' && <BrainSettings profileId={profile} />}
      </div>
    </div>
  )
}
