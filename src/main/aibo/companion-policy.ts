import {
  activityNames,
  companionGestures,
  companionTabs,
  maxDraftLength,
  supportsGesture,
  type CompanionAction,
  type CompanionState,
  type FaceState,
  type GuestAction,
  type Viewport
} from '../../shared/aibo/companion'

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function includes<T extends string>(choices: readonly T[], value: unknown): value is T {
  return choices.some((choice) => choice === value)
}

export function parseAction(value: unknown): CompanionAction | undefined {
  if (!isRecord(value)) {
    return
  }
  const { kind, tab, token, text, keep, placement } = value
  if (
    includes(
      [
        'status',
        'open',
        'disconnect',
        'forget',
        'dismiss',
        'restore',
        'voice',
        'sound',
        'stop',
        'files',
        'collapse',
        'compose'
      ] as const,
      kind
    )
  ) {
    return { kind }
  }
  if (
    kind === 'approve' &&
    typeof token === 'string' &&
    token.length === 36 &&
    typeof keep === 'boolean'
  ) {
    return { kind, token, keep }
  }
  if (kind === 'auto' && typeof keep === 'boolean') {
    return { kind, keep }
  }
  if (kind === 'place' && (placement === 'attached' || placement === 'floating')) {
    return { kind, placement }
  }
  if (kind === 'tab' && includes(companionTabs, tab)) {
    return { kind, tab }
  }
  if (kind === 'previewGesture' && includes(companionGestures, value.gesture)) {
    return { kind, gesture: value.gesture }
  }
  if (
    kind === 'draft' &&
    typeof text === 'string' &&
    text.trim() &&
    text.length <= maxDraftLength
  ) {
    return { kind, text }
  }
  return undefined
}

export function parseFace(value: unknown): FaceState | undefined {
  if (!isRecord(value)) {
    return
  }
  const { kind, activity, calling, tab, hasReply, htmlRevision, hasDraft, sound } = value
  if (
    includes(['pending', 'live2d', 'vrm', 'unavailable'] as const, kind) &&
    includes(activityNames, activity) &&
    (tab === null || includes(companionTabs, tab)) &&
    typeof calling === 'boolean' &&
    typeof hasReply === 'boolean' &&
    typeof hasDraft === 'boolean' &&
    typeof sound === 'boolean' &&
    typeof htmlRevision === 'number' &&
    Number.isSafeInteger(htmlRevision) &&
    htmlRevision >= 0
  ) {
    const face: FaceState = {
      kind,
      activity,
      calling,
      tab,
      hasReply,
      htmlRevision,
      hasDraft,
      sound
    }
    // Retain busy/unsupported state even when the optional repertoire is malformed.
    const ids = value.gestures
    if (ids !== undefined) {
      face.gestures =
        Array.isArray(ids) && ids.length <= companionGestures.length
          ? companionGestures.filter((id) => ids.includes(id) && supportsGesture(face, id))
          : []
    }
    return face
  }
  return undefined
}

export function canSendToCompanion(
  state: Pick<CompanionState, 'phase' | 'panel' | 'face'>,
  action: CompanionAction
): action is Extract<CompanionAction, GuestAction> {
  if (state.phase !== 'connected') {
    return false
  }
  if (action.kind !== 'previewGesture') {
    return includes(
      ['collapse', 'compose', 'draft', 'files', 'sound', 'stop', 'tab', 'voice'],
      action.kind
    )
  }
  return (
    state.panel &&
    supportsGesture(state.face, action.gesture) &&
    state.face.gestures?.includes(action.gesture) === true
  )
}

export function validatedBounds(value: unknown): Viewport | null {
  if (!isRecord(value)) {
    return null
  }
  const { x, y, width, height } = value
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    ![x, y, width, height].every(Number.isFinite) ||
    width < 1 ||
    height < 1
  ) {
    return null
  }
  return { x, y, width, height }
}

// The isolated companion can only occupy its own well, below the title bar.
export function attachedBounds(
  rect: Viewport | null,
  frame: Viewport,
  zoom: number
): Viewport | null {
  if (!rect || !Number.isFinite(zoom) || zoom <= 0) {
    return null
  }
  const x = Math.max(0, Math.round(rect.x * zoom))
  const y = Math.max(30, Math.round(rect.y * zoom))
  const width = Math.min(frame.width, Math.round((rect.x + rect.width) * zoom)) - x
  const height = Math.min(frame.height, Math.round((rect.y + rect.height) * zoom)) - y
  if (width < 120 || height < 90 || width > Math.ceil(600 * zoom)) {
    return null
  }
  return { x, y, width, height }
}

export function floatingBounds(work: Viewport, scale: number, last?: Viewport): Viewport {
  const size = Math.min(scale, work.width / 360, work.height / 540)
  const width = Math.floor(360 * size)
  const height = Math.floor(540 * size)
  const right = work.x + work.width
  const bottom = work.y + work.height
  const x = Math.min(
    right - width,
    Math.max(work.x, (last ? last.x + last.width : right - 16) - width)
  )
  const y = Math.min(
    bottom - height,
    Math.max(work.y, (last ? last.y + last.height : bottom - 12) - height)
  )
  return { x, y, width, height }
}

export function allowedSource(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048 || !URL.canParse(value)) {
    return
  }
  const url = new URL(value)
  if (url.username || url.password || !['https:', 'http:'].includes(url.protocol)) {
    return
  }
  if (
    ['https://drive.google.com', 'https://docs.google.com', 'https://calendar.google.com'].includes(
      url.origin
    ) ||
    (url.origin === 'https://mail.google.com' && url.pathname.startsWith('/mail/')) ||
    ['http://127.0.0.1:18769/', 'http://127.0.0.1:18768/'].includes(url.href)
  ) {
    return url.href
  }
  return undefined
}

export function allowResource(origin: string, value: string): boolean {
  if (!URL.canParse(value)) {
    return false
  }
  const url = new URL(value)
  return (
    url.protocol === 'data:' ||
    (url.origin === origin &&
      (url.protocol === 'blob:' || (url.protocol === 'http:' && !url.username && !url.password)))
  )
}
