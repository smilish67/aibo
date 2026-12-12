import { z } from 'zod'
import type { Context, Reply } from '../assistant'
import { command, when } from '../assistant'
import type { Room } from '../desk'
import { brief, type Store } from '../store'
import {
  WorkIndex,
  normalize,
  searchSchema,
  taskHit,
  type Entry,
  type LocalServices
} from './search'
import {
  preferences,
  sources,
  targets,
  actionSchema,
  toolNames,
  type Intent,
  type Hit,
  type Source,
  type Brief
} from '../../shared/guide'
import {
  idSchema,
  type Message,
  type Character,
  type Proposal,
  type View
} from '../../shared/domain'
import { dayOf, between, prettyDay, shift, weekStart } from '../../shared/schedule'
import { proposedTime } from '../../shared/timeblocks'
import type { TaskBrief, TaskDestination } from '../../shared/tasks'
import type { ActivityInput } from '../../shared/activity'

export interface Services extends LocalServices {
  deadlines?: (day: string) => { today: number; late: number }
  record?: (data: ActivityInput) => void
}
const noAccess = (what: string): Reply => ({
  body: what + ' 도구가 꺼져 있어요. 비서 설정에서 이 캐릭터가 쓸 수 있는 도구를 정할 수 있어요.',
  proposal: { action: 'navigate', view: 'settings', tab: 'guide' }
})
const dateToken =
  /(?:이번\s*주\s*|다음\s*주\s*)?[월화수목금토일]요일|오늘|내일|모레|\d{4}-\d\d-\d\d|(?:\d{4}년\s*)?\d{1,2}월\s*\d{1,2}일|\d{1,3}일\s*(?:후|뒤)/
