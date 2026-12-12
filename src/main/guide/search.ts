import { z } from 'zod'
import { parseBotMemoryFacts } from '../../shared/bot-memory-lines'
import { idSchema, type Character } from '../../shared/domain'
import {
  permitted,
  preferences,
  sourceSchema,
  sources,
  targets,
  type Brief,
  type Hit,
  type ResultSet,
  type Source
} from '../../shared/guide'
import { dayOf, between, prettyDay, formatWhen } from '../../shared/schedule'
import { proposedTime, unscheduled } from '../../shared/timeblocks'
import type { TaskBrief } from '../../shared/tasks'
import type { RoomFile } from '../../shared/workroom'
import type { Room } from '../desk'
import { brief, type Store } from '../store'

type QueryService = { invoke: (op: string, data: unknown) => Promise<unknown> }
export type LocalServices = {
  tasks: QueryService
  knowledge: QueryService
  activity: QueryService
  catalog?: (owner: string) => Promise<Entry[]>
}
export type Entry = Pick<Hit, 'id' | 'title' | 'excerpt'>
export const searchSchema = z.strictObject({
  owner: idSchema,
  query: z.string().trim().max(400),
  source: sourceSchema.optional(),
  limit: z.number().int().min(1).max(90).default(40)
})
export const normalize = (text: string) =>
  text.normalize().toLowerCase().replace(/\s+/g, ' ').trim()
export const taskHit = (item: TaskBrief): Hit => ({
  id: item.id,
  source: 'tasks',
  title: item.title,
  excerpt: item.excerpt
})
const fileHit = (file: RoomFile, excerpt: string): Hit => ({
  source: 'files',
  id: file.id,
  title: file.name,
  excerpt,
  file: { id: file.id, kind: file.kind, name: file.name, revision: file.revision }
})
export function summarize(text: string, query: string) {
  const value = text.replace(/\s+/g, ' ').trim()
  const index = normalize(value).indexOf(query)
  return index > 68 ? '…' + brief(value.slice(index - 52), 170) : brief(value, 170)
}

