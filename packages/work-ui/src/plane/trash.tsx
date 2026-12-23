import { useState } from 'react'
import { History, RefreshCw } from 'lucide-react'
import { tr } from '@aibo/words'
import { Overlay, person, stamp, useData } from '../shared.tsx'
import { usePlane, Alert } from './context.tsx'
import { Created } from './create.tsx'
const kinds = { issues: tr('Issues'), labels: tr('Labels'), cycles: tr('Cycle'), modules: tr('Module') }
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
    <Overlay title={tr('Trash')} close={close}>
      <div className="pl-trash">
        <div className="pl-line">
          <select
            value={projectId}
            aria-label={tr('Project of the trash')}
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
            aria-label={tr('Search the trash')}
            placeholder={tr('Find a deleted item')}
            value={query}
            onChange={(e) => set(e.target.value)}
          />
          <button aria-label={tr('Refresh trash')} onClick={c.reload}>
            <RefreshCw />
          </button>
        </div>
        <Alert />
        {data.error ? (
          <p role="alert">
            {tr("Can't load the trash.")} <button onClick={c.reload}>{tr('Try again')}</button>
          </p>
        ) : !items ? (
          <p role="status">{tr('Loading…')}</p>
        ) : !items.length ? (
          <p role="status">{query.trim() ? tr('Nothing matches.') : tr('The trash is empty.')}</p>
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
                  title={tr('Restore {label}', { label: r.label })}
                >
                  <History />
                  {tr('Restore')}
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
