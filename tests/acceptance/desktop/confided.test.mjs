import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { sql } from '../../../apps/core/db/connect.ts'
import { desktop } from './fixture.mjs'

/** Somebody else in the workspace, who is not in the private room. */
async function colleague({ ctx, ws }) {
  const { statusCode, body } = await ctx.app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { email: 'colleague@example.invalid', password: randomUUID(), name: '지은' }
  })
  assert.equal(statusCode, 200)
  await ctx.db.rows(
    sql`INSERT INTO workspace_members(workspace_id,user_id,role)
      VALUES(${ws.split('/').at(-1)},${JSON.parse(body).user.id},'member')`
  )
}

test('What a private room says is shown to the person before others get to read it', async (t) => {
  const text = '상한선은 칠천만 원이고, 납품은 다음 달 말이에요.\n\n위약금은 따로 정하기로 했어요.'
  const write = (name) => ({ calls: [{ name: 'write_document', args: { title: name, text } }] })
  const answers = []
  const env = await desktop(t, undefined, {
    aibo: [
      { calls: [{ name: 'read', args: { things: ['#협상'] } }] },
      write('계약 현황'),
      ({ messages }) => {
        answers.push(messages.at(-1).content)
        return { text: '그럼 적지 않을게요.' }
      },
      write('계약 현황'),
      { text: '적어 두었어요.' }
    ]
  })
  const { page, api, ws, root, id, button, field } = env
  await colleague(env)
  const room = await api(ws + '/channels', { name: '협상', kind: 'private', projectId: id })
  const words = { clientMsgId: randomUUID(), contentMd: '상한선은 칠천만 원' }
  await api(ws + '/channels/' + room.id + '/messages', words)

  const ask = async (words) => {
    await field('아이보에게 질문').fill(words)
    await field('아이보에게 질문').press('Enter')
  }
  const card = page.getByRole('group', { name: /#협상/ })
  const shown = async () => {
    await expect(card).toContainText('다른 사람도')
    // What they would read stands there as it is, set apart from what the app says.
    await expect(card.locator('blockquote')).toContainText('위약금은 따로 정하기로 했어요.')
  }
  await ask('협상방 내용으로 계약 현황을 정리해 줘')
  await button('이번 요청만 허용').click()
  await shown()
  await card.getByRole('button', { name: '하지 않기' }).click()
  await expect(page.locator('.st-subtitle')).toContainText('그럼 적지 않을게요.')
  assert.match(answers[0], /did not agree/)
  assert.deepEqual(await api(root + '/documents'), [])

  await page.setViewportSize({ width: 600, height: 400 })
  await ask('마음이 바뀌었어. 그대로 써 줘')
  await shown()
  // Even in the smallest window both answers can be reached.
  await expect(card.getByRole('button', { name: '하지 않기' })).toBeInViewport({ ratio: 1 })
  await card.getByRole('button').first().click()
  await expect(page.locator('.st-subtitle')).toContainText('적어 두었어요.')
  assert.equal((await api(root + '/documents')).length, 1)
})
