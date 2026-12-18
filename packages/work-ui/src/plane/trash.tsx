import { useState } from 'react'
import { History, RefreshCw } from 'lucide-react'
import { Overlay, person, stamp, useData } from '../shared.tsx'
import { usePlane, Alert } from './context.tsx'
import { Created } from './create.tsx'
const kinds = { issues: '이슈', labels: '라벨', cycles: '사이클', modules: '모듈' }
type Entry = {
  id: string
  projectId: string
  targetId: string
  kind: keyof typeof kinds
  label: string
  actorId: string
  deletedAt: string
}

export function Trash({ projectId }: { projectId: string }) {
  const c = usePlane()
  const [query, set] = useState('')
  const data = useData<Entry[]>(c.client, c.path + '/projects/' + projectId + '/trash', c.version)
  const items = data.data?.filter(
    (row) =>
      row.projectId === projectId &&
      (kinds[row.kind] + ' ' + row.label).toLowerCase().includes(query.trim().toLowerCase())
  )
  function close() {
    c.setError('')
    c.setTrashProject(undefined)
  }
  return (
    <Overlay title="휴지통" close={close}>
      <div className="pl-trash">
        <div className="pl-line">
          <select
            value={projectId}
            aria-label="휴지통 프로젝트"
            onChange={(e) => {
              c.setError('')
              set('')
              c.setTrashProject(e.target.value)
            }}
          >
            {c.catalog.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <input
            type="search"
            aria-label="휴지통 검색"
            placeholder="삭제한 항목 찾기"
            value={query}
            onChange={(e) => set(e.target.value)}
          />
          <button aria-label="휴지통 새로 고침" onClick={c.reload}>
            <RefreshCw />
          </button>
        </div>
        <Alert />
        {data.error ? (
          <p role="alert">
            휴지통을 불러올 수 없습니다. <button onClick={c.reload}>다시 시도</button>
          </p>
        ) : !items ? (
          <p role="status">불러오는 중…</p>
        ) : !items.length ? (
          <p role="status">{query.trim() ? '일치하는 항목이 없습니다.' : '휴지통이 비어 있습니다.'}</p>
        ) : (
          <ul>
            {items.map((r) => (
              <li key={r.id}>
                <div>
                  <strong>{r.label}</strong>
                  <small>
                    {kinds[r.kind]} · {person(c.catalog.people, r.actorId)} · {stamp(r.deletedAt)}
                  </small>
                </div>
                <button
                  disabled={c.moving.has(r.id)}
                  onClick={() => void c.restore(projectId, r.id)}
                  title={r.label + ' 복원'}
                >
                  <History />
                  복원
                </button>
              </li>
            ))}
          </ul>
        )}
        <Created />
      </div>
    </Overlay>
  )
}
