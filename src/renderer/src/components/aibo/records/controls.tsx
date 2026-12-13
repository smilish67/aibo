import { translate } from '@/i18n/i18n'
import { useId, type ReactNode } from 'react'
import { ArrowLeft, ArrowUpRight, Paperclip, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { cn } from '@/lib/class-names'
import { stamp } from './citation'
import type { FileRef, RecordKind, RecordsViewProps, Source } from './model'
import { useTranslate } from '@/i18n/use-translate'

export { stamp }

export const labels: Record<RecordKind, string> = {
  get tickets() {
    return translate('aibo.nav_tickets', 'Tickets')
  },
  get arcadia() {
    return translate('aibo.nav_arcadia', 'Arcadia')
  },
  get channels() {
    return translate('aibo.nav_channels', 'Channels')
  },
  get calendar() {
    return translate('aibo.nav_calendar', 'Calendar')
  },
  get automation() {
    return translate('aibo.nav_automation', 'Automation')
  }
}
export function matches(query: string, ...parts: (string | undefined)[]): boolean {
  return !query.trim() || parts.some((t) => t?.toLowerCase().includes(query.trim().toLowerCase()))
}

export function Choice<T extends string>({
  value,
  label,
  items,
  onChange
}: {
  value: T
  label: string
  items: readonly (readonly [T, string])[]
  onChange: (key: T) => void
}) {
  return (
    <Select
      value={value}
      onValueChange={(key) => {
        const item = items.find(([id]) => id === key)
        if (item) {
          onChange(item[0])
        }
      }}
    >
      <SelectTrigger size="sm" aria-label={label} density="compact" className="max-w-full min-w-0">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map(([key, text]) => (
          <SelectItem key={key} value={key}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Label variant="settings" className="min-w-0 flex-col items-stretch">
      {label}
      {children}
    </Label>
  )
}
export function Search({
  value,
  onChange,
  label
}: {
  value: string
  onChange: (value: string) => void
  label: string
}) {
  return (
    <Input
      density="compact"
      aria-label={label}
      placeholder={label}
      type="search"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}

export function FileChoice({
  files,
  value,
  onChange
}: {
  files: FileRef[]
  value?: FileRef
  onChange: (file?: FileRef) => void
}) {
  const t = useTranslate()
  if (!files.length && !value) {
    return null
  }
  const choices = value && !files.some((f) => f.id === value.id) ? [value, ...files] : files
  return (
    <Choice
      label={t('aibo.link_area_file_c23655', 'Link area file')}
      value={value?.id ?? 'none'}
      onChange={(key) => {
        const file = files.find((f) => f.id === key)
        onChange(file ? { id: file.id, title: file.title } : undefined)
      }}
      items={[['none', '파일 선택'], ...choices.map((item) => [item.id, item.title] as const)]}
    />
  )
}

export function Attachment({ file, view }: { file: FileRef; view: RecordsViewProps }) {
  const t = useTranslate()
  const source = view.files.find((candidate) => file.id === candidate.id)
  return (
    <Button
      type="button"
      disabled={!source}
      size="xs"
      variant="outline"
      className="max-w-full"
      onClick={() => view.onFile(file.id)}
    >
      <Paperclip />
      <span className="truncate">{file.title}</span>
      {!source && t('aibo.broken_link_cb7044', 'Broken link')}
    </Button>
  )
}

export function Citation({ source, view }: { source: Source; view: RecordsViewProps }) {
  const t = useTranslate()
  return (
    <div className="space-y-1 border-l-2 pl-3">
      <Button
        type="button"
        size="inline"
        variant="link-quiet"
        className="max-w-full"
        onClick={() => view.onOpen(source.kind, source.id)}
      >
        <span className="truncate">{source.title}</span>
        <ArrowUpRight />
      </Button>
      <p className="select-text text-xs whitespace-pre-wrap break-words">{source.quote}</p>
      <p className="text-2xs text-muted-foreground">
        {t('aibo.as_of_c0c101', 'As of {{value0}}', { value0: stamp(source.at) })}
      </p>
    </div>
  )
}

export function Row({
  label,
  meta,
  icon,
  detail,
  onClick,
  current
}: {
  label: string
  meta?: ReactNode
  icon?: ReactNode
  detail?: ReactNode
  onClick: () => void
  current?: boolean
}) {
  return (
    <div
      className={cn('rounded-md', current && 'bg-accent text-accent-foreground')}
      data-current={current}
    >
      <Button
        variant="ghost-inset"
        size="sm"
        onClick={onClick}
        className="h-auto min-h-8 w-full min-w-0 justify-start text-left"
      >
        {icon}
        <span className="min-w-0 flex-1 py-1 font-normal">
          <span className="block truncate">{label}</span>
          {detail && <span className="block truncate text-xs text-muted-foreground">{detail}</span>}
        </span>
        {meta && <span className="max-w-1/2 truncate text-xs text-muted-foreground">{meta}</span>}
      </Button>
    </div>
  )
}

export function Desk({
  list,
  selected,
  onBack,
  children,
  create,
  onCreate
}: {
  list: ReactNode
  selected?: string
  onBack: () => void
  children: ReactNode
  create: string
  onCreate: () => void
}) {
  const t = useTranslate()
  const detail = useId()
  return (
    <div className="@container/desk min-h-0 flex-1">
      <div className="grid h-full min-h-0 grid-cols-1 @2xl/desk:grid-cols-[minmax(15rem,30%)_1fr]">
        <aside
          className={cn(
            'scrollbar-sleek min-w-0 space-y-3 overflow-y-auto p-4 @2xl/desk:border-r',
            selected && 'hidden @2xl/desk:block'
          )}
        >
          <Button
            variant="outline"
            size="sm"
            onClick={onCreate}
            aria-controls={detail}
            className="w-full"
          >
            <Plus />
            {create}
          </Button>
          {list}
        </aside>
        <div
          id={detail}
          className={cn(
            'scrollbar-sleek min-w-0 overflow-y-auto px-4 py-4 @2xl/desk:px-6',
            !selected && 'hidden @2xl/desk:block'
          )}
        >
          <div className="mx-auto max-w-3xl space-y-4">
            <Button
              variant="ghost-muted-inset"
              size="xs"
              onClick={onBack}
              className="@2xl/desk:hidden"
            >
              <ArrowLeft />
              {t('aibo.list_b6071a', 'List')}
            </Button>
            {children}
          </div>
        </div>
      </div>
    </div>
  )
}
