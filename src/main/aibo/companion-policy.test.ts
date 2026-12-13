import { expect, it } from 'vitest'
import { companionHtml, restingFace } from '../../shared/aibo/companion'
import {
  allowResource,
  allowedSource,
  canSendToCompanion,
  parseAction,
  parseFace
} from './companion-policy'

it('separates local performer assets from links that require a user decision', () => {
  const origin = 'http://127.0.0.1:8765'
  expect(allowResource(origin, 'http://127.0.0.1:8765/app.js')).toBe(true)
  expect(allowResource(origin, 'blob:http://127.0.0.1:8765/id')).toBe(true)
  expect(allowedSource('https://docs.google.com/document/d/example')).toBe(
    'https://docs.google.com/document/d/example'
  )
  expect(allowResource(origin, 'https://docs.google.com/document/d/example')).toBe(false)
  for (const url of [
    'file:///tmp/file',
    'javascript:alert(1)',
    'https://docs.google.com.example.org',
    'https://someone@docs.google.com/',
    'blob:http://127.0.0.1:8766/id',
    'http://127.0.0.1:18769/api/run',
    'http://127.0.0.1:8765@example.org/app.js'
  ]) {
    expect(allowResource(origin, url)).toBe(false)
    expect(allowedSource(url)).toBeUndefined()
  }
})

it('never admits guest-only, submit or malformed approval requests from the host UI', () => {
  expect(parseAction({ kind: 'draft', text: 'first\nsecond', submit: true })).toEqual({
    kind: 'draft',
    text: 'first\nsecond'
  })
  expect(parseAction({ kind: 'layout', placement: 'floating' })).toBeUndefined()
  expect(parseAction({ kind: 'submit' })).toBeUndefined()
  expect(parseAction({ kind: 'approve', token: 'a'.repeat(36), keep: 'false' })).toBeUndefined()
  expect(parseAction({ kind: 'draft', text: 'x'.repeat(3001) })).toBeUndefined()
})

it('passes only complete generated documents to Studio, without interpreting markup', () => {
  const html = '<!doctype html><html><body><h1>검토</h1></body></html>'
  expect(companionHtml(html)).toBe(html)
  expect(companionHtml(`준비했어요.\r\n~~~html\r\n${html}\r\n~~~\r\n`)).toBe(html)
  expect(companionHtml('~~~html\n<button>버튼</button>\n~~~')).toBeUndefined()
  expect(companionHtml(`~~~html\n${html}\n`)).toBeUndefined()
  expect(companionHtml('<html><body>incomplete')).toBeUndefined()
  expect(companionHtml(`<html>${'가'.repeat(180000)}</html>`)).toBeUndefined()
})

it('accepts only named local gestures and never forwards selectors or other actions', () => {
  const action = { kind: 'previewGesture', gesture: 'doubleNod' }
  expect(parseAction({ ...action, selector: '#call', url: 'https://example.org' })).toEqual(action)
  for (const gesture of [null, ['nod'], {}, '__proto__', 'voice', 'nod"] , #call', 'wave ']) {
    expect(parseAction({ ...action, gesture })).toBeUndefined()
  }
})

it('rechecks model, availability, current activity and connection on a stale preview request', () => {
  const face = { ...restingFace, kind: 'vrm', gestures: ['wave', 'wave', 'wink', 'nod', 'voice'] }
  const vrm = parseFace(face)!
  expect(vrm.gestures).toEqual(['nod', 'wave'])
  expect(parseFace({ ...face, kind: 'live2d' })?.gestures).toEqual(['nod', 'wink'])
  const state = { phase: 'connected', panel: true, face: vrm } as const
  const wave = { kind: 'previewGesture', gesture: 'wave' } as const
  expect(canSendToCompanion(state, wave)).toBe(true)
  expect(canSendToCompanion(state, { ...wave, gesture: 'explain' })).toBe(false)
  expect(canSendToCompanion({ ...state, phase: 'closing' }, wave)).toBe(false)
  expect(canSendToCompanion({ ...state, panel: false }, wave)).toBe(false)
  for (const updated of [
    { ...vrm, calling: true },
    { ...vrm, kind: 'live2d' },
    { ...vrm, kind: 'unavailable' },
    { ...vrm, activity: 'ready' },
    { ...vrm, activity: 'thinking' },
    { ...vrm, activity: 'speaking' },
    { ...vrm, gestures: undefined },
    { ...vrm, gestures: Array.from({ length: 100 }, () => 'wave') },
    { ...vrm, gestures: 'wave' }
  ]) {
    const current = parseFace(updated)!
    expect(current.gestures ?? []).not.toContain('wave')
    expect(canSendToCompanion({ ...state, face: current }, wave)).toBe(false)
  }
  expect(canSendToCompanion({ ...state, face: { ...vrm, activity: 'speaking' } }, wave)).toBe(false)
})
