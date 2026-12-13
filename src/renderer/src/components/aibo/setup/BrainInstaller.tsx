// @protected-copy scope=file
import { useState } from 'react'
import { ChevronRight, Copy } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useTranslate } from '@/i18n/use-translate'
import type { BrainProposal } from '../../../../../shared/aibo/brain-proposal'

const example = JSON.stringify({
  format: 'aibo.brain',
  version: 1,
  id: 'org.example.review',
  name: 'Review',
  protocol: 'acp-stdio'
} satisfies BrainProposal)

export function BrainInstaller() {
  const t = useTranslate()
  const [copying, setCopying] = useState(false)
  const instructions = [
    t(
      'aibo.installer_check',
      'Prepare an external brain proposal for Aibo. Confirm the requested program is installed locally and supports ACP v1 over stdio with no arguments. If anything is unclear, stop and ask me first.'
    ),
    t(
      'aibo.installer_limits',
      'Do not install, run or register the program. Never approve prompts, change permissions or access credentials.'
    ),
    t(
      'aibo.installer_folder',
      'Use the home folder of the account running Aibo on this PC. Verify it first from WSL, SSH or a container. For Aibo on Windows, use the Windows home folder. Create one regular file matching .aibo/brain-proposals/*.aibo-brain.json there. Never use links or overwrite files.'
    ),
    t(
      'aibo.installer_format',
      'Use exactly these five JSON fields once each, in UTF-8 without BOM, up to 4,096 bytes. Replace the fictional id and name with unique values for this program.'
    ),
    example,
    t(
      'aibo.installer_id',
      'Use a stable id of up to 128 characters with at least two dot-separated parts. Each part must match [a-z][a-z0-9]*(?:-[a-z0-9]+)* in full, fit in 63 characters and avoid constructor and prototype.'
    ),
    t(
      'aibo.installer_finish',
      'Use a visible, single-line name of 1–80 characters with no surrounding spaces. Keep commands, paths and credentials out of the file. Tell me separately where to select the local executable (.exe on Windows) and give me its SHA-256.'
    )
  ].join('\n\n')

  async function copy() {
    setCopying(true)
    try {
      await (window.api?.ui?.writeClipboardText
        ? window.api.ui.writeClipboardText(instructions)
        : navigator.clipboard.writeText(instructions))
      toast.success(t('aibo.installer_copied', 'Instructions copied'))
    } catch {
      toast.error(
        t(
          'aibo.installer_failed',
          'Could not copy the instructions. Select the text and copy it manually.'
        )
      )
    }
    setCopying(false)
  }

  return (
    <Collapsible>
      <h3 className="border-t">
        <CollapsibleTrigger type="button" variant="row">
          <span className="flex items-center gap-2">
            <ChevronRight
              aria-hidden
              className="size-4 shrink-0 group-data-[state=open]:rotate-90"
            />
            {t('aibo.installer_title', 'Instructions for the installation agent')}
          </span>
        </CollapsibleTrigger>
      </h3>
      <CollapsibleContent>
        <div className="space-y-2">
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              'aibo.installer_hint',
              'Review the text and paste it into a trusted agent yourself. Copying sends nothing and grants no permissions.'
            )}
          </p>
          <pre className="scrollbar-sleek max-h-64 overflow-y-auto rounded-md border bg-background p-3 text-xs leading-relaxed whitespace-pre-wrap text-foreground select-text wrap-anywhere">
            {instructions}
          </pre>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={copying}
            onClick={() => void copy()}
          >
            <Copy aria-hidden />
            {t('aibo.installer_copy', 'Copy instructions')}
          </Button>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
