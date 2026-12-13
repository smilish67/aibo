import { useRef, useState, type ReactNode } from 'react'
import {
  AppWindow,
  Blocks,
  Check,
  House,
  LayoutGrid,
  Pencil,
  PencilLine,
  Plus,
  Redo2,
  Undo2
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { AppRequest } from './AppRequest'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import { HomeGrid } from './HomeGrid'
import { HomeTemplates } from './HomeTemplates'
import { homeKinds, IconAction } from './HomeControls'
import {
  isHomeKind,
  newBlock,
  setHomeApp,
  type BlockKind,
  type HomeApp,
  type HomeBlock,
  type HomeLayout
} from './home-layout'
import { useTranslate } from '@/i18n/use-translate'

export type AreaHomeProps = {
  layout: HomeLayout
  onChange: (layout: HomeLayout) => void
  title: string
  project: string
  renderBlock: (kind: BlockKind, appId?: string) => ReactNode
  apps: HomeApp[]
  onStudio: () => void
  onOpenApp: (id: string) => void
  onRequest: (prompt: string) => void
  onRename: () => void
}

function BlockPicker({
  layout,
  apps,
  onAdd,
  onReveal
}: Pick<AreaHomeProps, 'layout' | 'apps'> & {
  onAdd: (block: HomeBlock) => void
  onReveal: (block: HomeBlock) => void
}): React.JSX.Element {
  const t = useTranslate()
  const pending = useRef<HomeBlock | null>(null)
  function add(block: HomeBlock): void {
    pending.current = block
    onAdd(block)
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="toolbar" variant="outline">
          <Plus />
          {t('aibo.add_block_a1a3e5', 'Add block')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-56"
        onCloseAutoFocus={(event) => {
          const block = pending.current
          pending.current = null
          if (block) {
            if (block.kind === 'note' || block.kind === 'heading') {
              event.preventDefault()
            }
            onReveal(block)
          }
        }}
      >
        {Object.keys(homeKinds)
          .filter(isHomeKind)
          .map((kind) => {
            const { name, icon: Icon } = homeKinds[kind]
            const present =
              kind !== 'note' &&
              kind !== 'heading' &&
              kind !== 'app' &&
              layout.blocks.some((block) => block.kind === kind)
            return (
              <DropdownMenuItem key={kind} disabled={present} onSelect={() => add(newBlock(kind))}>
                <Icon />
                {name}
                {present && <Check className="ml-auto size-3" />}
              </DropdownMenuItem>
            )
          })}
        {apps.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('aibo.add_an_app_9bec5f', 'Add an app')}</DropdownMenuLabel>
            {apps.map((app) => (
              <DropdownMenuItem key={app.id} onSelect={() => add(newBlock('app', app.id))}>
                <AppWindow />
                <span className="truncate">{app.title}</span>
              </DropdownMenuItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function AreaHome({
  layout,
  onChange,
  title,
  project,
  apps,
  onOpenApp,
  onStudio,
  onRequest,
  onRename,
  renderBlock
}: AreaHomeProps): React.JSX.Element {
  const t = useTranslate()
  const [editing, setEditing] = useState(false)
  const [past, setPast] = useState<HomeLayout[]>([])
  const [future, setFuture] = useState<HomeLayout[]>([])
  const textKey = useRef<string | null>(null)
  const host = useRef<HTMLDivElement>(null)

  function change(next: HomeLayout, textEditId?: string): void {
    if (!textEditId || textKey.current !== textEditId) {
      setPast((items) => [...items.slice(-29), layout])
    }
    setFuture([])
    textKey.current = textEditId ?? null
    onChange(next)
  }
  function travel(undo: boolean): void {
    const source = undo ? past : future
    const target = source.at(-1)
    if (!target) {
      return
    }
    if (undo) {
      setPast(past.slice(0, -1))
      setFuture([...future, layout])
    } else {
      setFuture(future.slice(0, -1))
      setPast([...past, layout])
    }
    textKey.current = null
    onChange(target)
  }
  function add(block: HomeBlock): void {
    change({ ...layout, blocks: [...layout.blocks, block] })
    setEditing(true)
  }
  function reveal(block: HomeBlock): void {
    requestAnimationFrame(() => {
      const element = host.current?.querySelector<HTMLElement>(`[data-home-block="${block.id}"]`)
      element?.scrollIntoView({ block: 'nearest', behavior: motionSafeScrollBehavior() })
      if (block.kind === 'note' || block.kind === 'heading') {
        element?.querySelector<HTMLElement>('input,textarea')?.focus({ preventScroll: true })
      }
    })
  }
  function assignHome(id: string | null): void {
    setEditing(false)
    change(setHomeApp(layout, id))
  }
  const app = apps.find((item) => item.id === layout.appId)
  const restore = (
    <Button size="toolbar" variant="outline" onClick={() => assignHome(null)}>
      <LayoutGrid />
      {t('aibo.restore_block_layout_e56e91', 'Restore block layout')}
    </Button>
  )
  if (app) {
    return (
      <div className="flex size-full min-h-0 min-w-0 flex-col bg-background text-foreground">
        <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
          <House className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1 truncate text-xs">
            <span className="text-muted-foreground">
              {project} / {title} /{' '}
            </span>
            {app.title}
          </div>
          <IconAction label={t('aibo.open_studio_303ff8', 'Open App Studio')} onClick={onStudio}>
            <Blocks />
          </IconAction>
          {restore}
        </header>
        <div className="min-h-0 min-w-0 flex-1">{renderBlock('app', app.id)}</div>
      </div>
    )
  }
  return (
    <div
      ref={host}
      className="@container/home scrollbar-sleek size-full min-h-0 min-w-0 overflow-y-auto bg-background text-foreground"
    >
      <div className="mx-auto w-full max-w-6xl space-y-5 px-4 py-5 @lg/home:px-6 @3xl/home:px-10 @3xl/home:py-8">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 max-w-full @max-lg/home:flex-1">
            <div className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <House className="size-3.5 shrink-0" />
              <span className="truncate">{project}</span>
            </div>
            <div className="flex items-center gap-1">
              <h1 className="truncate text-xl font-semibold">{title}</h1>
              <IconAction label={t('aibo.rename_area_ee3fa9', 'Rename area')} onClick={onRename}>
                <Pencil className="size-3.5" />
              </IconAction>
            </div>
          </div>
          <div className="flex items-center gap-1.5 @lg/home:ml-auto">
            {(past.length > 0 || future.length > 0) && (
              <>
                <IconAction
                  label={t('aibo.undo_home_change_ea0cb0', 'Undo Home change')}
                  disabled={!past.length}
                  onClick={() => travel(true)}
                >
                  <Undo2 />
                </IconAction>
                <IconAction
                  label={t('aibo.redo_home_change_48e96c', 'Redo Home change')}
                  disabled={!future.length}
                  onClick={() => travel(false)}
                >
                  <Redo2 />
                </IconAction>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 @max-lg/home:w-full @max-md/home:[&_button]:px-2 @max-md/home:[&_button>svg]:hidden">
            <HomeTemplates layout={layout} onApply={change} />
            <BlockPicker layout={layout} apps={apps} onAdd={add} onReveal={reveal} />
            <Button
              size="toolbar"
              variant={editing ? 'default' : 'outline'}
              aria-pressed={editing}
              onClick={() => setEditing(!editing)}
            >
              {editing ? (
                <>
                  <Check />
                  {t('aibo.done_e087eb', 'Done')}
                </>
              ) : (
                <>
                  <PencilLine />
                  {t('aibo.edit_home_12418e', 'Edit Home')}
                </>
              )}
            </Button>
          </div>
        </header>
        {layout.appId && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm"
            role="status"
          >
            {t(
              'aibo.home_app_not_found_showing_673369',
              'Home app not found. Showing blocks instead.'
            )}
            {restore}
          </div>
        )}
        <AppRequest onRequest={onRequest} />
        {apps.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-xs font-medium text-muted-foreground">
              {t('aibo.my_apps_4befc3', 'My apps')}
            </span>
            {apps.map((item) => (
              <div key={item.id} className="flex min-w-0 max-w-full items-center rounded-md border">
                <Button
                  size="toolbar"
                  variant="ghost"
                  className="min-w-0 shrink"
                  onClick={() => onOpenApp(item.id)}
                >
                  <AppWindow />
                  <span className="truncate">{item.title}</span>
                </Button>
                <IconAction
                  label={t('aibo.set_as_home_43dc07', 'Set {{value0}} as home', {
                    value0: item.title
                  })}
                  onClick={() => assignHome(item.id)}
                >
                  <House className="size-3.5" />
                </IconAction>
              </div>
            ))}
          </div>
        )}
        {editing && (
          <p className="text-xs text-muted-foreground">
            {t('aibo.drag_blocks_to_reorder_them_db5ec6', 'Drag blocks to reorder them.')}
          </p>
        )}
        {layout.blocks.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-12 text-center">
            <LayoutGrid className="size-7 text-muted-foreground" />
            <h2 className="text-sm font-medium">
              {t('aibo.add_your_favorite_tools_to_243c2b', 'Add your favorite tools to Home.')}
            </h2>
            <div className="flex flex-wrap justify-center gap-2">
              {(['sessions', 'files', 'tickets', 'note'] as const).map((kind) => (
                <Button
                  key={kind}
                  size="toolbar"
                  variant="outline"
                  onClick={() => {
                    const block = newBlock(kind)
                    add(block)
                    reveal(block)
                  }}
                >
                  <Plus />
                  {homeKinds[kind].name}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <HomeGrid
            editing={editing}
            blocks={layout.blocks}
            apps={apps}
            onAppHome={assignHome}
            onOpenApp={onOpenApp}
            renderBlock={renderBlock}
            onStudio={onStudio}
            onEndTextEdit={() => {
              textKey.current = null
            }}
            onUpdate={(blocks, key) => change({ ...layout, blocks }, key)}
          />
        )}
      </div>
    </div>
  )
}
