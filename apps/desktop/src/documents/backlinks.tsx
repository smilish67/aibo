import { useState } from 'react'
import { FileText, ListTree, Table2, Network } from 'lucide-react'
import { useEvents, useResource } from '../shared'
import type { Link, ReferenceLocation } from './sync'
import type { Binding } from './use-editor'

type Incoming = Link & { locations: ReferenceLocation[] }
type Props = { path: string; project: string; open: Binding['open']; after?: string }
const icons = { block: ListTree, database: Table2, note: Network }
const names = { block: '본문', database: '데이터베이스', note: '캔버스 노트' }
function Source({ item, open }: { item: Incoming; open: Props['open'] }) {
  const [count, more] = useState(3)
  function follow(place?: ReferenceLocation) {
    open(item.id, place ? (place.kind === 'note' ? 'edgeless' : 'page') : undefined, place)
  }
  return (
    <div className="dp-origin">
      <button onClick={() => follow(item.locations[0])}>
        <FileText aria-hidden />
        {item.title || '제목 없음'}
      </button>
      {item.locations.slice(0, count).map((place, i) => {
        const Icon = icons[place.kind]
        return (
          <button className="dp-origin-line" key={place.blockId + ':' + i} onClick={() => follow(place)}>
            <Icon aria-hidden />
            <span>
              <small>{names[place.kind]}로 이동</small>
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
          연결 위치 더 보기 · {item.locations.length - count}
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
  if (error) return <button onClick={reload}>연결 위치 다시 불러오기</button>
  if (!data) return <small role="status">연결 위치를 찾는 중…</small>
  return (
    <>
      {data.items.map((item) => (
        <Source key={item.id} item={item} open={open} />
      ))}
      {data.next &&
        (expanded ? (
          <Backlinks key={data.next} path={path} project={project} open={open} after={data.next} />
        ) : (
          <button onClick={() => expand(true)}>가리키는 문서 더 보기</button>
        ))}
    </>
  )
}
