import { useRef, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  AudioLines,
  Check,
  CheckSquare,
  House,
  PencilLine,
  Play,
  Plus,
  Search,
  Upload
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { saveVersion, type Artifact, type ArtifactStudioProps } from './artifact'
import { builtIns, decodeTemplate, maxTemplateBytes, type AppTemplate } from './templates'
import { useTranslate } from '@/i18n/use-translate'
export type Draft = AppTemplate & {
  id?: string
  selected?: string
  base?: string
  preview?: Artifact
}
const icons = [AudioLines, Search, CheckSquare]

function TemplatePreview({ index }: { index: number }): React.JSX.Element {
  const wave = [
    6, 10, 18, 14, 8, 12, 22, 18, 8, 4, 6, 16, 14, 8, 12, 16, 8, 6, 4, 10, 18, 12, 6, 10, 6
  ]
  return (
    <span
      aria-hidden
      className="mb-2 flex h-24 w-full items-center justify-center overflow-hidden rounded-md border bg-muted/50 px-5"
    >
      {index === 0 ? (
        <span className="flex w-full max-w-48 items-center gap-3 text-muted-foreground">
          <Play className="size-4" />
          <span className="grid grow gap-2">
            {[wave, wave.toReversed()].map((bars, i) => (
              <span key={i} className="flex h-6 items-center justify-between gap-0.5">
                {bars.map((height, j) => (
                  <span
                    key={j}
                    className="flex-1 rounded-full bg-foreground/50"
                    style={{ height }}
                  />
                ))}
              </span>
            ))}
          </span>
        </span>
      ) : (
        <span className="grid w-full max-w-44 gap-2 rounded-md border bg-card p-3 shadow-xs">
          {index === 1 && (
            <span className="flex h-5 items-center gap-2 rounded-sm border px-1.5">
              <Search className="size-3 text-muted-foreground" />
              <span className="h-1 w-1/2 rounded-full bg-foreground/30" />
            </span>
          )}
          {[0, 1, 2].map((i) => (
            <span className="flex items-center gap-2" key={i}>
              {index === 2 && (
                <span className="flex size-3 items-center justify-center rounded-sm border">
                  {i < 2 && <Check className="size-3" />}
                </span>
              )}
              <span
                className="h-1 rounded-full bg-foreground/30"
                style={{ width: ['65%', '45%', '75%'][i] }}
              />
            </span>
          ))}
        </span>
      )}
    </span>
  )
}

const emptyCode =
  '<!doctype html>\n<html lang="ko">\n<head><meta charset="utf-8"></head>\n<body>\n  <h1>내 앱</h1>\n</body>\n</html>'

export function versionLabel(time: number): string {
  return new Date(time).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })
}

function editApp(app: Artifact): Draft {
  const version = app.versions[0]
  return {
    id: app.id,
    title: app.title,
    html: version.html,
    selected: version.id,
    base: version.id
  }
}

async function readTemplate(file: File): Promise<AppTemplate> {
  if (file.size > maxTemplateBytes) {
    throw new Error('oversize')
  }
  return decodeTemplate(await file.text(), file.name)
}

