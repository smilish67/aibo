import type { ReactNode } from 'react'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  ArrowDown,
  ArrowUp,
  Columns2,
  ExternalLink,
  GripVertical,
  House,
  MoveHorizontal,
  Plus,
  X
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Card } from '@/components/ui/card'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { cn } from '@/lib/class-names'
import { homeKinds, IconAction } from './HomeControls'
import type { BlockKind, HomeApp, HomeBlock } from './home-layout'
import { useTranslate } from '@/i18n/use-translate'

type GridProps = {
  blocks: HomeBlock[]
  editing: boolean
  apps: HomeApp[]
  renderBlock: (kind: BlockKind, appId?: string) => ReactNode
  onOpenApp: (id: string) => void
  onAppHome: (id: string) => void
  onStudio: () => void
  onUpdate: (blocks: HomeBlock[], textEditId?: string) => void
  onEndTextEdit: () => void
}

const findTarget: CollisionDetection = (event) =>
  event.pointerCoordinates ? pointerWithin(event) : closestCenter(event)

export function HomeGrid(props: GridProps): React.JSX.Element {
  const { blocks, onUpdate } = props
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={findTarget}
      onDragEnd={({ active, over }) => {
        const from = blocks.findIndex((block) => block.id === active.id)
        const to = blocks.findIndex((block) => block.id === over?.id)
        if (from !== -1 && to !== -1 && from !== to) {
          onUpdate(arrayMove(blocks, from, to))
        }
      }}
    >
      <SortableContext items={blocks} strategy={rectSortingStrategy}>
        <div className="grid grid-cols-1 gap-4 @2xl/home:grid-cols-2">
          {blocks.map((block, index) => (
            <SortableBlock key={block.id} {...props} index={index} />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  )
}

function BlockFrame({
  heading,
  children
}: {
  heading: boolean
  children: ReactNode
}): React.JSX.Element {
  if (heading) {
    return <div className="flex h-full min-w-0 flex-col justify-end border-b py-2">{children}</div>
  }
  return (
    <Card size="sm" className="h-full min-w-0">
      <div className="flex min-w-0 flex-1 flex-col gap-3 px-4 py-1.5">{children}</div>
    </Card>
  )
}

function SortableBlock({
  blocks,
  index,
  editing,
  apps,
  renderBlock,
  onOpenApp,
  onAppHome,
  onStudio,
  onUpdate,
  onEndTextEdit
}: GridProps & { index: number }): React.JSX.Element {
  const t = useTranslate()
  const block = blocks[index]
  const { kind, wide, id } = block
  const app = kind === 'app' ? apps.find((item) => item.id === block.appId) : undefined
  const { name, icon: Icon } = homeKinds[kind]
  const title = app?.title || name
  const heading = kind === 'heading'
  const {
    setNodeRef,
    setActivatorNodeRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
    active
  } = useSortable({ id, disabled: !editing })
  const reduced = usePrefersReducedMotion()
  function patch(change: Partial<HomeBlock>): void {
    onUpdate(
      blocks.map((item) => (item.id === id ? { ...item, ...change } : item)),
      'text' in change ? id : undefined
    )
  }
  const editTools = editing && (
    <div className="flex shrink-0 items-center gap-0.5">
      <IconAction
        label={t('aibo.move_up_5c65fe', 'Move {{value0}} up', { value0: title })}
        size="icon-xs"
        disabled={index === 0}
        onClick={() => onUpdate(arrayMove(blocks, index, index - 1))}
      >
        <ArrowUp />
      </IconAction>
      <IconAction
        label={t('aibo.move_down_000a7a', 'Move {{value0}} down', { value0: title })}
        size="icon-xs"
        disabled={index === blocks.length - 1}
        onClick={() => onUpdate(arrayMove(blocks, index, index + 1))}
      >
        <ArrowDown />
      </IconAction>
      <IconAction
        label={
          wide
            ? t('aibo.use_two_columns_a6c16a', 'Use two columns')
            : t('aibo.expand_to_full_width_84afbf', 'Expand to full width')
        }
        size="icon-xs"
        className="hidden @2xl/home:inline-flex"
        onClick={() => patch({ wide: !wide })}
      >
        {wide ? <Columns2 /> : <MoveHorizontal />}
      </IconAction>
      <IconAction
        label={t('aibo.remove_block_e1ab71', 'Remove {{value0}} block', { value0: title })}
        size="icon-xs"
        onClick={() => onUpdate(blocks.filter((item) => item.id !== id))}
      >
        <X />
      </IconAction>
    </div>
  )
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition: reduced ? undefined : transition
      }}
      data-home-block={id}
      className={cn(
        'min-w-0',
        wide && '@2xl/home:col-span-2',
        isDragging && 'relative z-10 ring-2 ring-ring rounded-xl'
      )}
    >
      <BlockFrame heading={heading && !editing}>
        <div className="flex min-w-0 items-center gap-2">
          {editing && (
            <IconAction
              ref={setActivatorNodeRef}
              {...attributes}
              {...listeners}
              label={t('aibo.move_block_17367a', 'Move {{value0}} block', {
                value0: title
              })}
              className="-ml-2 touch-none cursor-grab active:cursor-grabbing"
            >
              <GripVertical />
            </IconAction>
          )}
          {heading ? (
            <Input
              aria-label={t('aibo.heading_078b3a', 'Heading')}
              variant="identity"
              placeholder={t('aibo.enter_a_heading_120eed', 'Enter a heading')}
              maxLength={200}
              value={block.text ?? ''}
              onChange={(event) => patch({ text: event.currentTarget.value })}
              onBlur={onEndTextEdit}
            />
          ) : (
            <>
              <Icon className="size-4 shrink-0 text-muted-foreground" />
              <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</h2>
            </>
          )}
          {editTools}
          {app && !editing && (
            <>
              <IconAction
                label={t('aibo.set_this_app_as_home_d7d3c5', 'Set this app as Home')}
                size="icon-xs"
                onClick={() => onAppHome(app.id)}
              >
                <House />
              </IconAction>
              <IconAction
                label={t('aibo.open_app_in_a_tab_da998e', 'Open app in a tab')}
                size="icon-xs"
                onClick={() => onOpenApp(app.id)}
              >
                <ExternalLink />
              </IconAction>
            </>
          )}
        </div>
        {kind === 'note' ? (
          <Textarea
            aria-label={t('aibo.note_f3ce23', 'Note')}
            placeholder={t('aibo.write_a_note_here_42d77f', 'Write a note here.')}
            value={block.text ?? ''}
            className="field-sizing-content min-h-24 resize-y"
            onChange={(event) => patch({ text: event.currentTarget.value })}
            onBlur={onEndTextEdit}
          />
        ) : kind === 'app' ? (
          app ? (
            <div className={cn('min-h-80 min-w-0 flex-1', active && 'pointer-events-none')}>
              {renderBlock('app', app.id)}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <p className="w-full text-xs text-muted-foreground">
                {block.appId
                  ? t(
                      'aibo.linked_app_not_found_choose_c8f9b6',
                      'Linked app not found. Choose another app.'
                    )
                  : t('aibo.choose_an_app_for_this_5eec92', 'Choose an app for this area.')}
              </p>
              {apps.map((item) => (
                <Button
                  key={item.id}
                  size="toolbar"
                  variant="outline"
                  className="max-w-full"
                  onClick={() => patch({ appId: item.id })}
                >
                  <span className="truncate">{item.title}</span>
                </Button>
              ))}
              <Button size="toolbar" variant="ghost" onClick={onStudio}>
                <Plus />
                {t('aibo.open_studio_303ff8', 'Open App Studio')}
              </Button>
            </div>
          )
        ) : (
          kind !== 'heading' && <div className="min-w-0">{renderBlock(kind)}</div>
        )}
      </BlockFrame>
    </div>
  )
}
