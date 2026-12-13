import { sampleMotion, type Motion } from './motion'

export type MotionPreview = { motion: Motion; started: number }
export type MotionInput = {
  requestMotion?: Motion
  latestRequest?: string
  previewMotion?: MotionPreview
}

// A reopened tab starts with its existing request, without replaying an old action.
export function motionPlayer(initial: MotionInput) {
  let request = initial.latestRequest
  let preview: MotionPreview | undefined
  let playing: MotionPreview | undefined

  return (now: number, current: MotionInput, reduced: boolean) => {
    const { requestMotion, latestRequest, previewMotion } = current
    const previewChanged = preview !== previewMotion
    if (reduced) {
      playing = undefined
    } else if (previewChanged) {
      playing = previewMotion
    } else if (!previewMotion && latestRequest && latestRequest !== request && requestMotion) {
      playing = { motion: requestMotion, started: now }
    } else if (playing && !previewMotion && playing.motion !== requestMotion) {
      playing = undefined
    }
    preview = previewMotion
    request = latestRequest
    if (!playing) {
      return
    }
    const step = sampleMotion(playing.motion, Math.max(0, now - playing.started))
    if (!step) {
      playing = undefined
    }
    return step
  }
}