export function AppLibrary({
  onRequest,
  onOpen,
  onHome,
  apps,
  offer,
  change
}: Pick<ArtifactStudioProps, 'onRequest' | 'onOpen' | 'onHome' | 'apps'> & {
  offer: ReactNode
  change: (draft: Draft) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [error, setError] = useState('')
  const [request, setRequest] = useState('')

  const input = useRef<HTMLInputElement>(null)

  const importFile = async (file: File): Promise<void> => {
    try {
      change(await readTemplate(file))
    } catch {
      setError('HTML 파일이나 아이보 앱 템플릿을 선택하세요. 코드는 최대 512 KiB입니다.')
    }
  }

  return (
    <div className="@container/studio scrollbar-sleek min-h-0 flex-1 overflow-auto">
      {offer}
      <div className="mx-auto grid max-w-5xl gap-7 px-4 py-6 @lg/studio:px-8 @3xl/studio:py-10">
        <section className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-xl font-semibold">{t('aibo.app_studio_aa8817', 'App Studio')}</h1>
            <div className="flex flex-wrap items-center gap-1">
              <input
                ref={input}
                className="hidden"
                type="file"
                accept=".html,.htm,.json"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) {
                    void importFile(file)
                  }
                }}
              />
              <Button variant="ghost" size="toolbar" onClick={() => input.current?.click()}>
                <Upload />
                {t('aibo.import_7cf2b3', 'Import app')}
              </Button>
              <Button
                variant="outline"
                size="toolbar"
                onClick={() =>
                  change({ title: t('aibo.new_app_c14e0c', 'New app'), html: emptyCode })
                }
              >
                <Plus />
                {t('aibo.build_from_scratch_0faa23', 'Build from scratch')}
              </Button>
            </div>
          </div>
          <div className="rounded-xl border bg-card p-3 text-card-foreground shadow-xs focus-within:border-ring">
            <Textarea
              variant="composite"
              aria-label={t(
                'aibo.describe_the_app_you_want_08ce9e',
                'Describe the app you want the agent to build'
              )}
              placeholder={t(
                'aibo.let_me_search_sessions_and_6e9491',
                'Let me search sessions and tickets in one place and click a result to open it.'
              )}
              rows={3}
              value={request}
              onChange={(event) => setRequest(event.target.value)}
            />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {t(
                  'aibo.review_your_request_in_the_af4acf',
                  'Review your request in the session before sending it.'
                )}
              </span>
              <Button
                size="sm"
                disabled={!request.trim()}
                onClick={() => onRequest(request.trim())}
              >
                {t('aibo.ask_an_agent_7ccfec', 'Ask an agent')}
                <ArrowUpRight />
              </Button>
            </div>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </section>
        {apps.length > 0 && (
          <section>
            <h2 className="mb-2 text-sm font-semibold">
              {t('aibo.apps_in_this_area_68a73a', 'Apps in this area')}
            </h2>
            <div className="divide-y border-y">
              {apps.map((app) => (
                <div key={app.id} className="flex flex-wrap items-center gap-1 py-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-auto min-w-24 flex-1 justify-start"
                    onClick={() => onOpen(app.id)}
                  >
                    <span className="grid min-w-0 gap-1 text-left">
                      <span className="truncate">{app.title}</span>
                      <span className="truncate text-xs font-normal text-muted-foreground">
                        {versionLabel(app.versions[0].createdAt)}
                      </span>
                    </span>
                  </Button>
                  <Button variant="ghost" size="toolbar" onClick={() => change(editApp(app))}>
                    <PencilLine />
                    {t('aibo.edit_d482e1', 'Edit')}
                  </Button>
                  <Button variant="outline" size="toolbar" onClick={() => onHome(app.id)}>
                    <House />
                    {t('aibo.set_as_home_4d270f', 'Set as home')}
                  </Button>
                </div>
              ))}
            </div>
          </section>
        )}
        <section>
          <h2 className="mb-3 text-sm font-semibold">
            {t('aibo.start_from_a_template_e5bf35', 'Start from a template')}
          </h2>
          <div className="grid gap-3 @2xl/studio:grid-cols-3">
            {builtIns().map((entry, index) => {
              const Icon = icons[index]
              return (
                <Button
                  key={entry.title}
                  variant="outline"
                  size="sm"
                  className="h-full min-w-0 flex-col items-start justify-start text-left whitespace-normal"
                  onClick={() =>
                    change({ ...entry, preview: saveVersion(undefined, entry.title, entry.html) })
                  }
                >
                  <span className="grid w-full gap-1.5 py-3">
                    <TemplatePreview index={index} />
                    <span className="flex items-center gap-2">
                      <Icon className="size-4 text-muted-foreground" />
                      {entry.title}
                    </span>
                    <span className="text-xs leading-5 font-normal text-muted-foreground">
                      {entry.detail}
                    </span>
                  </span>
                </Button>
              )
            })}
          </div>
        </section>
      </div>
    </div>
  )
}

export function generatedApp(html: string): Draft {
  return {
    title:
      html
        .match(/<title>\s*([^<>]+)\s*<\/title>/i)?.[1]
        .trim()
        .slice(0, 100) || '새 앱',
    html
  }
}