const trim = (s: string) => s.replace(/^(?:[:：]\s*)?|[.!?~\s]+$/g, '').trim()
const navigation = (view: View, body: string, tab?: string): Reply => ({
  body,
  proposal: { action: 'navigate', view, tab }
})
const labelList: Record<string, Source> = {
  도구: 'connectors',
  대화: 'chats',
  티켓: 'tasks',
  할일: 'tasks',
  일정: 'schedule',
  활동: 'activity',
  기록: 'activity',
  서재: 'knowledge',
  지식: 'knowledge',
  파일: 'files',
  보관함: 'files',
  협업: 'team',
  캐릭터: 'people',
  기억: 'memory',
  집중: 'focus',
  설정: 'locations'
}
const direct: Record<string, Intent['tool']> = {
  오늘: 'today',
  브리핑: 'today',
  하루: 'today',
  찾기: 'search',
  검색: 'search',
  찾아: 'search',
  할일: 'task',
  티켓: 'task',
  완료: 'complete',
  지식: 'knowledge',
  서재: 'knowledge',
  도구: 'tools',
  빈시간: 'slot',
  시간잡기: 'slot',
  열기: 'go',
  이동: 'go'
}
const phrases: [RegExp, Intent['tool']][] = [
  [
    /^(?:오늘|지금)\s*(?:내가\s*)?(?:뭐부터|무엇부터|뭘|어떤\s*일|뭐를|뭐)\s*(?:하면|하는|해야|하|할|하지|해|있).{0,14}$/,
    'today'
  ],
  [
    /^(?:오늘(?:의)?\s*|하루\s*)?(?:브리핑|할\s*일(?:과|하고|이랑|,)\s*일정|일정(?:과|하고|이랑|,)\s*할\s*일|아침\s*정리|남은\s*일)(?:을|를)?\s*(?:정리|보여|알려|확인|해)?.{0,8}$/,
    'today'
  ],
  [
    /^(?:할\s*일|티켓)(?:에|로)?\s+(.+?)\s*(?:을|를)?\s*(?:추가|저장|등록|적어|넣어|만들어)(?:해)?\s*(?:줘요?|주세요|줄래|두자)?$/s,
    'task'
  ],
  [/^(?:할\s*일|티켓)\s*[:：]\s*(.+)$/s, 'task'],
  [
    /^(.+?)\s*(?:을|를)?\s*(?:할\s*일|티켓)(?:로|으로|에)?\s*(?:등록|추가|저장|넣어|만들어|적어|기록)(?:해)?\s*(?:줘요?|주세요|줘봐|줄래|두자)?$/s,
    'task'
  ],
  [
    /^(?:할\s*일|티켓)\s+(.+?)\s*(?:을|를)?\s*완료(?:로|했어|해|처리)?(?:\s*해)?\s*(?:줘|주세요)?$/s,
    'complete'
  ],
  [
    /^(.+?)\s*(?:을|를)?\s*(?:서재|지식\s*서재)(?:에|로)\s*(?:남겨|저장|기록|넣어|적어)(?:\s*해)?\s*(?:줘|주세요)?$/s,
    'knowledge'
  ],
  [/^(?:빈\s*시간|비는\s*시간)\s*(?:찾아|알려|잡아|추천해)?\s*(?:줘요?|주세요)?$/, 'slot'],
  [
    /^(.+?)\s*(?:할|에\s*쓸)?\s*시간(?:을)?\s*(?:찾아|비워|추천해)\s*(?:줘요?|주세요|줄래)?$/,
    'slot'
  ],
  [
    /^(?:아이보(?:에서)?\s+|작업실에서\s+)?(.+?)\s*(?:을|를)?\s*(?:찾아|검색해)\s*(?:줘요?|주세요|줄래|봐|볼래)?$/,
    'search'
  ],
  [/^(.{1,32}?)\s*(?:화면|창)?\s*(?:을|를)?\s*열어\s*(?:줘요?|주세요|줄래)?$/, 'go']
]
function resolve(text: string, who: Character) {
  const cmd = text.match(/^\/([^\s:：]+)\s*[:：]?\s*([\s\S]*)$/)
  if (cmd)
    return Object.hasOwn(direct, cmd[1]) ? { tool: direct[cmd[1]], text: cmd[2].trim() } : undefined
  if (
    text.length > 2000 ||
    !preferences(who).native ||
    /(@\S|https?:\/\/|브라우저|메모장|웹에서|인터넷에서|구글에서|네이버에서)/.test(text)
  )
    return
  const clean = trim(text).replace(/[ \t]+/g, ' ')
  for (const [expr, tool] of phrases) {
    const match = clean.match(expr)
    if (match) {
      const input = match[1]?.trim() ?? ''
      if (tool === 'go' && !targetFor(input)) return
      return { tool, text: input }
    }
  }
}
function targetFor(text: string) {
  const key = normalize(text).replace(/\s/g, '')
  if (!key) return
  return (
    targets.find((t) => normalize(t.title).replace(/\s/g, '') === key) ??
    targets.find((t) => t.keywords.split(' ').includes(key))
  )
}
function dated(input: string, ctx: Context) {
  const match = input.match(dateToken)
  if (!match) return { day: undefined, title: input.trim() }
  const date = match[0],
    at = match.index!
  let prefix = input.slice(0, at).trimEnd()
  const rest = input.slice(at + date.length)
  const ending = rest.match(/^\s*(?:까지(?:로)?|마감(?:으로)?|에)(?=\s|$)/)?.[0]
  if (ending && prefix) prefix = prefix.replace(/[을를]$/, '')
  const body = rest.slice(ending?.length ?? 0).trimStart()
  return {
    day: when(date, ctx.now, ctx.settings.timezone),
    title: [prefix, body].filter(Boolean).join(' ')
  }
}
export function detectModelAction(raw: string) {
  const match = raw.trim().match(/^\[aibo\][ \t]*([^\r\n]{1,6000})$/)
  if (!match) return
  try {
    const intent = actionSchema.parse(JSON.parse(match[1]))
    return { intent }
  } catch {
    return
  }
}

