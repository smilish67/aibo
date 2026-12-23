import { AppWindow, Globe, X } from 'lucide-react'
import { tr } from '@aibo/words'
import { Group, useHost, useResource } from './shared'

type Free = { sites: string[]; apps: { id: string; name: string }[] }

/** Which pages and programs Aibo may use without asking first, because the person said so. */
export function HandSites() {
  const { client, root, run } = useHost()
  const list = useResource<Free>(root + '/assistant/hands')
  const { sites = [], apps = [] } = list.data ?? {}
  const free = [
    ...apps.map(({ id, name }) => ({ key: id, name, Icon: AppWindow, less: { app: id } })),
    ...sites.map((site) => ({ key: site, name: site, Icon: Globe, less: { site } }))
  ]
  if (!free.length) return null
  return (
    <Group title={tr('Used without asking')} note={tr('Remove one and Aibo asks again next time.')}>
      {free.map(({ key, name, Icon, less }) => (
        <div className="pc-found" key={key}>
          <Icon />
          <b className="d-truncate">{name}</b>
          <button
            type="button"
            aria-label={tr('Forget {name}', { name })}
            onClick={() =>
              run(async () => {
                await client.request(root + '/assistant/hands', {
                  method: 'DELETE',
                  body: JSON.stringify(less)
                })
                list.reload()
              })
            }
          >
            <X />
          </button>
        </div>
      ))}
    </Group>
  )
}
