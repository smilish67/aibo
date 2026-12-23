import type { AssistantSubject } from '@aibo/protocol'
import { sql, type Query } from '../../db/connect.ts'
import { type Actor, fail } from '../contract.ts'
import { visible } from '../work/common.ts'

/** Something handed over by its id alone, with the membership it is read under. */
export async function handedOver(
  db: Query,
  a: Actor,
  { kind, id }: { kind: 'issue' | 'thread'; id: string }
): Promise<AssistantSubject> {
  if (kind === 'issue') return { kind, id }
  const room =
    (await db.one<{ kind: string; joined: string | null }>(sql`SELECT c.kind,cm.joined_at AS joined
      FROM messages m JOIN channels c ON c.id=m.channel_id
      LEFT JOIN channel_members cm ON cm.channel_id=c.id AND cm.user_id=${a.user.id}
      WHERE m.id=${id} AND m.deleted_at IS NULL AND ${visible(a)}`)) ?? fail(404, 'message_not_found')
  return { kind, id, joinedAt: room.kind === 'public' ? null : room.joined }
}
