import { z } from 'zod'
import { Label } from '@aibo/protocol'

// The model only sees symbolic references. No actor, workspace, token,
// executable or callback can be provided by the model. Shell numbers are
// resolved against the list seen in this turn only.
const entity = z.enum(['project', 'area', 'document', 'channel', 'issue', 'memo'])
const day = z.union([z.enum(['today', 'tomorrow', 'yesterday']), z.iso.date()])
const due = z.union([day, z.enum(['week', 'nextWeek', 'overdue', 'undated'])])
const state = z.enum(['backlog', 'unstarted', 'started', 'completed', 'cancelled'])
const priority = z.enum(['urgent', 'high', 'medium', 'low', 'none'])
const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,9}-[1-9][0-9]{0,8}$/)
export const target = z.union([z.enum(['visible', 'recent']), key])
// Reading is quiet: the person goes on looking at what they were looking at.
const onScreen = z
  .boolean()
  .optional()
  .describe('Only when the user asked to see it. It changes what is on their screen.')
function tool<T extends z.ZodRawShape>(description: string, fields: T) {
  return { description, args: z.strictObject(fields) }
}
export const tools = {
  speak: tool(
    'Deliver a short spoken update and subtitle to the user immediately. Keep working after this. Use at useful moments, including findings and interruptions, not for internal reasoning or long reports.',
    {
      text: z.string().trim().min(1).max(350)
    }
  ),
  show: tool(
    'Reveal a linked result from a previous tool on screen and keep it highlighted while working. Defaults to the latest result. Use its one-based result number.',
    {
      index: z.number().int().min(1).max(12).optional()
    }
  ),
  release: tool('Finish highlighting the current work without closing the view.', {}),
  present: tool(
    'Save a private Markdown card and open it now. Use for a longer explanation or structured results. For shared, editable pages use create document with content.',
    {
      title: Label,
      markdown: z.string().trim().min(1).max(16000)
    }
  ),
  web: tool(
    'Open a numbered address [URL 1] from the current user message in the allowed project browser. No submission or external actions.',
    {
      address: z.number().int().min(1).max(8)
    }
  ),
  create: tool(
    'Create one Aibo item. Keep any title the user supplied, or choose a concise title from the task. Omit name for automatic naming. Use a channel for conversation, a document for an editable page.',
    {
      resource: entity,
      name: Label.optional(),
      access: z.enum(['private', 'public']).optional(),
      workspace: z.boolean().optional().describe('Only for channels outside of any project'),
      canvas: z.boolean().optional().describe('Only for documents'),
      content: z
        .string()
        .trim()
        .min(1)
        .max(16000)
        .optional()
        .describe(
          'New editable document body or memo, if requested. Include the actual work here. Content derived from a personal source becomes an editable private draft automatically. Never share personal data.'
        )
    }
  ),
  find: tool(
    'Find, list or open a resource by its name, inside the current scope. For filtered issues use briefing.',
    {
      resource: entity,
      name: Label.optional(),
      open: onScreen,
      workspace: z.boolean().optional()
    }
  ),
  briefing: tool(
    'List or count matching project issues. Defaults to unresolved items. Dates refer to deadlines. Use next for subsequent pages.',
    {
      due: due.optional(),
      assignee: z.enum(['mine', 'unassigned']).optional(),
      state: z.union([state, z.enum(['open', 'all'])]).optional(),
      priority: z.union([priority, z.literal('highOrUrgent')]).optional(),
      start: z.number().int().min(1).max(1000000).optional(),
      format: z.enum(['auto', 'report', 'speech', 'count']).optional()
    }
  ),
  next: tool('Advance one page of the visible or last issue briefing.', {}),
  position: tool('Open an issue by its one-based position in a visible or last briefing.', {
    index: z.number().int().min(1).max(12)
  }),
  inspect: tool('Read or show a single issue by explicit key, current view or previous result.', {
    target,
    fields: z
      .array(z.enum(['state', 'assignee', 'dueDate', 'priority', 'summary', 'labels', 'comments']))
      .min(1)
      .max(7)
      .optional(),
    open: onScreen
  }),
  update: tool(
    'Set exactly one field on one issue explicitly requested now. Prefer relative dates for today and tomorrow. Use a YYYY-MM-DD date for other days and null to clear the deadline.',
    {
      target,
      dueDate: day.nullable().optional(),
      priority: priority.optional(),
      state: state.optional()
    }
  ),
  navigate: tool('Show a first-party view or the last result.', {
    view: z.enum([
      'home',
      'recent',
      'issues',
      'channels',
      'arcadia',
      'apps',
      'inbox',
      'search',
      'studio',
      'agents',
      'voice',
      'appearance',
      'brain'
    ])
  }),
  promote: tool('Turn the currently visible thread into a linked project issue.', {}),
  work: tool(
    'Recall prior work, resume a work session or start a new one. Day filters when the session was active, not a due date.',
    {
      action: z.enum(['status', 'resume', 'start']),
      title: Label.optional().describe('Short task title for a new work session'),
      day: day.optional(),
      source: z.enum(['latest', 'visible', 'selection']).optional()
    }
  ),
  delegate: tool(
    'Do work on a specific issue or the open discussion and return the agent result. Do not change issue state.',
    {
      target: z.union([target, z.literal('thread')])
    }
  ),
  review: tool(
    'Read the visible item or selected materials, then use evidence to answer, speak or compose a document. For a private Markdown report call present after reading.',
    {
      source: z.enum(['visible', 'selection', 'board', 'recent']),
      format: z.enum(['auto', 'report', 'speech']).optional(),
      layout: z.enum(['table', 'sections']).optional(),
      replyHere: z
        .boolean()
        .optional()
        .describe(
          'Only if asked to read and reply in this very same conversation. Declare before reading.'
        )
    }
  ),
  reopen: tool(
    'Open an existing private report. Prefer visible or recent for follow-ups. For a specific name supply the exact title and target latest. Use section (one-based) or heading if asked.',
    {
      target: z.enum(['visible', 'recent', 'latest']),
      title: Label.optional(),
      heading: Label.optional(),
      section: z.number().int().min(1).max(200).optional(),
      read: z
        .boolean()
        .optional()
        .describe(
          'Use the original report as evidence when analysis or follow-up work is requested. Omit for navigation alone.'
        )
    }
  ),
  files: tool(
    'List, open or privately read uploaded project files. If selectedCount is positive, read the selected uploads directly with action=read. Use an exact name or one-based position to narrow it. Read returns excerpts for further actions. Set explain=false only for local display without model interpretation. Private sources require the host to check first-use permission.',
    {
      action: z.enum(['list', 'open', 'read']),
      explain: z.boolean().optional(),
      name: z.string().trim().min(1).max(510).optional(),
      index: z.number().int().positive().optional()
    }
  ),
  calendar: tool(
    'Read personal Google calendar or recent Drive files, only upon request. Set onlyNext to return just the next start within the requested period.',
    {
      range: z.enum(['today', 'tomorrow', 'week', 'nextWeek', 'next', 'drive']),
      explain: z
        .boolean()
        .optional()
        .describe(
          'Interpret selected schedule details with the chosen model when the user asks for advice. The host checks permission first.'
        ),
      onlyNext: z.boolean().optional(),
      start: z.number().int().min(1).max(100000).optional(),
      detail: z.boolean().optional()
    }
  ),
  artifact: tool(
    'Create a shared project artifact from allowed sources. For a dashboard or scheduled local app specify metric and five-field cron. For a subtitle or document supply a body or selected sources.',
    {
      kind: z.enum(['tool', 'subtitle', 'document']),
      title: Label,
      metric: z.enum(['deadline', 'progress', 'spend']).optional(),
      cron: z.string().trim().min(1).max(80).optional(),
      body: z.string().min(1).max(32000).optional(),
      source: z.enum(['selection', 'visible', 'issues']).optional()
    }
  ),
  read_document: tool(
    'Read a project document by unique title, current document, selected item or latest result. Returns an excerpt and the revision for an edit. Use for analysis or before changing an existing document.',
    {
      title: Label.optional(),
      edit: z
        .boolean()
        .optional()
        .describe('Set before reading only when the user asked to edit this document in place.')
    }
  ),
  edit_document: tool(
    'Edit the same shared document. Append new prose, replace_text with a unique exact match, or replace the whole plain body with its revision from read_document. Never replace without a clear user request.',
    {
      title: Label.optional(),
      mode: z.enum(['append', 'replace_text', 'replace']),
      content: z.string().trim().min(1).max(16000),
      match: z.string().min(1).max(16000).optional(),
      revision: z.number().int().positive().optional()
    }
  ),
  post_message: tool(
    'Only on explicit request to send inside Aibo. Post to the uniquely named or current Aibo channel. Set reply for a reply under the current thread. Never send a private source to another audience.',
    {
      channel: Label.optional(),
      reply: z.boolean().optional(),
      text: z.string().trim().min(1).max(4000)
    }
  ),
  orca: tool(
    'Inspect the current Aibo work area and its Orca connection (workspace), or list terminals here (list). Never infer shell state or output.',
    { action: z.enum(['workspace', 'list']) }
  ),
  terminal: tool(
    'Show an available terminal in this work area. Use open to reuse one, or new for a fresh shell. If there are several, use the one-based number from orca list in this request. Does not execute commands.',
    { action: z.enum(['open', 'new']), number: z.number().int().positive().optional() }
  ),
  git_status: tool('Check the current worktree Git status. Never run arbitrary commands.', {}),
  remember: tool(
    'Nominate just the current user statement as a long-term project preference, decision or correction for later confirmation. Only for a clear standalone enduring instruction or fact. Never nominate questions, quotes, commands to take an action, secrets, or one-off tasks. Reuse the same stable English topic slug across revisions (e.g. language, budget, meeting_time). Do not include values or names. No text can be supplied. This never saves an approved rule. For reply length use preference instead.',
    {
      topic: z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/)
    }
  ),
  preference: tool('Propose an ongoing conversation style for user confirmation. Never approves it.', {
    style: z.enum(['concise', 'detailed', 'default'])
  })
}
export type Tool = keyof typeof tools
export type Call = { [K in Tool]: { name: K; args: z.output<(typeof tools)[K]['args']> } }[Tool]
export type Arguments<K extends Tool> = Extract<Call, { name: K }>['args']
export type Decision = Call | { name: 'reply'; text: string }
export const functions = Object.entries(tools).map(([name, spec]) => {
  const { $schema, ...parameters } = z.toJSONSchema(spec.args, { io: 'input' })
  return { type: 'function', function: { name, description: spec.description, parameters } }
})

