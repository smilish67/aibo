import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  AppManifest,
  CharacterManifest,
  ClientEvent,
  VoiceFrame,
  ServerEvent,
  TabSpace,
  challengeTtlMs,
  backoffMs,
  indexLimit
} from '../src/index.ts'

const doc = readFileSync(new URL('../../../docs/AIBO-HANDOVER-SPEC.md', import.meta.url), 'utf8')
const [character, frame, app] = [...doc.matchAll(/^```\n(\{\n[\s\S]*?\n\})\s*```/gm)].map((m) =>
  JSON.parse(m[1]!)
)
test('§5–7 examples validate as written in the handover', () => {
  assert.deepEqual(CharacterManifest.parse(character), character)
  assert.deepEqual(VoiceFrame.parse(frame), frame)
  assert.deepEqual(AppManifest.parse(app), app)
  assert.equal(challengeTtlMs, 120000)
  assert.deepEqual(backoffMs, [1000, 2000, 5000, 10000])
  assert.deepEqual(indexLimit, { lines: 200, bytes: 25000 })
})
test('host has one first board, no diff tab or stranded active tab', () => {
  const board = { id: 'b', kind: 'board', title: '보드' }
  const file = { id: 'f', kind: 'file', title: '제안서', viewChanges: true }
  const valid = { projectId: 'p', tabs: [board, file], activeTabId: 'f' }
  assert(TabSpace.safeParse(valid).success)
  for (const tabs of [
    [file, board],
    [board, board],
    [board, { ...file, kind: 'diff' }],
    [board],
    [board, { ...file, id: 'b' }]
  ]) {
    assert(!TabSpace.safeParse({ ...valid, tabs }).success)
  }
})
test('client cannot publish server events, 2FA codes or raw frames', () => {
  const event = { type: 'aibo:spotlight', projectId: 'p', tabId: 'board', durationMs: 2500 }
  assert(ServerEvent.safeParse(event).success)
  assert(!ClientEvent.safeParse(event).success)
  assert(!ClientEvent.safeParse(frame).success)
  assert(!ServerEvent.safeParse({ ...frame, rms: 1.2 }).success)
  assert(!ServerEvent.safeParse({ ...frame, video: 'jpeg' }).success)
  assert(!ClientEvent.safeParse({ type: 'ws:ping', code: '123456' }).success)
  assert(
    ClientEvent.safeParse({ type: 'canvas:ask_amadeus', projectId: 'p', blockIds: ['b1', 'b2'] }).success
  )
})
test('unsafe executable paths, cross-mount models and unknown actions fail validation', () => {
  for (const entrypoint of ['../../run.js', './../run.ts', '/bin/sh', './run.ts && sh'])
    assert(!AppManifest.safeParse({ ...app, entrypoint }).success)
  assert(!AppManifest.safeParse({ ...app, mcpTools: app.mcpTools.slice(0, 1) }).success)
  assert(!CharacterManifest.safeParse({ ...character, handle: 'another' }).success)
  assert(
    !CharacterManifest.safeParse({
      ...character,
      live2d: { ...character.live2d, modelJsonPath: '/data/characters/amadeus/../secret.json' }
    }).success
  )
})