export class Guide extends WorkIndex {
  private active?: AbortController
  constructor(
    store: Store,
    room: Room,
    readonly services: Services
  ) {
    super(store, room, services)
  }
  close() {
    this.active?.abort()
  }
  async invoke(op: string, input: unknown) {
    const { owner } = z.object({ owner: idSchema }).parse(input)
    const s = this.store
    const who = s.profile(owner)
    if (owner !== s.active) throw Error('현재 캐릭터의 작업실에서 다시 확인해 주세요.')
    let result
    if (op === 'guide:search') {
      const { query, source, limit } = searchSchema.parse(input)
      this.active?.abort()
      const controller = (this.active = new AbortController())
      result = await this.search(who, query, source, limit, controller.signal)
    } else if (op === 'guide:today') result = await this.brief(who, Date.now())
    else throw Error('먼저 비서 도구를 선택해 주세요.')
    if (s.active !== owner || s.profile(owner).rev !== who.rev)
      throw Error('캐릭터가 바뀌었어요. 다시 확인해 주세요.')
    return result
  }
  async localReply(
    input: string,
    ctx: Context,
    signal: AbortSignal,
    skip: string
  ): Promise<Reply | undefined> {
    const text = input.trim()
    if (!text || ctx.files.length) return
    const nlp = preferences(ctx.who).native && text.length <= 2000
    if (
      /^\/(?:활동|진행)(?:\s|$)/.test(text) ||
      (nlp &&
        /^(?:지난\s*활동|진행\s*상황|활동\s*기록|맡긴\s*일)\s*(?:보여|알려|확인)?.{0,5}$/.test(
          text
        ))
    ) {
      return this.find(
        'activity',
        text.startsWith('/') ? text.replace(/^\/\S+\s*/, '') : '',
        ctx,
        signal,
        skip
      )
    }
    if (/^\/설정(?:\s|$)/.test(text)) {
      const term = text.slice(3).trim()
      return term
        ? this.find('locations', term, ctx, signal, skip)
        : navigation('settings', '어떤 일을 맡길지와 검색 범위를 정할 수 있어요.', 'guide')
    }
    if (
      nlp &&
      /^(?:(?:오늘|이번\s*주|남은|미완료)\s*)?(?:할\s*일|티켓)(?:들)?(?:을|이|은)?\s*(?:목록\s*)?(?:(?:보여|정리해|알려|뭐|확인|조회|남았|있나|있어)(?:해|있어|야|남았어|있지|있나|가)?\s*(?:줘요?|주세요|줄래|요|어|지)?)?[.?!~\s]*$/.test(
        text
      )
    ) {
      return this.redact(ctx.who, await this.tasks(ctx, text))
    }
    if (
      nlp &&
      /^(?:할\s*일|티켓)\s*(?:추가|등록|만들기)(?:해\s*(?:줘|주세요))?[.!?~\s]*$/.test(text)
    ) {
      return ctx.who.tools.includes('tasks')
        ? navigation('tasks', '할 일 제목과 마감을 채워 주세요.', 'new')
        : noAccess('할 일')
    }
    if (nlp && /^(?:내\s*)?(?:지식\s*)?서재(?:에서|에)\s*.+(?:찾아|검색해)/.test(text)) {
      return this.find(
        'knowledge',
        trim(
          text.replace(/^.*?서재(?:에서|에)\s*/, '').replace(/(?:을|를)?\s*(?:찾아|검색해).*$/, '')
        ),
        ctx,
        signal,
        skip
      )
    }
    const intent = resolve(text, ctx.who)
    if (!intent) return
    return this.answer(intent, ctx, signal, skip)
  }
  private async tasks(ctx: Context, question = ''): Promise<Reply> {
    if (!ctx.who.tools.includes('tasks')) return noAccess('할 일')
    const today = dayOf(ctx.now, ctx.settings.timezone)
    const all = await this.openTasks()
    const last = /오늘/.test(question)
      ? today
      : /이번\s*주/.test(question)
        ? shift(weekStart(today, ctx.settings.firstDay), 6)
        : undefined
    const tasks = last ? all.filter((t) => t.due && t.due <= last) : all
    const heading = last ? prettyDay(last) + '까지 마감인 ' : '열려 있는 '
    return {
      body: tasks.length
        ? heading + '할 일이 ' + tasks.length + '개 있어요.'
        : '열린 할 일 중 ' + (last ? '이 기간에 마감인 항목이' : '남아 있는 항목이') + ' 없어요.',
      hits: tasks.slice(0, 10).map(taskHit),
      proposal: { action: 'navigate', view: 'tasks' }
    }
  }
  private async find(
    source: Source | undefined,
    text: string,
    ctx: Context,
    signal: AbortSignal,
    skip?: string
  ): Promise<Reply> {
    const q = trim(text)
    if (!q && !source)
      return {
        body: '찾고 싶은 문구를 적어 주세요. “/찾기 발표 자료”처럼 여러 곳을 한 번에 찾을 수 있어요.'
      }
    if (q.length > 400) return { body: '검색어를 400자 이내로 줄여 주세요.' }
    const { results, warnings } = await this.search(ctx.who, q, source, 12, signal, skip)
    const label =
      (source ? sources[source] : '작업실') + (q ? '에서 “' + brief(q, 60) + '”' : '의 최근 항목')
    const body =
      (results.length
        ? label + '에 관한 결과를 ' + results.length + '개 골랐어요.'
        : label + '에 맞는 결과를 찾지 못했어요.') +
      (warnings.length ? '\n\n' + warnings.join('\n') : '')
    return {
      body,
      hits: results,
      proposal:
        source === 'connectors' ||
        source === 'activity' ||
        source === 'knowledge' ||
        source === 'tasks'
          ? { action: 'navigate', view: source }
          : undefined
    }
  }
  private today(ctx: Context, report: Brief): Reply {
    const {
      settings: { timezone: zone },
      now,
      events
    } = ctx
    const today = dayOf(now, zone)
    const hits: Hit[] = []
    const lines: string[] = []
    for (const part of report.sections) {
      if (part === 'schedule') {
        const remaining = between(events, today, today, zone).filter(
          (o) => !o.complete && o.end > now
        )
        lines.push(
          remaining.length
            ? '남은 일정 ' +
                remaining.length +
                '개 · ' +
                remaining
                  .slice(0, 3)
                  .map((o) => (o.event.allDay ? '종일' : o.time) + ' ' + brief(o.event.title, 52))
                  .join(', ')
            : '남은 일정이 없어요.'
        )
        hits.push(
          ...remaining
            .slice(0, 2)
            .map((o) => ({
              source: 'schedule' as const,
              id: o.event.id,
              title: o.event.title,
              day: o.localDay,
              excerpt: o.time
            }))
        )
      }
      if (part === 'tasks' && !report.warnings.some((w) => w.startsWith('할 일'))) {
        lines.push(
          report.total
            ? '열린 할 일 ' +
                report.total +
                '개' +
                (report.overdue ? ' · 기한이 지난 일 ' + report.overdue + '개' : '')
            : '열린 할 일이 없어요.'
        )
        hits.push(...report.tasks.slice(0, 3).map(taskHit))
      }
      if (part === 'team') {
        const jobs = this.store
          .list('jobs', undefined, 300)
          .filter(
            (j) =>
              j.owner === ctx.who.id &&
              (j.state === 'review' || j.state === 'running' || j.state === 'failed')
          )
        if (jobs.length) lines.push('진행 중이거나 확인할 협업 ' + jobs.length + '개')
        hits.push(
          ...jobs
            .slice(0, 2)
            .map((j) => ({
              source: 'team' as const,
              id: j.id,
              owner: j.owner,
              title: brief(j.brief, 80),
              excerpt:
                j.state === 'review' ? '승인 대기' : j.state === 'failed' ? '확인 필요' : '진행 중'
            }))
        )
      }
      if (part === 'knowledge') hits.push(...report.notes.slice(0, 1))
      if (part === 'activity') hits.push(...report.activity.slice(0, 1))
    }
    const draft = report.suggestion
    if (draft)
      lines.push(
        '“' +
          draft.title +
          '”에 ' +
          prettyDay(draft.day) +
          ' ' +
          draft.time +
          '부터 ' +
          draft.duration +
          '분을 잡아 둘까요?'
      )
    return {
      body:
        '### ' +
        prettyDay(today) +
        '\n\n' +
        ([...lines, ...report.warnings].join('\n\n') ||
          '비서 설정에서 같이 살펴볼 항목을 골라 주세요.'),
      hits,
      proposal: draft ? { action: 'event', draft } : { action: 'navigate', view: 'today' }
    }
  }