export function parseCall(name: string, args: unknown): Call | undefined {
  if (!Object.hasOwn(tools, name)) return
  const result = tools[name as Tool].args.safeParse(args)
  if (!result.success) return
  const call = { name, args: result.data } as Call
  if (call.name === 'create') {
    const { resource, access, canvas, workspace, content } = call.args
    if ((access !== undefined || workspace) && resource !== 'channel') return
    if (canvas && resource !== 'document') return
    if (content !== undefined && resource !== 'document' && resource !== 'memo') return
  }
  if (
    call.name === 'edit_document' &&
    (call.args.mode === 'replace_text') !== (call.args.match !== undefined)
  )
    return
  if (call.name === 'terminal' && call.args.action === 'new' && call.args.number) return
  if (call.name === 'files' && call.args.explain && call.args.action !== 'read') return
  if (call.name === 'update') {
    const { dueDate, state, priority } = call.args
    if ([dueDate, state, priority].filter((v) => v !== undefined).length !== 1) return
  }
  return call
}

export function absoluteDay(when: z.output<typeof day>, today: string) {
  if (when === 'today') return today
  if (when === 'yesterday' || when === 'tomorrow')
    return new Date(Date.parse(today) + (when === 'tomorrow' ? 1 : -1) * 86400000)
      .toISOString()
      .slice(0, 10)
  return when
}
