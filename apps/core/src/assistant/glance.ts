import { sql } from '../../db/connect.ts'
import { localDay } from '../apps/clock.ts'
import { isOver, scheduledBy } from '../apps/scheduled.ts'
import type { Context } from '../contract.ts'
import { visibleCard } from '../desk/board.ts'
import { stateName } from '../work/catalog.ts'
import type { InFront } from '../work/common.ts'
import { scrub } from '../secrets.ts'
import { issueLine, issueRows } from './tools/lines.ts'
import { channelsOf } from './tools/things.ts'

// A line is told again whenever it differs from last time. So nothing here may depend on the clock
// or on the order in which things were last touched, unless that is what the line is about.

const most = {
  description: 300,
  title: 120,
  people: 30,
  names: 20,
  issues: 25,
  documents: 12,
  channels: 12
}

/** What people wrote, without secrets and on one line. Cut after covering, never through a secret. */
const say = (text: string, length = most.title) =>
  scrub(text).replace(/\s+/g, ' ').trim().slice(0, length)
const listed = (names: string[], length = most.names) =>
  names.slice(0, length).join(', ') + (names.length > length ? `, ${names.length - length} more` : '')

type Named = { kind: string; id: string; name: string }

/** The project in a few lines, each under a name of its own, so that later only what is different
 * has to be told. */
