import { useState } from 'react'
import { Archive, FolderPlus, Settings2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogHeader,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { openWorkspaceCreationComposerWithTourHandoff } from '@/components/contextual-tours/workspace-creation-tour-handoff'
import { useAppStore } from '@/store'
import { useCatalog, type WorkspaceLink } from './area-catalog'
import { useNavigation, openArea, setAreaDialog } from './area-navigation'
import {
  useAreas,
  updateArea,
  reconnectArea,
  matchesArea,
  createArea,
  type Area
} from './area-store'
import { useTranslate } from '@/i18n/use-translate'

function WorkspaceButton(): React.JSX.Element {
  const t = useTranslate()
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => {
        setAreaDialog(null)
        if (useAppStore.getState().repos.length) {
          openWorkspaceCreationComposerWithTourHandoff()
        } else {
          useAppStore.getState().openModal('add-repo')
        }
      }}
    >
      <FolderPlus />
      {t('aibo.create_workspace_c24a95', 'Create workspace')}
    </Button>
  )
}

function AreaList({ areas, links }: { areas: Area[]; links: WorkspaceLink[] }): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const results = areas
    .filter((area) =>
      `${area.project} ${area.title}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
    )
    .sort((a, b) => a.project.localeCompare(b.project) || a.title.localeCompare(b.title))
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('aibo.all_areas_fadba9', 'All areas')}</DialogTitle>
        <DialogDescription>
          {t(
            'aibo.you_can_also_reopen_archived_676c3d',
            'You can also reopen archived or disconnected areas here.'
          )}
        </DialogDescription>
      </DialogHeader>
      <Input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label={t('aibo.search_projects_and_areas_25e7de', 'Search projects and areas')}
        placeholder={t('aibo.search_projects_and_areas_25e7de', 'Search projects and areas')}
      />
      <div className="max-h-[50vh] overflow-y-auto scrollbar-sleek">
        {results.map((area) => {
          const bound = links.find((link) => matchesArea(area, link))
          const edit = (): void => setAreaDialog({ kind: 'edit', id: area.id })
          return (
            <div className="flex items-center gap-1" key={area.id}>
              <Button
                variant="ghost"
                className="flex-1 min-w-0 shrink items-start flex-col h-auto min-h-12"
                onClick={() => (area.archived || !bound ? edit() : openArea(area.id))}
              >
                <span className="text-xs text-muted-foreground truncate max-w-full">
                  {area.project} ·{' '}
                  {area.archived
                    ? t('aibo.archived_0e5fa3', 'Archived')
                    : (bound?.title ?? t('aibo.reconnect_b55d89', 'Reconnect'))}
                </span>
                <span className="truncate max-w-full">{area.title}</span>
              </Button>
              <Button
                size="icon-sm"
                variant="ghost-muted"
                onClick={edit}
                aria-label={t('aibo.settings_b25a86', '{{value0}} settings', {
                  value0: area.title
                })}
              >
                <Settings2 />
              </Button>
            </div>
          )
        })}
        {!results.length && (
          <p className="text-sm text-muted-foreground p-2">
            {t('aibo.no_matching_areas_60c559', 'No matching areas.')}
          </p>
        )}
      </div>
      <DialogFooter>
        <WorkspaceButton />
      </DialogFooter>
    </>
  )
}
function AreaForm({
  area,
  workspace,
  links
}: {
  area?: Area
  workspace?: WorkspaceLink
  links: WorkspaceLink[]
}): React.JSX.Element {
  const t = useTranslate()
  const [title, setTitle] = useState(area?.title ?? '')
  const [key, setKey] = useState(workspace?.key ?? '')
  const selected = links.find((link) => link.key === key)
  const areas = useAreas((state) => state.areas)
  const shared = areas.some((a) => a.id !== area?.id && !a.archived && a.binding === key)
  const changing = area && selected && !matchesArea(area, selected)
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!title.trim() || !selected) {
          return
        }
        const next = area
          ? reconnectArea({ ...area, title: title.trim() }, selected)
          : createArea(selected, title)
        setAreaDialog(null)
        openArea(next.id)
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {area
            ? t('aibo.area_settings_e80c02', 'Area settings')
            : t('aibo.new_area_654cef', 'New area')}
        </DialogTitle>
        <DialogDescription>
          {t(
            'aibo.manage_the_home_files_apps_ccb711',
            'Manage the home, files, apps and records for {{value0}}.',
            { value0: selected?.project ?? area?.project }
          )}
        </DialogDescription>
      </DialogHeader>
      <label className="flex flex-col gap-1.5 text-sm">
        {t('aibo.area_name_618dc1', 'Area name')}
        <Input
          required
          value={title}
          maxLength={120}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t('aibo.example_voice_research_d14fa2', 'Example · Voice research')}
        />
      </label>
      <div className="flex flex-col gap-1.5 text-sm">
        <span>{t('aibo.workspace_to_connect_edf0a6', 'Workspace to connect')}</span>
        <Select value={key} onValueChange={setKey}>
          <SelectTrigger
            aria-label={t('aibo.workspace_to_connect_edf0a6', 'Workspace to connect')}
            className="w-full"
          >
            <SelectValue
              placeholder={t('aibo.choose_from_this_project_20c97e', 'Choose from this project')}
            />
          </SelectTrigger>
          <SelectContent>
            {links.map((link) => (
              <SelectItem key={link.key} value={link.key}>
                {link.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground leading-relaxed">
          {shared
            ? t(
                'aibo.areas_in_this_workspace_share_7dcc0d',
                'Areas in this workspace share tabs and split panes. For a separate layout, choose another workspace.'
              )
            : t(
                'aibo.the_file_tree_browser_terminals_14ca7b',
                'The file tree, browser, terminals and tab layout stay with this workspace.'
              )}
        </p>
        {changing && (
          <p className="text-xs leading-relaxed">
            {t(
              'aibo.sessions_in_the_previous_workspace_b21b5f',
              'Sessions in the previous workspace will be unlinked. Existing sessions and area contents will be kept.'
            )}
          </p>
        )}
        <div className="self-start">
          <WorkspaceButton />
        </div>
      </div>
      <DialogFooter>
        {area && !area.archived && (
          <Button
            type="button"
            variant="ghost"
            className="mr-auto"
            onClick={() => {
              updateArea(area.id, { archived: true })
              setAreaDialog(null)
            }}
          >
            <Archive />
            {t('aibo.archive_63df50', 'Archive')}
          </Button>
        )}
        <Button variant="ghost" type="button" onClick={() => setAreaDialog(null)}>
          {t('aibo.cancel_19b2d1', 'Cancel')}
        </Button>
        <Button type="submit" disabled={!title.trim() || !selected}>
          {area
            ? area.archived
              ? t('aibo.restore_and_open_247e86', 'Restore and open')
              : t('aibo.save_1f1712', 'Save')
            : t('aibo.create_f839ef', 'Create')}
        </Button>
      </DialogFooter>
    </form>
  )
}
export function AreaDialogs(): React.JSX.Element | null {
  const dialog = useNavigation((s) => s.dialog)
  const areas = useAreas((state) => state.areas)
  const { links } = useCatalog()
  if (!dialog) {
    return null
  }
  const area = dialog.kind === 'edit' ? areas.find((a) => a.id === dialog.id) : undefined
  const workspace =
    dialog.kind === 'new' ? dialog.workspace : area && links.find((link) => matchesArea(area, link))
  const projectId = area?.projectId ?? workspace?.projectId
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          setAreaDialog(null)
        }
      }}
    >
      <DialogContent>
        {dialog.kind === 'list' ? (
          <AreaList areas={areas} links={links} />
        ) : (
          <AreaForm
            key={area?.id ?? 'new'}
            area={area}
            workspace={workspace}
            links={links.filter((link) => link.projectId === projectId)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
