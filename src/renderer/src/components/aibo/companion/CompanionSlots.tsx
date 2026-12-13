import { useLayoutEffect, useRef } from 'react'
import { create } from 'zustand'
import { useTranslate } from '@/i18n/use-translate'
import { useCatalog } from '../area-catalog'
import { areaRoute } from '../area-navigation'

export const amadeusFocus = 'installed-amadeus'
type Slots = { sidebar?: HTMLDivElement; studio?: { areaId: string; node: HTMLDivElement } }
export const useCompanionSlots = create<Slots>(() => ({}))

export function CompanionDock() {
  const t = useTranslate()
  const mount = useRef<HTMLDivElement>(null)
  const inStudio = useCompanionSlots((s) => !!s.studio)
  useLayoutEffect(() => {
    const sidebar = mount.current
    if (!sidebar) {
      return
    }
    useCompanionSlots.setState({ sidebar })
    return () => {
      if (useCompanionSlots.getState().sidebar === sidebar) {
        useCompanionSlots.setState({ sidebar: undefined })
      }
    }
  }, [])
  return (
    <>
      <div ref={mount} />
      {inStudio && (
        <span className="px-2 text-xs text-muted-foreground">
          {t('aibo.performer_at_studio', 'Amadeus is in Character studio')}
        </span>
      )}
    </>
  )
}

export function StudioSlot({ areaId }: { areaId: string }) {
  const t = useTranslate()
  const mount = useRef<HTMLDivElement>(null)
  const { currentTab } = useCatalog()
  const route = areaRoute(currentTab?.contentType === 'aibo' ? currentTab.entityId : undefined)
  const active = route?.kind === 'characters' && route.areaId === areaId
  useLayoutEffect(() => {
    const node = mount.current
    if (!active || !node) {
      return
    }
    const studio = { areaId, node }
    useCompanionSlots.setState({ studio })
    return () => {
      if (useCompanionSlots.getState().studio === studio) {
        useCompanionSlots.setState({ studio: undefined })
      }
    }
  }, [active, areaId])
  return (
    <>
      <div ref={mount} />
      {!active && (
        <p className="text-sm text-muted-foreground">
          {t('aibo.performer_select_pane', 'Select this pane to bring Amadeus here.')}
        </p>
      )}
    </>
  )
}
