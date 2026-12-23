import type { DragEvent } from 'react'
import type { Tab } from '@aibo/protocol'
import type { WindowKind } from '@aibo/canvas-bridge'
import { filePath } from './source-file'
import { localReview } from './shared'

/** A part of the app that someone wants on the canvas. */
export type Carried =
  | { window: 'session'; refId: string }
  | { window: 'page'; refId: string; url: string; title: string }
  | { window: 'file'; path: string }
export type Place = { x: number; y: number; width?: number; height?: number }
/** How large each is when it comes out, in board units. Core uses the same for Aibo. */
export const sizes: Record<WindowKind, { width: number; height: number }> = {
  session: { width: 640, height: 420 },
  page: { width: 768, height: 546 },
  file: { width: 560, height: 480 }
}

/** What a tab would show there. The board itself and its own cards are there already. */
export function ofTab(tab: Tab): Carried | undefined {
  if (!localReview) return
  if (tab.kind === 'terminal') return { window: 'session', refId: tab.id }
  if (tab.kind === 'web' && tab.url)
    return { window: 'page', refId: tab.id, url: tab.url, title: tab.title }
  const path = tab.kind === 'file' && filePath(tab.url)
  if (path) return { window: 'file', path }
}

// While something is on its way a page can only read the type of it. So the type says what it
// is and which project it belongs to.
const prefix = 'application/x-aibo-'
export function carry(e: DragEvent, project: string, what: Carried | undefined) {
  if (what) e.dataTransfer.setData(prefix + what.window + '+' + project, JSON.stringify(what))
}
export function carried(e: DragEvent, project: string) {
  return (['session', 'page', 'file'] as const).find((kind) =>
    e.dataTransfer.types.includes(prefix + kind + '+' + project)
  )
}
export function dropped(e: DragEvent, project: string): Carried | undefined {
  const kind = carried(e, project)
  return kind && JSON.parse(e.dataTransfer.getData(prefix + kind + '+' + project))
}
