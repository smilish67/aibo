import { describe, expect, it } from 'vitest'
import { sameMotion, sampleMotion, type Motion } from './motion'
import { motionPlayer } from './motion-playback'

const neutral = { nod: 0, tilt: 0, turn: 0, smile: 0 }
const nod = { nod: 8, tilt: -4, turn: 12, smile: 64 }
const look = { nod: -8, tilt: 4, turn: -4, smile: 32 }
const first = { ms: 400, ...nod }
const second = { ms: 800, ...look }
const motion: Motion = { name: '작은 인사', steps: [first, second] }
const request = { latestRequest: 'first', requestMotion: motion }
const followUp = { ...request, latestRequest: 'next' }

describe('pinned colleague reactions', () => {
  it('plays once per new request, including a follow-up in the same chat', () => {
    const play = motionPlayer({ requestMotion: motion })
    expect(play(0, { requestMotion: motion }, false)).toBeUndefined()
    expect(play(100, request, false)).toEqual(neutral)
    expect(play(500, { ...request }, false)).toEqual(nod)
    expect(play(1701, request, false)).toBeUndefined()
    expect(play(2000, request, false)).toBeUndefined()
    expect(play(2100, followUp, false)).toEqual(neutral)
    expect(play(2500, followUp, false)).toEqual(nod)
  })

  it('skips the existing receipt when the pinned colleague reopens', () => {
    const play = motionPlayer(request)
    expect(play(100, request, false)).toBeUndefined()
    expect(play(500, followUp, false)).toEqual(neutral)
  })

  it('starts the new reaction immediately when another request arrives mid-motion', () => {
    const play = motionPlayer({})
    expect(play(100, request, false)).toEqual(neutral)
    expect(play(500, request, false)).toEqual(nod)
    expect(play(600, followUp, false)).toEqual(neutral)
    expect(play(1000, followUp, false)).toEqual(nod)
  })

  it('discards requests received while disabled and stops playback when disabled', () => {
    const play = motionPlayer({})
    expect(play(100, { latestRequest: 'first' }, false)).toBeUndefined()
    expect(play(200, request, false)).toBeUndefined()
    expect(play(300, followUp, false)).toEqual(neutral)
    expect(play(400, { latestRequest: 'next' }, false)).toBeUndefined()
    expect(play(500, followUp, false)).toBeUndefined()
  })

  it('stops on reduced motion and skips requests received while it is on', () => {
    const play = motionPlayer({})
    expect(play(0, request, false)).toEqual(neutral)
    expect(play(400, request, true)).toBeUndefined()
    expect(play(500, request, false)).toBeUndefined()
    expect(play(600, followUp, true)).toBeUndefined()
    expect(play(700, followUp, false)).toBeUndefined()
    expect(play(800, { ...request, latestRequest: 'third' }, false)).toEqual(neutral)
  })
})

describe('motion preview', () => {
  it('uses the preview start time and allows a fresh preview of the same motion', () => {
    const play = motionPlayer({})
    const previewMotion = { motion, started: 100 }
    expect(play(500, { previewMotion }, false)).toEqual(nod)
    expect(play(1300, { previewMotion }, false)).toEqual(look)
    expect(play(1800, { previewMotion }, false)).toBeUndefined()
    const again = { previewMotion: { motion, started: 1900 } }
    expect(play(1900, again, false)).toEqual(neutral)
    expect(play(2300, again, false)).toEqual(nod)
  })

  it('cancels a preview without replaying the request it interrupted', () => {
    const play = motionPlayer({})
    expect(play(0, request, false)).toEqual(neutral)
    const previewMotion = { motion, started: 400 }
    expect(play(400, { ...request, previewMotion }, false)).toEqual(neutral)
    expect(play(500, request, false)).toBeUndefined()
    expect(play(600, request, false)).toBeUndefined()
  })

  it('requires another preview action after reduced motion is turned off', () => {
    const play = motionPlayer({})
    const previewMotion = { motion, started: 100 }
    expect(play(100, { previewMotion }, true)).toBeUndefined()
    expect(play(200, { previewMotion }, false)).toBeUndefined()
    expect(play(300, { previewMotion: { motion, started: 300 } }, false)).toEqual(neutral)
  })
})

it('eases through the poses and returns to rest once after the final step', () => {
  expect(sampleMotion(motion, 0)).toEqual(neutral)
  expect(sampleMotion(motion, 100)).toEqual({ nod: 1.25, tilt: -0.625, turn: 1.875, smile: 10 })
  expect(sampleMotion(motion, 400)).toEqual(nod)
  expect(sampleMotion(motion, 800)).toEqual({ nod: 0, tilt: 0, turn: 4, smile: 48 })
  expect(sampleMotion(motion, 1200)).toEqual(look)
  expect(sampleMotion(motion, 1300)).toEqual({ nod: -6.75, tilt: 3.375, turn: -3.375, smile: 27 })
  expect(sampleMotion(motion, 1600)).toEqual(neutral)
  expect(sampleMotion(motion, 1601)).toBeUndefined()
})

it('recognizes an unchanged copy and detects edits to the name, order or individual steps', () => {
  expect(sameMotion(undefined, undefined)).toBe(true)
  expect(sameMotion(motion, undefined)).toBe(false)
  expect(sameMotion(motion, structuredClone(motion))).toBe(true)
  expect(sameMotion(motion, { ...motion, name: '다른 인사' })).toBe(false)
  expect(sameMotion(motion, { ...motion, steps: [first] })).toBe(false)
  expect(sameMotion(motion, { ...motion, steps: [second, first] })).toBe(false)
  for (const edit of [{ ms: 700 }, { nod: 1 }, { tilt: 1 }, { turn: 1 }, { smile: 30 }]) {
    const changed = { ...motion, steps: [first, { ...second, ...edit }] }
    expect(sameMotion(motion, changed)).toBe(false)
  }
})
