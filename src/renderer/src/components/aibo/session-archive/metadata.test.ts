import { expect, it } from 'vitest'
import {
  archiveTitle,
  isSessionSnapshot,
  matchesSource,
  mergeSessions,
  type SessionSnapshot
} from './metadata'

const row: SessionSnapshot = {
  id: 'tab-a',
  entityId: 'session-a',
  worktreeId: 'repo::/pages',
  instance: 'original-worktree',
  projectId: '["local","pages"]',
  host: 'local',
  kind: 'chat',
  agent: 'codex',
  title: '기획 검토',
  workspaceTitle: '자료 정리',
  createdAt: 100,
  capturedAt: 101
}

it('rejects extra payloads, invalid host references and secrets before storage', () => {
  expect(isSessionSnapshot(JSON.parse(JSON.stringify(row)))).toBe(true)
  expect(isSessionSnapshot({ ...row, messages: [] })).toBe(false)
  expect(isSessionSnapshot({ ...row, host: 'runtime:%' })).toBe(false)
  expect(isSessionSnapshot({ ...row, title: 'password=unwanted' })).toBe(false)
  expect(isSessionSnapshot({ ...row, entityId: 'https://admin:password@example.test' })).toBe(false)
  expect(archiveTitle('password=unwanted', '터미널')).toBe('터미널')
})

it('keeps closed records immutable across reconnections and tab id reuse', () => {
  const stored = [row]
  expect(mergeSessions(stored, [])).toBe(stored)
  expect(mergeSessions(stored, [{ ...row, capturedAt: 300 }])).toBe(stored)
  const replacement = { ...row, instance: 'new-worktree' }
  const otherHost = { ...row, host: 'runtime:sandbox' as const }
  const otherTab = { ...row, entityId: 'session-b' }
  const next = mergeSessions(stored, [replacement, otherHost, otherTab])
  expect(next).toEqual([otherTab, otherHost, replacement, row])
  expect(stored).toEqual([row])
  const renamed = { ...replacement, title: '문서 편집' }
  expect(mergeSessions(next, [renamed])).toEqual([otherTab, otherHost, renamed, row])
})

it('refuses a new worktree instance even when its path matches', () => {
  const link = {
    key: 'key',
    id: row.worktreeId,
    host: row.host,
    project: 'Pages',
    projectId: row.projectId,
    title: 'Moved',
    instance: row.instance
  }
  expect(matchesSource(row, link)).toBe(true)
  expect(matchesSource(row, { ...link, instance: 'recreated' })).toBe(false)
  expect(matchesSource(row, { ...link, host: 'runtime:other' })).toBe(false)
  expect(matchesSource(row, undefined)).toBe(false)
})

it('settles delayed provider identity without erasing an earlier terminal conversation', () => {
  const terminal = { ...row, kind: 'terminal' as const }
  const first = { ...terminal, providerSessionId: 'first' }
  const second = { ...terminal, providerSessionId: 'second' }
  const settled = mergeSessions([terminal], [first])
  expect(settled).toEqual([first])
  expect(mergeSessions(settled, [terminal])).toBe(settled)
  expect(mergeSessions(settled, [second])).toEqual([second, first])
})
