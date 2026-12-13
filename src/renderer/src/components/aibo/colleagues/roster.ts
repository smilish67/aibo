import type { Area } from '../area-schema'
import type { Colleague } from './model'

export function samePerson(a: Colleague | undefined, b: Colleague): boolean {
  return !!a && a.chatModel === b.chatModel && sameIdentity(a, b)
}

function sameIdentity(a: Colleague, b: Colleague): boolean {
  return (
    a.id === b.id && a.name === b.name && a.instructions === b.instructions && a.agent === b.agent
  )
}

export function savePeople(
  area: Pick<
    Area,
    | 'people'
    | 'dispatches'
    | 'companionId'
    | 'folderRules'
    | 'recordHints'
    | 'preferences'
    | 'missingBrains'
    | 'externalBrains'
  >,
  people: Colleague[]
): Partial<Area> {
  const ids = Map.groupBy(people, (p) => p.id)
  const previous = Map.groupBy(area.people, (p) => p.id)
  const missing = new Set(area.missingBrains?.map(({ person }) => person.id))
  const retained = (id: string) => ids.has(id) || missing.has(id)
  function unchanged(id: string): boolean {
    if (missing.has(id) && !ids.has(id) && !previous.has(id)) {
      return true
    }
    const before = previous.get(id)
    const after = ids.get(id)
    return before?.length === 1 && after?.length === 1 && sameIdentity(before[0], after[0])
  }
  const hints = area.recordHints
  return {
    people,
    preferences: area.preferences?.filter((rule) => unchanged(rule.personId)),
    recordHints: hints && {
      ...hints,
      hidden: hints.hidden.filter((item) => retained(item.personId))
    },
    folderRules: area.folderRules?.filter((rule) => retained(rule.personId)),
    externalBrains: area.externalBrains?.filter((item) => retained(item.personId)),
    ...(area.companionId && !retained(area.companionId) ? { companionId: undefined } : {}),
    dispatches: area.dispatches.map((row) =>
      !row.personId || unchanged(row.personId) ? row : { ...row, personId: undefined }
    )
  }
}
