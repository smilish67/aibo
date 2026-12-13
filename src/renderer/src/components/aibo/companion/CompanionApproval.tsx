import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'

import type { useCompanion } from './useCompanion'

type Session = ReturnType<typeof useCompanion>

export function CompanionApproval({
  token,
  session
}: {
  token: string
  session: Session
}): React.JSX.Element {
  const t = useTranslate()
  const [keep, setKeep] = useState(false)
  const id = useId()
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          session.clearDraft()
          void session.run({ kind: 'dismiss' })
        }
      }}
    >
      <DialogContent size="confirm" surface="security" initialFocus="cancel" scrollable>
        <DialogHeader>
          <DialogTitle>
            {t('aibo.connect_to_amadeus_on_this_cc8f62', 'Connect to Amadeus on this PC?')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'aibo.aibo_will_connect_to_a_1c3f28',
              'Aibo will connect to a running Amadeus server or start the installed server in WSL. It uses your existing account and settings. Messages and attachments may be sent to connected services. Microphone access requires separate permission. You can review HTML generated in chat in Aibo Studio.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-start gap-2">
          <Checkbox id={id} checked={keep} onCheckedChange={(value) => setKeep(value === true)} />
          <label htmlFor={id} className="text-sm leading-4">
            {t(
              'aibo.remember_approval_for_this_version_498e47',
              'Remember approval for this version'
            )}
            <span className="mt-1 block text-xs text-muted-foreground">
              {t(
                'aibo.youll_still_need_to_select_2a7167',
                'You’ll still need to select Connect next time.'
              )}
            </span>
          </label>
        </div>
        <DialogFooter>
          <DialogCancel variant="ghost">{t('aibo.cancel_19b2d1', 'Cancel')}</DialogCancel>
          <Button
            size="sm"
            disabled={session.busy}
            onClick={() => void session.run({ kind: 'approve', token, keep })}
          >
            {t('aibo.connect_52b7ec', 'Connect')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
