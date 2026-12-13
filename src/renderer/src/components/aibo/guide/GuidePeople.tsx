import { useState } from 'react'
import { ArrowUpRight, UserRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import type { Area } from '../area-store'
import { rankDestinations, type GuideMatch } from './match'
import type { Colleague } from '../colleagues/model'

export type Destination = { key: string; area: Area; person: Colleague; match: GuideMatch }

export function destinationLabel(area: Area, workspace?: string): string {
  const path = area.project === area.title ? area.title : [area.project, area.title].join(' / ')
  return workspace && workspace !== area.title && workspace !== area.project
    ? [path, workspace].join(' · ')
    : path
}

export function destinationKey(area: Area, person: Colleague): string {
  return JSON.stringify([
    area.id,
    area.binding,
    area.instance,
    area.title,
    area.project,
    person.id,
    person.name,
    person.agent,
    person.chatModel,
    person.instructions
  ])
}

export function rankedPeople(text: string, areas: Area[]): Destination[] {
  const entries = areas.flatMap((area) =>
    area.archived
      ? []
      : area.people.map((person) => ({
          key: destinationKey(area, person),
          name: person.name,
          area: area.title,
          project: area.project,
          instructions: person.instructions,
          owner: area,
          person
        }))
  )
  const map = new Map(entries.map((entry) => [entry.key, entry]))
  return rankDestinations(text, entries).flatMap((match) => {
    const entry = map.get(match.key)
    return entry ? [{ key: entry.key, match, area: entry.owner, person: entry.person }] : []
  })
}

export function GuidePeople({
  people,
  choose
}: {
  people: Destination[]
  choose: (key: string) => void
}) {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(5)
  const rows = people.filter(({ person, area }) =>
    [person.name, area.project, area.title, structuredAgentLabel(person.agent)]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  )
  const label = t('aibo.guide_pick', 'Choose a colleague')
  const search = t('aibo.guide_search', 'Find by name, project or area')
  const reasons = {
    role: t('aibo.guide_role', 'Role matches'),
    name: t('aibo.guide_name', 'Name matches'),
    area: t('aibo.guide_area', 'Area matches'),
    other: ''
  }
  return (
    <section className="min-w-0 space-y-1" aria-label={label}>
      <h3 className="text-xs font-medium text-muted-foreground">{label}</h3>
      {people.length > 5 && (
        <Input
          type="search"
          placeholder={search}
          aria-label={search}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {rows.slice(0, limit).map(({ key, person, area, match }) => (
        <Button
          key={key}
          type="button"
          variant="ghost-inset"
          className="h-auto w-full justify-start text-left"
          onClick={() => choose(key)}
        >
          <UserRound className="text-muted-foreground" />
          <span className="flex flex-1 flex-col min-w-0">
            <span className="truncate font-medium">
              {person.name} ·{' '}
              {t('aibo.guide_brain_label', 'Brain {{agent}}', {
                agent: structuredAgentLabel(person.agent)
              })}
            </span>
            <span className="truncate text-xs text-muted-foreground font-normal">
              {destinationLabel(area)}
            </span>
          </span>
          {match.suggested && (
            <span className="text-xs text-muted-foreground">{reasons[match.reason]}</span>
          )}
          <ArrowUpRight />
        </Button>
      ))}
      {!rows.length && (
        <p className="py-2 text-xs text-muted-foreground">
          {t('aibo.guide_none', 'No matching colleagues.')}
        </p>
      )}
      {rows.length > limit && (
        <Button type="button" size="sm" variant="ghost-muted" onClick={() => setLimit(limit + 20)}>
          {t('aibo.inbox_more', 'Show more')}
        </Button>
      )}
    </section>
  )
}
