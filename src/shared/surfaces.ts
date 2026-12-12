/** Data shared by the trusted workspace and the surface broker. No OS handles cross IPC. */
export interface SurfaceSession {
  id: string
  windowsAvailable: boolean
}

export interface WindowChoice {
  id: string
  app: string
  title: string
  /** An informational row only. A repeated title has no readable target. */
  ambiguous?: true
}

export type SurfaceAction = 'link' | 'search' | 'click' | 'replace'

export interface SurfaceControl {
  key: string
  action: SurfaceAction
  label: string
  /** Display only. The broker resolves keys against its own immutable snapshot. */
  destination?: string
}

export interface SurfaceView {
  version: string
  kind: 'web' | 'window'
  title: string
  source: string
  text: string
  controls: SurfaceControl[]
  partial: boolean
  capturedAt: number
  redirect?: boolean
  canGoBack?: boolean
}

export interface SurfacePreview {
  token: string
  expiresAt: number
  operation: 'visit' | 'inspect' | 'refresh' | SurfaceAction
  label: string
  destination: string
  value?: string
  before?: string
}

export interface SurfaceReceipt {
  view: SurfaceView | null
  verified: boolean
  notice: string
}

export const SURFACE_LIMITS = {
  webText: 14000,
  webControls: 60,
  url: 1500,
  search: 180,
  document: 3000,
  approvalMs: 60_000
} as const

/** Saving is a separate, explicit user action. Never append controls or live capabilities. */
export function surfaceCitation(view: SurfaceView, excerpt = view.text): string {
  const selection = excerpt.trim()
  if (!selection || !view.text.includes(selection) || view.redirect) {
    throw new Error('화면에서 인용할 본문을 선택해 주세요.')
  }
  const context = view.kind === 'window' ? 'Windows 창' : '공개 웹 문서'
  // Keep source text inert in Markdown readers that allow embedded images or HTML.
  const plain = (value: string) => value.replace(/[\\[\]<>]/g, '\\$&')
  return [
    context + ' · ' + plain(view.title.replace(/\s+/g, ' ')),
    '출처  ' + view.source,
    '확인 시각  ' + new Date(view.capturedAt).toISOString(),
    view.partial || selection !== view.text ? '일부만 인용했습니다.' : '',
    '',
    ...selection.split(/\r?\n/).map((line) => '> ' + plain(line))
  ].join('\n')
}