  async answer(intent: Intent, ctx: Context, signal: AbortSignal, skip?: string): Promise<Reply> {
    return this.redact(ctx.who, await this.resolveIntent(intent, ctx, signal, skip))
  }
  private redact(who: Character, reply: Reply) {
    if (!preferences(who).excerpts && reply.hits)
      reply.hits = reply.hits.map((row) => ({ ...row, excerpt: '' }))
    return reply
  }
  private async resolveIntent(
    intent: Intent,
    ctx: Context,
    signal: AbortSignal,
    skip?: string
  ): Promise<Reply> {
    signal.throwIfAborted()
    const { who, now, settings, events } = ctx
    const { tool, text: raw } = intent
    const text = raw.trim()
    if (tool === 'search') {
      const [prefix, ...terms] = text.split(/\s+/)
      const source =
        Object.hasOwn(labelList, prefix) && terms.length ? labelList[prefix] : undefined
      return this.find(source, source ? terms.join(' ') : text, ctx, signal, skip)
    }
    if (tool === 'today') return this.today(ctx, await this.brief(who, now))
    if (tool === 'go') {
      const target = targetFor(text)
      if (target) return navigation(target.view, '여기에서 이어갈 수 있어요.', target.tab)
      return this.find('locations', text, ctx, signal, skip)
    }
    if (tool === 'tools') {
      if (!who.tools.includes('connectors')) return noAccess('외부 도구')
      if (!text) return navigation('connectors', '연결한 도구와 실행할 내용을 확인해 주세요.')
      const requested = text.match(/^([a-zA-Z0-9._-]{1,128})\s+(\{[\s\S]*\})$/)
      if (!requested) return this.find('connectors', text, ctx, signal, skip)
      const [, name, input] = requested
      if (input.length > 2000) return { body: '도구에 넣을 값은 2,000자 이하로 보내 주세요.' }
      try {
        JSON.parse(input)
      } catch {
        return { body: '도구에 넣을 값이 올바른 JSON이 아니에요. 입력 내용을 다시 확인해 주세요.' }
      }
      // One exact, previously allowed local name. No network or arguments reach MCP here.
      const catalog = (await this.local.catalog?.(who.id)) ?? []
      signal.throwIfAborted()
      const matches = catalog.filter((row) => row.title === name)
      if (matches.length !== 1)
        return {
          body: matches.length
            ? '같은 이름을 쓰는 서버가 여러 곳이에요. 외부 도구에서 사용할 서버를 직접 선택해 주세요.'
            : '현재 이 캐릭터에게 허용한 도구 중 그 이름을 찾지 못했어요.',
          proposal: { action: 'navigate', view: 'connectors' }
        }
      return {
        body:
          '“' +
          name +
          '”에 넣을 값을 준비했어요. 외부 도구에서 입력을 확인한 뒤 실행 여부를 결정해 주세요. 아직 서버에 보내지 않았어요.',
        proposal: {
          action: 'navigate',
          view: 'connectors',
          tab: matches[0].id,
          toolName: name,
          task: input
        }
      }
    }
    if (tool === 'knowledge') {
      if (!who.tools.includes('knowledge')) return noAccess('지식 서재')
      if (!text) return this.find('knowledge', '', ctx, signal, skip)
      if (text.length > 32000) return { body: '노트를 32,000자 이내로 적어 주세요.' }
      const [first, ...rest] = text.split('\n')
      return {
        body: '이 내용을 개인 서재에 새 노트로 남길까요?',
        proposal: {
          action: 'knowledge',
          title: brief(first, 90),
          body: rest.join('\n').trim() && first.length <= 90 ? rest.join('\n').trim() : text
        }
      }
    }
    if (tool === 'task') {
      if (!who.tools.includes('tasks')) return noAccess('할 일')
      if (!text || /^(목록|보여줘|리스트)$/.test(text)) return this.tasks(ctx)
      const expectedProject = (await this.local.tasks.invoke(
        'tasks:destination',
        {}
      )) as TaskDestination
      try {
        const { day: due, title } = dated(text.replace(/^(?:추가|등록)\s+/, ''), ctx)
        if (!title || title.length > 120)
          return navigation('tasks', '할 일 이름을 1자부터 120자까지 입력해 주세요.', 'new')
        return {
          body: '제가 맡을 새 할 일이에요. 보드와 마감, 제목을 확인해 주세요.',
          proposal: { action: 'task', title, due, expectedProject }
        }
      } catch {
        return {
          body: '마감일을 확인해 주세요. “/할일 금요일까지 발표 자료 마무리”처럼 적어 주세요.'
        }
      }
    }
    if (tool === 'complete') {
      if (!who.tools.includes('tasks')) return noAccess('할 일')
      if (!text) return { body: '완료할 할 일 이름을 적어 주세요.' }
      const items = (await this.local.tasks.invoke('tasks:search', {
        query: brief(text, 320),
        limit: 100
      })) as TaskBrief[]
      const found = items.filter((t) => !t.done)
      const exact = found.filter((o) => normalize(o.title) === normalize(text))
      const item = exact.length === 1 ? exact[0] : found.length === 1 ? found[0] : null
      if (!item)
        return {
          body: found.length
            ? '제목이 비슷한 할 일이 있어요. 목록에서 맞는 일을 선택해 주세요.'
            : '열린 할 일에서 그 이름을 찾지 못했어요.',
          hits: found.slice(0, 6).map(taskHit),
          proposal: { action: 'navigate', view: 'tasks' }
        }
      return {
        body: '작업을 마쳤다면 완료로 옮길게요. 달력에 잡은 작업 시간은 유지돼요.',
        hits: [taskHit(item)],
        proposal: {
          action: 'task',
          title: item.title,
          finish: item.id,
          due: item.due,
          expectedRev: item.rev
        }
      }
    }
    if (tool === 'slot') {
      if (!who.tools.includes('schedule')) return noAccess('일정')
      const duration = text.match(/(\d+)\s*(시간|분)/)
      let input
      try {
        input = dated(text.replace(duration?.[0] ?? '', '').trim(), ctx)
      } catch {
        return { body: '몇 월 며칠에 작업할지 다시 확인해 주세요.' }
      }
      const { title, day } = input
      const tasks =
        title && who.tools.includes('tasks')
          ? (await this.openTasks()).filter((t) => normalize(t.title) === normalize(title))
          : []
      const draft = proposedTime({
        events,
        zone: settings.timezone,
        plan: settings.workspace.plan,
        owner: who.id,
        now,
        day,
        title: brief(title, 120),
        duration: duration ? Number(duration[1]) * (duration[2] === '시간' ? 60 : 1) : undefined,
        task: tasks.length === 1 ? tasks[0] : undefined
      })
      if (!draft)
        return navigation(
          'calendar',
          '지정한 기간과 작업 시간 안에 맞는 자리가 없어요. 필요한 시간을 줄이거나 다른 날짜를 골라 주세요.',
          'timetable'
        )
      return {
        body: '이미 잡힌 일정과 여유 시간을 고려했어요. 이 시간에 시작할까요?',
        proposal: { action: 'event', draft }
      }
    }
    const keyword = { schedule: '일정', web: '웹', focus: '집중', team: '협업' }[tool]
    return (
      command('/' + keyword + ' ' + text, ctx, true) ?? {
        body: '어떤 일을 할지 조금 더 자세히 알려 주세요.'
      }
    )
  }
  /** An assistant gets no implicit reads or writes by printing a tag. Even a lookup requires review. */
  async fromModel(raw: string, ctx: Context, signal: AbortSignal) {
    if (!preferences(ctx.who).modelActions) return
    const picked = detectModelAction(raw)
    if (!picked) return
    const { tool, text } = picked.intent
    if (tool === 'tools' && !ctx.who.tools.includes('connectors')) return noAccess('외부 도구')
    if (
      tool === 'today' ||
      tool === 'search' ||
      tool === 'complete' ||
      tool === 'slot' ||
      tool === 'tools'
    ) {
      return {
        body:
          '“' +
          toolNames[tool] +
          '”에 필요한 자료를 이 기기에서 확인할까요? 결과는 대화에만 표시해요.',
        proposal: { action: 'lookup', query: text, tool }
      } satisfies Reply
    }
    if (
      (tool === 'go' && !targetFor(text)) ||
      (tool === 'task' && (!text || /^(목록|보여줘|리스트)$/.test(text))) ||
      (tool === 'knowledge' && !text) ||
      (tool === 'schedule' && !text)
    )
      return { body: '제안할 내용이 비어 있어 실행하지 않았어요.' } satisfies Reply
    if (tool === 'web' && !/^https:\/\/[^@\s]+$/i.test(text))
      return { body: '검토할 공개 HTTPS 주소를 다시 알려 주세요.' } satisfies Reply
    return this.answer(picked.intent, ctx, signal)
  }
  async apply(
    who: Character,
    message: Message,
    proposal: Extract<Proposal, { action: 'task' | 'knowledge' | 'lookup' }>,
    ctx: Context
  ) {
    const start = Date.now()
    const id = message.id
    if (this.store.active !== who.id || this.store.activeChat !== message.chatId)
      throw Error('이 제안을 받은 대화에서 확인해 주세요.')
    if (proposal.action === 'lookup') {
      if (!preferences(who).modelActions) throw Error('비서 설정에서 모델의 도구 제안을 켜 주세요.')
      const reply = await this.answer(
        { tool: proposal.tool, text: proposal.query },
        ctx,
        new AbortController().signal,
        message.parent
      )
      return { reply }
    }
    const isTask = proposal.action === 'task'
    if (!who.tools.includes(isTask ? 'tasks' : 'knowledge'))
      throw Error('이 캐릭터의 도구 설정을 먼저 확인해 주세요.')
    const op = isTask
      ? proposal.finish
        ? 'tasks:finishBrief'
        : 'tasks:createBrief'
      : 'knowledge:createBrief'
    if (isTask && (proposal.finish ? !proposal.expectedRev : !proposal.expectedProject))
      throw Error('예전 제안이에요. 할 일을 다시 확인해 주세요.')
    const data = isTask
      ? proposal.finish
        ? { id: proposal.finish, title: proposal.title, expectedRev: proposal.expectedRev }
        : {
            title: proposal.title,
            due: proposal.due,
            assignee: who.id,
            expectedProject: proposal.expectedProject
          }
      : { title: proposal.title, body: proposal.body }
    const item = (await this.services[isTask ? 'tasks' : 'knowledge'].invoke(op, {
      ...data,
      approved: true,
      requestId: id
    })) as Entry
    this.services.record?.({
      op,
      owner: who.id,
      at: Date.now(),
      outcome: 'done',
      duration: Date.now() - start,
      chatId: message.chatId,
      ...(isTask ? { taskId: item.id } : { noteId: item.id })
    })
    return { createdId: item.id }
  }
}
