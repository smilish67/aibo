import { useState } from 'react'
import { Copy, Download } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Note } from './model'
import type { NoteLink } from './note-links'
import { noteMarkdown } from './note-markdown'

function download(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 20000)
}

export function MarkdownExport({ notes, link }: { notes: Note[]; link: NoteLink }) {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(false)
  const file = expanded && noteMarkdown(notes, link.noteId, link.version)
  const failed = t(
    'aibo.md_failed',
    'Could not copy the text. Select and copy the preview manually.'
  )
  async function copy(text: string) {
    try {
      await (window.api?.ui?.writeClipboardText
        ? window.api.ui.writeClipboardText(text)
        : navigator.clipboard.writeText(text))
      toast.success(t('aibo.md_copied', 'Markdown copied'))
    } catch {
      toast.error(failed)
    }
  }
  return (
    <section className="space-y-3 border-t pt-4">
      <Button
        variant="outline"
        size="sm"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <Download />
        {t('aibo.md_export', 'Export this version as Markdown')}
      </Button>
      {expanded &&
        (file ? (
          <>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'aibo.md_scope',
                'Only the displayed version is exported. Check the preview before sharing. Export referenced versions separately into the same folder to use the links.'
              )}
            </p>
            <div className="rounded-md border bg-background">
              <h3 className="border-b p-2 text-xs font-medium [overflow-wrap:anywhere]">
                {file.filename}
              </h3>
              <pre className="scrollbar-sleek max-h-64 overflow-y-auto whitespace-pre-wrap p-3 text-xs leading-relaxed select-text [overflow-wrap:anywhere]">
                {file.text}
              </pre>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => download(file.text, file.filename)}>
                <Download />
                {t('aibo.md_save', 'Save .md file')}
              </Button>
              <Button variant="outline" size="sm" onClick={() => void copy(file.text)}>
                <Copy />
                {t('aibo.md_copy', 'Copy Markdown')}
              </Button>
            </div>
          </>
        ) : (
          <p role="status" className="text-sm">
            {t('aibo.md_missing', 'Could not prepare the selected version for export.')}
          </p>
        ))}
    </section>
  )
}
