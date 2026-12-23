import { useState } from 'react'
import { FileText, ListTree, Table2, Network } from 'lucide-react'
import { tr } from '@aibo/words'
import { useEvents, useResource } from '../shared'
import type { Link, ReferenceLocation } from './sync'
import type { Binding } from './use-editor'

type Incoming = Link & { locations: ReferenceLocation[] }
type Props = { path: string; project: string; open: Binding['open']; after?: string }
const icons = { block: ListTree, database: Table2, note: Network }
const names = { block: tr('Text'), database: tr('Database'), note: tr('Canvas note') }
function Source({ item, open }: { item: Incoming; open: Props['open'] }) {
  const [count, more] = useState(3)
  function follow(place?: ReferenceLocation) {
    open(item.id, place ? (place.kind === 'note' ? 'edgeless' : 'page') : undefined, place)
  }
  return (
    <div className="dp-origin">
      <button onClick={() => follow(item.locations[0])}>
        <FileText aria-hidden />
        {item.title || tr('Untitled')}
      </button>
      {item.locations.slice(0, count).map((place, i) => {
        const Icon = icons[place.kind]
        return (
          <button className="dp-origin-line" key={place.blockId + ':' + i} onClick={() => follow(place)}>
            <Icon aria-hidden />
            <span>
              <small>{tr('Go to {names}', { names: names[place.kind] })}</small>
              {place.preview && <span>{place.preview}</span>}
              {place.properties?.map((prop, j) => (
                <small key={j}>
                  <b>{prop.name}</b> {prop.value}
                </small>
              ))}
            </span>
          </button>
        )
      })}
      {count < item.locations.length && (
        <button onClick={() => more(count + 10)}>
          {tr('More places · {note}', { note: item.locations.length - count })}
        </button>
      )}
    </div>
  )
}
export function Backlinks({ path, project, open, after }: Props) {
  const [expanded, expand] = useState(false)
  const { data, error, reload } = useResource<{ items: Incoming[]; next?: string }>(
    path + '/backlinks' + (after ? '?after=' + encodeURIComponent(after) : '')
  )
  useEvents((event) => {
    if (event.type === 'board:changed' && event.projectId === project) reload()
  })
  if (error) return <button onClick={reload}>{tr('Look for places again')}</button>
  if (!data) return <small role="status">{tr('Looking for linked places…')}</small>
  return (
    <>
      {data.items.map((item) => (
        <Source key={item.id} item={item} open={open} />
      ))}
      {data.next &&
        (expanded ? (
          <Backlinks key={data.next} path={path} project={project} open={open} after={data.next} />
        ) : (
          <button onClick={() => expand(true)}>{tr('More documents that link here')}</button>
        ))}
    </>
  )
}
