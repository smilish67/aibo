import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readLink } from '../src/links.ts'

test('resolve deep links only within the authenticated workspace', () => {
  const link = (s: string) => readLink(new URLSearchParams(s), 'home')
  assert.equal(link('callback=1'), undefined)
  assert.deepEqual(link('workspace=home&issue=23'), { kind: 'issue', id: '23' })
  assert.deepEqual(link('thread=a%3Ax'), { kind: 'thread', id: 'a:x' })
  assert.deepEqual(link('workspace=home&document=A&project=1&mode=edgeless'), {
    kind: 'document',
    projectId: '1',
    id: 'A',
    mode: 'edgeless'
  })
  for (const s of [
    'workspace=other&issue=23',
    'issue=../',
    'thread=',
    'document=abc',
    'issue=23&thread=45',
    'thread=1&thread=2',
    'thread=x&workspace=home&workspace=id'
  ]) {
    assert.deepEqual(link(s), { kind: 'invalid' })
  }
})
