import { useState } from 'react'
import { ChevronRight, Pencil, Trash2, UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { IconAction } from '../home/HomeControls'
import type { SessionAgents } from '../sessions/session-actions'
import { ColleagueEditor, type Edit } from './ColleagueEditor'
import type { Colleague, MissingBrain } from './model'

type Props = {
  worktreeId: string
  defaultBrain?: Colleague['agent']
  people: Colleague[]
  reserved?: MissingBrain[]
  agents: SessionAgents
  onChange: (people: Colleague[]) => void
}

function RemoveColleague({
  name,
  onRemove
}: {
  name: string
  onRemove: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Dialog>
      <DialogTrigger asChild>
        <IconAction
          label={t('aibo.people_remove_name', 'Remove {{name}}', { name })}
          variant="ghost-muted-destructive"
        >
          <Trash2 className="size-3.5" />
        </IconAction>
      </DialogTrigger>
      <DialogContent size="confirm" surface="security" initialFocus="cancel">
        <DialogHeader>
          <DialogTitle>
            {t('aibo.people_remove_title', 'Remove {{name}} from this area?', { name })}
          </DialogTitle>
          <DialogDescription>
            {t(
              'aibo.people_remove_hint',
              'This removes the profile and its instructions. Existing chats stay available.'
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogCancel variant="ghost">{t('aibo.people_cancel', 'Cancel')}</DialogCancel>
          <Button type="button" size="sm" variant="destructive" onClick={onRemove}>
            {t('aibo.people_remove', 'Remove')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ColleagueSettings({
  worktreeId,
  people,
  reserved,
  agents,
  defaultBrain,
  onChange
}: Props): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [edit, setEdit] = useState<Edit>()
  const first =
    defaultBrain && agents?.chats.includes(defaultBrain) ? defaultBrain : agents?.chats[0]

  function add(): void {
    if (first) {
      setEdit({
        draft: { id: createNonSecureContextUuid(), name: '', instructions: '', agent: first }
      })
      setOpen(true)
    }
  }

  function save(person: Colleague): void {
    onChange(
      edit?.original
        ? people.map((row) => (row.id === person.id ? person : row))
        : [...people, person]
    )
    setEdit(undefined)
  }

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-1">
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost-inset"
            size="toolbar"
            className="group min-w-0 flex-1 justify-start"
          >
            <ChevronRight className="size-3.5 group-data-[state=open]:rotate-90" />
            <span className="truncate">
              {t('aibo.people_heading', 'Area colleagues')} {people.length}
            </span>
          </Button>
        </CollapsibleTrigger>
        {!edit && first && (
          <Button type="button" size="toolbar" variant="ghost-muted-inset" onClick={add}>
            <UserPlus className="size-3.5" />
            {t('aibo.people_add', 'Add colleague')}
          </Button>
        )}
      </div>
      <CollapsibleContent>
        <div className="space-y-2 px-2 pt-2">
          {!agents ? (
            <p className="text-xs text-muted-foreground" role="status">
              {t('aibo.people_checking', 'Checking chat agents…')}
            </p>
          ) : !first ? (
            <p className="text-xs text-muted-foreground">
              {t(
                'aibo.people_missing',
                'No chat agents are available here. Check Agent settings under New session.'
              )}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t(
                'aibo.people_intro',
                'Colleagues can share a brain and take on different roles. Their profiles do not change how Amadeus looks or sounds.'
              )}
            </p>
          )}
          {edit ? (
            <ColleagueEditor
              worktreeId={worktreeId}
              edit={edit}
              people={people}
              reserved={reserved}
              agents={agents}
              onEdit={setEdit}
              onSave={save}
              onCancel={() => setEdit(undefined)}
            />
          ) : (
            people.length > 0 && (
              <ul className="scrollbar-sleek max-h-56 divide-y overflow-y-auto">
                {people.map((person) => (
                  <li key={person.id} className="flex min-w-0 items-center gap-1 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2">
                        <span className="truncate text-sm font-medium">{person.name}</span>
                        <span className="truncate text-xs text-muted-foreground">
                          {structuredAgentLabel(person.agent)}
                          {agents && !agents.chats.includes(person.agent) && (
                            <> · {t('aibo.people_unavailable', 'Unavailable here')}</>
                          )}
                        </span>
                      </div>
                      {person.instructions && (
                        <p className="truncate text-xs text-muted-foreground">
                          {person.instructions}
                        </p>
                      )}
                    </div>
                    <IconAction
                      label={t('aibo.people_edit_name', 'Edit {{name}}', { name: person.name })}
                      onClick={() => setEdit({ original: person, draft: person })}
                    >
                      <Pencil className="size-3.5" />
                    </IconAction>
                    <RemoveColleague
                      name={person.name}
                      onRemove={() => onChange(people.filter((row) => row.id !== person.id))}
                    />
                  </li>
                ))}
              </ul>
            )
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
