import { lazy, Suspense, useEffect } from 'react'
import { MessagesSquare } from 'lucide-react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { useAreas } from '../area-store'
import { beginGuide, offerRequest, useGuide } from './entry'

const GuideRequest = lazy(() => import('./GuideRequest'))

export function GuideButton() {
  const t = useTranslate()
  const profile = useAreas((s) => s.profileId)
  const count = useGuide((s) => (s.profileId === profile ? s.drafts.length : 0))
  return (
    <Button
      variant="ghost"
      size="sm"
      className="min-w-0 w-full justify-start"
      disabled={!profile}
      onClick={() => profile && beginGuide(profile)}
    >
      <MessagesSquare />
      <span className="truncate">{t('aibo.guide_open', 'Ask Aibo')}</span>
      {count > 0 && <span className="ml-auto text-xs tabular-nums">{count}</span>}
    </Button>
  )
}

export function GuideHost() {
  const t = useTranslate()
  const stored = useAreas((s) => (s.ready ? s.profileId : undefined))
  const profile = useAppStore((s) =>
    s.activeOrcaProfileId === stored && !s.orcaProfileSwitching ? stored : undefined
  )
  const active = useGuide((s) => (s.profileId === profile ? s.active : undefined))
  useEffect(() => {
    useGuide.setState({ profileId: profile, active: undefined, drafts: [], pending: false })
  }, [profile])
  useEffect(() => {
    if (!profile) {
      return
    }
    return window.aiboWorkspace?.onHandoff?.((text) => {
      const id = offerRequest(profile, text.replace(/^\/aibo +/i, ''))
      if (!id) {
        return
      }
      if (id === 'full') {
        toast.error(
          t('aibo.guide_queue_full', 'Review your pending requests before adding another.')
        )
        return
      }
      toast(t('aibo.guide_incoming', 'Amadeus has a request for you to review.'), {
        action: {
          label: t('aibo.guide_review', 'Review request'),
          onClick: () => beginGuide(profile, id)
        }
      })
    })
  }, [profile, t])
  if (!profile || !active) {
    return null
  }
  return (
    <Suspense fallback={null}>
      <GuideRequest key={active} id={active} profile={profile} />
    </Suspense>
  )
}