export async function glance(ctx: Context, a: InFront, p: string): Promise<Map<string, string>> {
  const { db } = ctx
  const today = localDay(new Date())
  const [named, cycles, issues, documents, cards, channels, set] = await Promise.all([
    // The first two rows double as the check that this person has the project at all.
    db.rows<Named>(sql`
      WITH here AS (SELECT p.id,p.key_prefix,p.description FROM projects p
        JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.user_id=${a.user.id}
        WHERE p.id=${p} AND p.workspace_id=${a.workspaceId} AND p.archived_at IS NULL)
      SELECT 'prefix' AS kind,id,key_prefix AS name,0 AS position FROM here
      UNION ALL SELECT 'description',id,description,0 FROM here
      UNION ALL SELECT 'person',u.id,u.name,0 FROM users u JOIN workspace_members w ON w.user_id=u.id
        WHERE w.workspace_id=${a.workspaceId}
      UNION ALL SELECT 'state',id,name,position FROM issue_states WHERE project_id=${p}
      UNION ALL SELECT 'module',id,name,0 FROM modules WHERE project_id=${p}
      UNION ALL SELECT 'label',id,name,0 FROM labels WHERE project_id=${p}
      ORDER BY kind,position,name,id`),
    db.rows<{ name: string; start: string | null; end: string | null; open: number; all: number }>(sql`
      SELECT c.name,c.start_date AS "start",c.end_date AS "end",
      CAST(count(i.id) AS INTEGER) AS "all",
      CAST(coalesce(sum(CASE WHEN s.state_group NOT IN ('completed','cancelled') THEN 1 ELSE 0 END),0)
        AS INTEGER) AS "open"
      FROM cycles c
      LEFT JOIN (active_issues i JOIN issue_states s ON s.id=i.state_id
        LEFT JOIN issue_details d ON d.issue_id=i.id) ON i.cycle_id=c.id AND d.archived_at IS NULL
      WHERE c.project_id=${p} AND c.status<>'completed' AND (c.end_date IS NULL OR c.end_date>=${today})
      GROUP BY c.id,c.name,c.start_date,c.end_date ORDER BY c.start_date,c.name,c.id`),
    issueRows(db, a, {
      project: p,
      where: sql`AND s.state_group NOT IN ('completed','cancelled')`,
      limit: most.issues
    }),
    db.rows<{ id: string; title: string; changed: string; total: number }>(sql`
      SELECT d.card_id AS id,d.title,d.updated_at AS changed,CAST(count(*) OVER () AS INTEGER) AS total
      FROM project_documents d JOIN board_cards b ON b.id=d.card_id
      WHERE b.project_id=${p} AND b.removed_at IS NULL AND d.archived_at IS NULL AND ${visibleCard(a)}
      ORDER BY d.updated_at DESC,d.card_id LIMIT ${most.documents}`),
    // Every card that is no document: the views among them, and whatever else lies there.
    db.rows<{ id: string; type: string; payload: string }>(sql`
      SELECT b.id,b.card_type AS type,b.payload_json AS payload FROM board_cards b
      LEFT JOIN project_documents d ON d.card_id=b.id
      WHERE b.project_id=${p} AND b.removed_at IS NULL AND d.card_id IS NULL AND ${visibleCard(a)}`),
    channelsOf(ctx, { a }),
    // What somebody set and has not read yet is no business of whoever reads along.
    a.among ? [] : scheduledBy(ctx, a)
  ])
  const scheduled = set.filter((one) => !isOver(one))

  const lines = new Map<string, string>()
  const of = (kind: string) => named.filter((row) => row.kind === kind)
  const [prefix] = of('prefix')
  if (!prefix) return lines
  /** One line that names all of them, when there are any. */
  const line = (key: string, heading: string, names: string[], length?: number) => {
    if (names.length) lines.set(key, `${heading}: ${listed(names, length)}`)
  }

  const description = say(of('description')[0].name, most.description)
  lines.set(
    'about',
    `About: issue keys start with ${prefix.name}-` + (description && ' · ' + description)
  )
  line(
    'people',
    'People',
    of('person').map((one) => say(one.name) + (one.id === a.user.id ? ' (the user)' : '')),
    most.people
  )
  line(
    'states',
    'States, in order',
    of('state').map((state) => say(stateName(state.name)))
  )

  if (issues.total) {
    lines.set('issues', `Open issues, most pressing first (${issues.total}):`)
    for (const row of issues.rows) lines.set('issue:' + row.id, scrub(issueLine(row, today)))
    const more = issues.total - issues.rows.length
    if (more) lines.set('issues:more', `${more} more, look with find`)
  }

  for (const { id, title, changed } of documents)
    lines.set(
      'document:' + id,
      `document “${say(title) || 'Untitled'}” · changed ${localDay(new Date(changed))}`
    )
  if (documents.length && documents[0].total > documents.length)
    lines.set(
      'documents:more',
      `${documents[0].total - documents.length} more documents, look with find`
    )

  const laid = cards.map((card) => ({ ...card, data: JSON.parse(card.payload) }))
  const isView = (card: (typeof laid)[number]) =>
    card.type === 'artifact' && card.data.artifactType === 'view'
  // By title, because a view that was only opened or moved has not changed.
  const views = laid
    .filter(isView)
    .map((card) => ({ id: card.id, title: say(String(card.data.title ?? '')) || 'Untitled' }))
    .sort((x, y) => x.title.localeCompare(y.title) || x.id.localeCompare(y.id))
  line(
    'views',
    'Views',
    views.map(({ id, title }) => `“${title}” (${id})`)
  )

  const rooms = channels
    .filter((room) => !room.archivedAt && (!room.projectId || room.projectId === p))
    .map((room) => (a.among ? { ...room, unreadCount: 0 } : room))
    // What waits to be read comes first. How much of it there is does not move a channel around.
    .sort(
      (x, y) =>
        Number(!x.unreadCount) - Number(!y.unreadCount) ||
        Number(!x.projectId) - Number(!y.projectId) ||
        x.name.localeCompare(y.name) ||
        x.id.localeCompare(y.id)
    )
  for (const room of rooms.slice(0, most.channels))
    lines.set(
      'channel:' + room.id,
      [
        'channel #' + say(room.name),
        room.kind === 'public' ? '' : 'private',
        room.unreadCount ? room.unreadCount + ' unread' : ''
      ]
        .filter(Boolean)
        .join(' · ')
    )
  if (rooms.length > most.channels)
    lines.set('channels:more', `${rooms.length - most.channels} more channels, look with find`)

  line(
    'cycles',
    'Cycles',
    cycles.map((cycle) => {
      const dates =
        cycle.start && cycle.end
          ? `${cycle.start} to ${cycle.end}, `
          : cycle.start
            ? `from ${cycle.start}, `
            : cycle.end
              ? `until ${cycle.end}, `
              : ''
      return `“${say(cycle.name)}” (${dates}${cycle.open} of ${cycle.all} issues open)`
    })
  )
  line(
    'modules',
    'Modules',
    of('module').map((one) => say(one.name))
  )
  line(
    'labels',
    'Labels',
    of('label').map((one) => say(one.name))
  )

  // The last word on one of them comes as news. Here it only counts that they are there.
  line(
    'scheduled',
    'Set for a time, by cron',
    scheduled.map(({ id, name, cron, once, on }) => {
      const when = once ? 'once at ' + cron : cron
      return `“${say(name)}” (${id}, ${on ? when : 'off'})`
    })
  )

  const others = laid.filter((card) => !isView(card)).length
  if (others)
    lines.set('canvas', `Canvas: ${others} card${others > 1 ? 's' : ''} besides documents and views`)
  return lines
}
