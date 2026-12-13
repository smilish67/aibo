import { expect, it } from 'vitest'
import type { WorkspaceLink } from '../area-catalog'
import type { Colleague } from '../colleagues/model'
import { folderContext, folderRequest } from './folder-request'

const person: Colleague = { id: 'a', name: '하루', instructions: '검토', agent: 'codex' }
const area = { id: 'review', binding: 'b', projectId: 'p', instance: 'checkout', archived: false }
const workspace: WorkspaceLink = {
  key: 'b',
  projectId: 'p',
  instance: 'checkout',
  id: 'tree',
  host: 'local',
  title: '편집',
  project: '자막'
}
const target = { profileId: 'profile', area, person, workspace }
const folder = 'C:\\Users\\Example\\AiboCompanions\\unit'
const receipt = { folder, copies: ['batch\\장면 1.srt'] }

it('limits the reviewed paths to one local recipient, checkout and batch without the host home', () => {
  const request = folderRequest(target, receipt)
  if (!request) {
    throw new Error('Missing selected copies')
  }
  const text = folderContext(request, target)
  expect(text).toContain('"AiboCompanions/unit"')
  expect(text).toContain('"batch/장면 1.srt"')
  expect(JSON.stringify(request)).not.toContain('Example')
  expect(text).not.toContain('Example')
  for (const other of [
    { ...target, profileId: 'another' },
    { ...target, area: { ...area, id: 'other' } },
    { ...target, area: { ...area, instance: 'reopened' } },
    { ...target, person: { ...person, id: 'same-name' } },
    { ...target, person: { ...person, chatModel: 'review/v2' } },
    { ...target, person: { ...person, instructions: '공유' } },
    { ...target, workspace: { ...workspace, host: 'runtime:other' as const } }
  ]) {
    expect(folderContext(request, other)).toBeUndefined()
  }
})

it('rejects a copied path that could escape its directory or inject another line', () => {
  for (const path of [
    'A/../out',
    'A\\.. \\bad',
    '/elsewhere',
    'D:\\other',
    'file\nnot-a-file',
    '\\\\server\\share'
  ]) {
    expect(folderRequest(target, { folder, copies: [path] })).toBeUndefined()
  }
  expect(folderRequest(target, { folder: '/home/other', copies: ['a'] })).toBeUndefined()
})
