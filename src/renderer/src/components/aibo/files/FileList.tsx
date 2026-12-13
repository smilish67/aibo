import {
  AudioLines,
  File as FileIcon,
  FileText,
  Film,
  Image as ImageIcon,
  type LucideIcon
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { formatBytes } from '../../../../../shared/text/format-bytes'
import type { AreaFile } from './file-library'

const fileIcons: Record<AreaFile['kind'], LucideIcon> = {
  audio: AudioLines,
  video: Film,
  image: ImageIcon,
  pdf: FileText,
  text: FileText,
  binary: FileIcon
}

type FileListProps = {
  files: AreaFile[]
  active?: AreaFile
  compact: boolean
  checked: string[]
  compare: boolean
  locked: boolean
  query: string
  onQuery: (query: string) => void
  onSelect: (file: AreaFile, checked: boolean) => void
  onOpen: (id: string) => void
}

export function FileList({
  files,
  active,
  compact,
  checked,
  compare,
  locked,
  query,
  onQuery,
  onSelect,
  onOpen
}: FileListProps): React.JSX.Element {
  const t = useTranslate()
  const search = query.trim().normalize().toLowerCase()
  const results = search
    ? files.filter((file) => file.title.normalize().toLowerCase().includes(search))
    : files
  const hasPair = files.filter((file) => file.kind === 'audio').length >= 2

  return (
    <>
      {(!compact || files.length > 5 || query) && (
        <Input
          type="search"
          density="compact"
          aria-label={t('aibo.search_by_file_name_f32b9f', 'Search by file name')}
          placeholder={t('aibo.search_by_file_name_f32b9f', 'Search by file name')}
          value={query}
          onChange={(event) => onQuery(event.target.value)}
        />
      )}
      <ul
        className={cn(
          'scrollbar-sleek min-w-0 overflow-y-auto',
          compact ? 'max-h-40' : 'max-h-56 @2xl/files:max-h-[55vh]'
        )}
      >
        {results.map((file) => {
          const Icon = fileIcons[file.kind] ?? FileIcon
          const current = compare ? checked.includes(file.id) : active?.id === file.id
          return (
            <li
              key={file.id}
              data-current={current}
              className="flex min-w-0 items-center gap-1 rounded-md pl-1 data-[current=true]:bg-accent data-[current=true]:text-accent-foreground"
            >
              <Checkbox
                aria-label={t('aibo.select_6aa3de', 'Select {{value0}}', {
                  value0: file.title
                })}
                checked={checked.includes(file.id)}
                disabled={locked}
                onCheckedChange={(value) => onSelect(file, value === true)}
              />
              <Button
                type="button"
                size="menu"
                variant="ghost-inset"
                disabled={locked}
                aria-current={current ? 'true' : undefined}
                className="min-w-0 flex-1 justify-start text-left"
                onClick={() => onOpen(file.id)}
              >
                <Icon className="size-3.5 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{file.title}</span>
                <span className="shrink-0 font-normal text-muted-foreground tabular-nums">
                  {formatBytes(file.size)}
                </span>
              </Button>
            </li>
          )
        })}
      </ul>
      {!results.length && (
        <p className="text-xs text-muted-foreground">
          {t('aibo.no_results_found_300d3c', 'No results found.')}
        </p>
      )}
      {hasPair && !compare && (
        <p className="text-xs text-muted-foreground">
          {t(
            'aibo.select_two_audio_files_to_0d18d1',
            'Select two audio files to switch between them as you listen.'
          )}
        </p>
      )}
    </>
  )
}
