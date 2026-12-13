import { useState } from 'react'
import { LayoutTemplate, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import { IconAction, homeKinds } from './HomeControls'
import {
  applyTemplate,
  homePresets,
  homeTemplate,
  loadTemplates,
  saveTemplates,
  type HomeLayout,
  type HomeTemplate
} from './home-layout'
import { useTranslate } from '@/i18n/use-translate'

function TemplateChoice({
  template,
  onUse
}: {
  template: HomeTemplate
  onUse: () => void
}): React.JSX.Element {
  return (
    <Button
      variant="ghost-inset"
      size="sm"
      className="h-auto w-full min-w-0 justify-start text-left"
      onClick={onUse}
    >
      <span aria-hidden className="grid w-16 shrink-0 grid-cols-2 gap-1 py-2">
        {template.slots.slice(0, 4).map(({ kind, wide }, i) => {
          const Icon = homeKinds[kind].icon
          return (
            <span
              key={`${kind}-${i}`}
              className={cn(
                'flex h-5 items-center justify-center rounded-sm bg-muted text-muted-foreground',
                wide && 'col-span-2'
              )}
            >
              <Icon className="size-3" />
            </span>
          )
        })}
      </span>
      <span className="min-w-0 space-y-0.5">
        <span className="block truncate">{template.name}</span>
        <span className="block truncate text-xs font-normal text-muted-foreground">
          {template.slots.map(({ kind }) => homeKinds[kind].name).join(' · ')}
        </span>
      </span>
    </Button>
  )
}

export function HomeTemplates({
  layout,
  onApply
}: {
  layout: HomeLayout
  onApply: (next: HomeLayout) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [templates, setTemplates] = useState(loadTemplates)
  const [temporary, setTemporary] = useState(false)
  const [duplicate, setDuplicate] = useState(false)
  function persist(next: HomeTemplate[]): void {
    setTemporary(!saveTemplates(next))
    setTemplates(next)
    setDuplicate(false)
  }
  function apply(template: HomeTemplate): void {
    onApply(applyTemplate(layout, template))
    setOpen(false)
  }
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        if (value) {
          setTemplates(loadTemplates())
          setDuplicate(false)
        }
        setOpen(value)
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="toolbar">
          <LayoutTemplate />
          {t('aibo.templates_6be533', 'Templates')}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[95vw]" wheelScroll>
        <div className="scrollbar-sleek max-h-(--radix-popover-content-available-height) space-y-2 overflow-y-auto p-2">
          <div className="space-y-1 px-2 pt-1">
            <p className="text-sm font-medium">
              {t('aibo.change_home_layout_c73e70', 'Change Home layout')}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(
                'aibo.your_headings_and_notes_will_107855',
                'Your headings and notes will stay. You’ll need to reconnect your apps.'
              )}
            </p>
          </div>
          <div>
            {homePresets.map((template) => (
              <TemplateChoice
                key={template.name}
                template={template}
                onUse={() => apply(template)}
              />
            ))}
          </div>
          {templates.length > 0 && (
            <div className="border-t pt-2">
              <p className="px-2 text-xs text-muted-foreground">
                {t('aibo.my_templates_286104', 'My templates')}
              </p>
              {templates.map((template) => (
                <div key={template.name} className="flex items-center">
                  <div className="min-w-0 flex-1">
                    <TemplateChoice template={template} onUse={() => apply(template)} />
                  </div>
                  <IconAction
                    label={t('aibo.delete_template_e53103', 'Delete {{value0}} template', {
                      value0: template.name
                    })}
                    onClick={() =>
                      persist(loadTemplates().filter((item) => item.name !== template.name))
                    }
                  >
                    <Trash2 />
                  </IconAction>
                </div>
              ))}
            </div>
          )}
          <form
            className="space-y-2 border-t p-2"
            onSubmit={(event) => {
              event.preventDefault()
              const title = name.trim()
              if (!title || !layout.blocks.length) {
                return
              }
              const saved = loadTemplates()
              if ([...saved, ...homePresets].some((template) => template.name === title)) {
                setDuplicate(true)
                return
              }
              persist([homeTemplate(title, layout), ...saved])
              setName('')
            }}
          >
            <p className="text-xs text-muted-foreground">
              {t(
                'aibo.only_block_types_and_layout_3a2a29',
                'Only block types and layout are saved for reuse in other areas.'
              )}
            </p>
            <div className="flex items-center gap-2">
              <Input
                aria-label={t('aibo.new_template_name_c20a70', 'New template name')}
                placeholder={t('aibo.template_name_53be42', 'Template name')}
                value={name}
                density="compact"
                autoComplete="off"
                maxLength={80}
                aria-invalid={duplicate}
                onChange={(event) => {
                  setName(event.currentTarget.value)
                  setDuplicate(false)
                }}
              />
              <Button size="toolbar" type="submit" disabled={!name.trim() || !layout.blocks.length}>
                {t('aibo.save_layout_c7e13f', 'Save layout')}
              </Button>
            </div>
            {duplicate && (
              <p role="alert" className="text-xs text-destructive">
                {t('aibo.that_name_is_already_in_adbcb9', 'That name is already in use.')}
              </p>
            )}
            {temporary && (
              <p role="alert" className="text-xs text-destructive">
                {t(
                  'aibo.couldnt_save_to_this_device_567e04',
                  'Couldn’t save to this device. Changes apply only in this window.'
                )}
              </p>
            )}
          </form>
        </div>
      </PopoverContent>
    </Popover>
  )
}