export class WorkIndex {
  constructor(
    readonly store: Store,
    readonly room: Room,
    readonly local: LocalServices
  ) {}
  async entries(
    source: 'knowledge' | 'tasks' | 'activity',
    query: string,
    limit: number,
    summary = false
  ): Promise<Hit[]> {
    const list = (await this.local[source].invoke(
      source + (summary ? ':summary' : ':search'),
      summary ? {} : { query, limit }
    )) as Entry[]
    return list.map(({ id, title, excerpt }) => ({
      id,
      title: brief(title, 160),
      excerpt: summarize(excerpt, normalize(query)),
      source
    }))
  }
  async search(
    who: Character,
    query: string,
    requested?: Source,
    limit = 36,
    signal?: AbortSignal,
    skip?: string
  ): Promise<ResultSet> {
    const s = this.store,
      prefs = preferences(who)
    const term = normalize(query)
    const has = (v: string) => normalize(v).includes(term)
    const warnings: string[] = []
    const allowed = (source: Source) =>
      (!requested || source === requested) && permitted(who, source)
    if (requested && !allowed(requested))
      return { results: [], warnings: [sources[requested] + ' 도구가 꺼져 있어요.'] }
    const categories = new Map<Source, Hit[]>()
    const add = ({ title, excerpt, ...hit }: Hit) => {
      const list = categories.get(hit.source) ?? []
      if (list.length >= limit) return
      const item = {
        ...hit,
        title: brief(title, 160),
        excerpt: prefs.excerpts ? summarize(excerpt, term) : ''
      }
      if (term && normalize(title) === term) list.unshift(item)
      else list.push(item)
      categories.set(hit.source, list)
    }
    if (allowed('locations'))
      for (const link of targets)
        if (has(link.title + ' ' + link.keywords)) {
          add({
            source: 'locations',
            view: link.view,
            id: link.view + (link.tab ? '-' + link.tab : ''),
            tab: link.tab,
            title: link.title,
            excerpt: link.keywords
          })
        }
    if (!term && !requested)
      return { warnings, results: (categories.get('locations') ?? []).slice(0, limit) }
    const zone = s.settings.timezone
    if (allowed('people'))
      for (const p of s.list('characters').reverse()) {
        if (!p.archived && has(p.name + ' ' + p.role))
          add({ source: 'people', id: p.id, title: p.name, excerpt: p.role })
      }
    if (allowed('memory'))
      for (const row of parseBotMemoryFacts(who.memory).reverse()) {
        if (has(row.text))
          add({
            source: 'memory',
            id: String(row.line),
            title: brief(row.text, 80),
            excerpt: row.date ?? who.name,
            owner: who.id
          })
      }
    if (allowed('schedule'))
      for (const e of s.list('events')) {
        if (has(e.title + ' ' + e.day + ' ' + e.notes)) {
          const d = dayOf(Date.now(), zone)
          const next = e.day < d && e.repeat !== 'none' ? between([e], d, d, zone)[0] : undefined
          add({
            source: 'schedule',
            id: e.id,
            title: e.title,
            day: next?.localDay ?? e.day,
            excerpt:
              (next
                ? formatWhen(next, zone)
                : prettyDay(e.day, true) + (e.allDay ? ' 종일' : ' ' + e.time)) +
              ' ' +
              e.notes
          })
        }
      }
    if (allowed('team'))
      for (const j of s.list('jobs', undefined, 300)) {
        // Task status is visible across the desk. Its contents belong to its owner.
        if (j.owner !== who.id) continue
        const step = j.steps.find((x) => has(x.name + ' ' + x.body))
        if (step || has(j.brief))
          add({
            source: 'team',
            id: j.id,
            owner: j.owner,
            title: brief(j.brief, 100),
            excerpt: step ? step.name + ' · ' + step.body : j.steps.map((u) => u.name).join(' · ')
          })
      }
    if (allowed('focus'))
      for (const f of s.list('focus', undefined, 300)) {
        if (has(f.title))
          add({
            source: 'focus',
            id: f.id,
            title: f.title,
            excerpt: prettyDay(dayOf(f.started, zone)) + ' · ' + f.minutes + '분'
          })
      }
    if (allowed('chats')) {
      const people = new Set(
        s
          .list('characters')
          .filter((p) => !p.archived)
          .map((p) => p.id)
      )
      const chats = new Map(
        s
          .list('chats')
          .filter(
            (c) => !c.archived && people.has(c.owner) && (prefs.allChats || c.owner === who.id)
          )
          .map((c) => [c.id, c])
      )
      const found = new Set<string>()
      if (term)
        for (const m of s.findInConversations(term, prefs.allChats ? undefined : who.id)) {
          const chat = chats.get(m.chatId)
          if (!chat || m.id === skip || m.hits?.length) continue
          found.add(chat.id)
          add({
            source: 'chats',
            id: chat.id,
            message: m.id,
            title: chat.title,
            excerpt: m.body,
            owner: chat.owner
          })
        }
      for (const chat of chats.values())
        if (chat.title !== '새 대화' && !found.has(chat.id) && has(chat.title)) {
          if (skip && chat.id === s.find('messages', skip)?.chatId) continue
          add({
            source: 'chats',
            id: chat.id,
            title: chat.title,
            excerpt: prettyDay(dayOf(chat.updated, zone)),
            owner: chat.owner
          })
        }
    }
    for (const source of ['tasks', 'knowledge', 'activity'] as const) {
      if (!allowed(source)) continue
      signal?.throwIfAborted()
      try {
        for (const hit of await this.entries(source, query, limit)) add(hit)
      } catch {
        warnings.push(sources[source] + ' 목록을 확인하지 못했어요.')
      }
    }
    if (allowed('connectors') && this.local.catalog) {
      signal?.throwIfAborted()
      try {
        for (const { id, title, excerpt } of await this.local.catalog(who.id)) {
          if (has(title + ' ' + excerpt)) add({ source: 'connectors', id, title, excerpt })
        }
      } catch {
        warnings.push('허용한 외부 도구 목록을 확인하지 못했어요.')
      }
    }
    if (allowed('files')) {
      signal?.throwIfAborted()
      try {
        if (term && this.room.findText) {
          const found = await this.room.findText(who.id, term, prefs.excerpts, signal)
          for (const { file, excerpt } of found.hits) add(fileHit(file, excerpt))
          if (found.partial)
            warnings.push('보관함 본문은 최근 텍스트 사본 중 최대 320개, 12MB까지 찾았어요.')
        } else {
          for (const f of await this.room.list(who.id))
            if (!f.trashedAt && has(f.name + ' ' + f.group)) add(fileHit(f, f.group))
        }
      } catch {
        warnings.push('이 캐릭터의 보관함을 확인하지 못했어요.')
      }
    }
    signal?.throwIfAborted()
    // Interleave sources so frequent chat hits cannot hide a deadline or a note.
    const ranked = [...categories.values()].sort(
      (a, b) => Number(has(b[0].title)) - Number(has(a[0].title))
    )
    const results: Hit[] = []
    for (let i = 0; results.length < limit && ranked.some((list) => list[i]); i++) {
      for (const list of ranked) if (list[i] && results.length < limit) results.push(list[i])
    }
    return { results, warnings }
  }
  async openTasks(): Promise<TaskBrief[]> {
    return this.local.tasks.invoke('tasks:listBrief', {}) as Promise<TaskBrief[]>
  }
  async brief(who: Character, now: number): Promise<Brief> {
    const prefs = preferences(who)
    const sections = prefs.parts.filter((source) => permitted(who, source))
    const warnings: string[] = []
    const report: Brief = {
      sections,
      warnings,
      tasks: [],
      total: 0,
      overdue: 0,
      notes: [],
      activity: []
    }
    const { timezone: zone, workspace } = this.store.settings
    const today = dayOf(now, zone)
    if (sections.includes('tasks')) {
      try {
        const tasks = await this.openTasks()
        report.total = tasks.length
        if (tasks.length === 500) warnings.push('열린 할 일 중 앞의 500개를 확인했어요.')
        report.overdue = tasks.filter((t) => t.due && t.due < today).length
        const sorted = [...tasks].sort((a, b) => {
          const rank = (t: TaskBrief) =>
            t.due && t.due <= today ? 0 : t.assignee === who.id ? 1 : 2
          return rank(a) - rank(b)
        })
        report.tasks = sorted
          .slice(0, 12)
          .map((t) => ({ ...t, excerpt: prefs.excerpts ? t.excerpt : '' }))
        if (prefs.suggestions && sections.includes('schedule')) {
          const events = this.store.list('events')
          for (const task of unscheduled(sorted, events, zone, now).slice(0, 4)) {
            const suggestion = proposedTime({
              task,
              events,
              zone,
              now,
              owner: who.id,
              plan: workspace.plan
            })
            if (suggestion) {
              report.suggestion = suggestion
              break
            }
          }
        }
      } catch {
        warnings.push('할 일과 작업 시간을 확인하지 못했어요.')
      }
    }
    for (const area of ['knowledge', 'activity'] as const)
      if (sections.includes(area)) {
        try {
          const list = await this.entries(area, '', 5, true)
          report[area === 'activity' ? 'activity' : 'notes'] = prefs.excerpts
            ? list
            : list.map((h) => ({ ...h, excerpt: '' }))
        } catch {
          warnings.push(sources[area] + ' 목록을 읽지 못했어요.')
        }
      }
    return report
  }
}
