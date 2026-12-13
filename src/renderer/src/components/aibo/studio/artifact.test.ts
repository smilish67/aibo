// @vitest-environment happy-dom
import { it, expect } from 'vitest'
import { artifactAttachKey, artifactGuest } from '../../../../../shared/aibo/artifact-guest'
import { isArtifact, projectContext, saveVersion, scopeId } from './artifact'
import { encodeTemplate, decodeTemplate } from './templates'
import {
  decodeAccess,
  readAccess,
  updateAccess,
  readState,
  writeState,
  retireVersions
} from './artifact-access'

it('only admits the app URL from its own memory partition and changes identity on rollback', () => {
  const first = saveVersion(undefined, '자료', '<p>v1</p>')
  const next = saveVersion(first, '자료', '<p>v2</p>')
  const restored = saveVersion(next, '자료', first.versions[0].html)
  const scope = scopeId('one', first)
  const guest = artifactGuest(scope)
  expect(artifactAttachKey(guest.partition, guest.url)).toEqual(scope.slice(0, 16))
  for (const different of [
    scopeId('two', first),
    scopeId('one', next),
    scopeId('one', restored),
    scopeId('one', { ...first, versions: [{ ...first.versions[0], html: 'edited' }] })
  ]) {
    expect(artifactAttachKey(guest.partition, artifactGuest(different).url)).toBeUndefined()
  }
  expect(artifactAttachKey(`persist:${guest.partition}`, guest.url)).toBeUndefined()
  expect(artifactAttachKey(guest.partition, `${guest.url}?extra`)).toBeUndefined()
  expect(isArtifact({ ...first, versions: [] })).toBe(false)
  expect(isArtifact({ ...first, versions: [first.versions[0], first.versions[0]] })).toBe(false)
  expect(isArtifact(restored)).toBe(true)
})

it('sends only approved kinds, title and opaque handle, never the host path or additional fields', () => {
  const secret = { id: '/private/path', title: '열기', body: 'secret' }
  const input = { files: [secret], sessions: [secret], tickets: [], calendar: [], arcadia: [] }
  const { data, records } = projectContext(input, ['files'], 'area-1')
  expect(data.sessions).toEqual([])
  expect(data.files).toEqual([{ id: expect.stringMatching(/^[a-f0-9]{64}$/), title: '열기' }])
  expect(records.get(data.files[0].id)).toEqual({ kind: 'files', item: secret })
  expect(projectContext(input, ['files'], 'area-2').records.has(data.files[0].id)).toBe(false)
  expect(projectContext(input, [], 'area-1').records.size).toBe(0)
  expect(decodeAccess('files,__proto__')).toBeNull()
})

it('template exchange omits source history, app identity, grant state and runtime data', () => {
  const source = {
    title: '보이스',
    html: '<b>녹음</b>',
    grants: ['files'],
    id: 'secret',
    versions: [],
    data: 'secret'
  }
  const exported = encodeTemplate(source)
  expect(JSON.parse(exported)).toEqual({
    format: 'aibo-app-v1',
    title: '보이스',
    html: '<b>녹음</b>'
  })
  expect(decodeTemplate(exported, 'app.aibo.json')).toEqual({
    title: '보이스',
    html: '<b>녹음</b>'
  })
  expect(() => decodeTemplate('{"format":"unknown"}', 'app.aibo.json')).toThrow()
})

it('revocation and version retirement discard cached inputs and never transfer grants', () => {
  const original = saveVersion(undefined, '홈', '<p>1</p>')
  const scope = scopeId('one', original)
  updateAccess(scope, ['files', 'sessions'])
  writeState(scope, '"private"')
  updateAccess(scope, ['sessions'])
  expect(readState(scope)).toBeNull()
  writeState(scope, '"session input"')
  let current = original
  for (let i = 2; i <= 13; i++) {
    const next = saveVersion(current, '홈', `<p>${i}</p>`)
    retireVersions('one', current, next)
    expect(readAccess(scopeId('one', next))).toBeNull()
    current = next
  }
  expect(current.versions).toHaveLength(12)
  expect(readAccess(scope)).toBeNull()
  expect(readState(scope)).toBeNull()
})
