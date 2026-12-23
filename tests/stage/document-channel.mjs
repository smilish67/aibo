// node --import tsx tests/stage/document-channel.mjs --generate
// Open an existing field guide, correct one detail, then notify a demo room
// and follow up there. Check the saved original and another member's view.
import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import { channel } from 'node:diagnostics_channel'
import { test } from 'node:test'
import { request } from 'playwright'
import { expect } from 'playwright/test'
import { desktop } from '../acceptance/desktop/fixture.mjs'
import { sql } from '../../apps/core/db/connect.ts'
import { installDesktop } from '../../apps/core/src/desktop/index.ts'
import { planner } from '../../apps/core/src/assistant/brain-tools.ts'
import { assistant } from '../../apps/core/src/assistant/index.ts'

if (process.argv.length !== 3 || process.argv[2] !== '--generate')
  throw Error('Explicit --generate required for live AGY')

const model = 'gemini-4-neon-high'

async function member(t, { page, ws, api }) {
  const { origin } = new URL(page.url())
  const peer = await request.newContext({
    baseURL: origin,
    extraHTTPHeaders: { origin },
    maxRedirects: 0
  })
  t.after(() => peer.dispose())
  const registration = await peer.post('/api/auth/register', {
    data: { name: '안내 담당', email: randomUUID() + '@example.invalid', password: randomUUID() }
  })
  if (!registration.ok()) throw Error()
  const { user } = await registration.json()
  await api(ws + '/invites', { userId: user.id, role: 'member' })
  return async (path) => {
    const response = await peer.get(path)
    if (!response.ok()) throw Error()
    return response.json()
  }
}

async function openOriginal({ page, root, response, field, button, api }, metrics) {
  const title = '갯벌 관찰반 진행표'
  const oldPlace = '솔섬 ' + randomInt(10, 40) + '번 말뚝'
  const place = '갈대밭 ' + randomInt(41, 70) + '번 말뚝'
  const lead = '물때를 살핀 뒤 장화를 나눈다. 집결지는 '
  const tail = '이다. 기록지는 조별로 두 장씩 챙긴다.'
  const original = lead + oldPlace + tail
  const created = await response(root + '/documents', () => button('새 문서').click())
  const { id } = await created.json()
  metrics.documentCreated = true
  const path = root + '/documents/' + id
  const heading = field('문서 제목')
  await expect(heading).toBeEditable({ timeout: 15000 })
  await heading.fill(title)
  await heading.press('Enter')
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest('editor-host')))
    .toBe(true)
  await page.keyboard.insertText(original)
  await page.keyboard.press('Control+s')
  await expect
    .poll(async () => {
      const row = await api(path)
      return row.title === title && row.plainText.trim() === original && !!row.snapshot
    })
    .toBe(true)
  metrics.snapshotSaved = true
  await button('보드로 돌아가기').click()
  await button('문서함').click()
  await page.locator('.dp-entry strong').filter({ hasText: title }).click()
  const editor = page.locator('.dp-shell[data-active-document="' + id + '"] affine-page-root')
  await expect(editor).toContainText(original)
  const before = await api(path)
  // BlockSuite indexes empty lines too. Preserve every byte around the edit.
  if (before.plainText.trim() !== original) throw Error()
  const expected = before.plainText.replace(oldPlace, place)
  return { id, title, path, place, before, editor, expected }
}

test(
  'One project conversation edits the open document and delivers a post and its reply',
  {
    timeout: 900000
  },
  async (t) => {
    process.env.AIBO_DESKTOP_TOKEN = randomBytes(32).toString('hex')
    const metrics = { model, turns: [], failures: [] }
    const check = (ok, category) => {
      if (!ok) metrics.failures.push(category)
      return !!ok
    }
    let phase = 'desktop'
    let current, scope, db
    // Count fresh local ACP processes without inspecting session traffic.
    const children = channel('child_process')
    const observe = ({ process: child }) =>
      child.once('spawn', () => {
        if (current && child.spawnargs[1] === 'acp') current.acpStarts++
      })
    children.subscribe(observe)
    try {
      const host = await desktop(t, undefined, {
        companion: async (ctx) => {
          db = ctx.db
          await installDesktop(ctx)
          const live = planner(ctx)
          const choose = async (actor, turn) => {
            const stats = current
            if (!stats || stats.started) throw Error()
            stats.started = true
            scope ??= turn.scope
            check(scope && turn.scope === scope, 'conversation_scope')
            const decision = await live(actor, {
              ...turn,
              diagnostic: (reason) => stats.diagnostics.push(reason),
              execute: async (call) => {
                const tool = { name: call.name, atMs: Date.now() - stats.start, status: 'error' }
                stats.tools.push(tool)
                // No second agent, host, network or personal sources in this fixture.
                if (['delegate', 'orca', 'terminal', 'files', 'calendar', 'web'].includes(call.name)) {
                  tool.status = 'out_of_scope'
                  throw Error()
                }
                const result = await turn.execute(call)
                tool.status = result.status
                tool.source = result.evidence?.source
                tool.endMs = Date.now() - stats.start
                return result
              }
            })
            stats.decision = decision?.name ?? 'unavailable'
            return decision
          }
          await assistant({}, undefined, Object.assign(choose, { clear: live.clear }))(ctx)
        }
      })
      const { page, ws, root, api, field, response } = host
      phase = 'model_configuration'
      const config = await api(ws + '/desktop')
      if (!config.machines.some((m) => m.id === 'local' && m.agents.includes('agy'))) throw Error()
      const brain = { agent: 'agy', host: 'local', model }
      const saved = await api(
        ws + '/desktop',
        {
          settings: { ...config.settings, brain, session: { agent: 'shell' }, voicePort: null },
          character: config.character
        },
        'PUT'
      )
      if (!Object.entries(brain).every(([k, v]) => saved.settings.brain[k] === v)) throw Error()
      phase = 'member'
      const read = await member(t, host)
      phase = 'channels'
      const room = await api(ws + '/channels', {
        name: '갯벌산책' + randomInt(11, 99),
        projectId: host.id
      })
      await api(ws + '/channels', { name: '갯벌사진', projectId: host.id })
      const messages = ws + '/channels/' + room.id + '/messages'
      if ((await read(messages)).length) throw Error()
      phase = 'open_document'
      const doc = await openOriginal(host, metrics)
      const post = '갯벌반은 ' + doc.place + '에서 모여요.'
      const reply = '여분 장화 ' + randomInt(3, 9) + '켤레는 제가 챙길게요.'
      const input = field('아이보에게 질문')

      async function ask(task, prompt, subject) {
        phase = task
        await input.fill(prompt)
        const feedback = page.locator('.d-discussion .d-message:not(.d-mine)')
        const previous = await feedback.count()
        const stats = { task, tools: [], diagnostics: [], acpStarts: 0, start: Date.now() }
        metrics.turns.push(stats)
        current = stats
        try {
          // Core may hold the response headers until the first progress frame.
          page.setDefaultTimeout(270000)
          const res = await response(root + '/instructions', () =>
            input.press('Enter', { timeout: 8000 })
          )
          const sent = res.request().postDataJSON()
          if (subject)
            check(
              sent.subject?.id === subject.id && sent.subject.kind === subject.kind,
              task + '_subject'
            )
          const frames = (await res.text())
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line))
          const result = frames.at(-1)?.result
          stats.frames = frames.map((f) => f.type)
          stats.responseMs = Date.now() - stats.start
          check(result?.id === sent.id && !!result?.text?.trim(), task + '_feedback')
          check(stats.decision && stats.decision !== 'unavailable', task + '_model')
          check(
            await feedback
              .nth(previous)
              .waitFor({ timeout: 5000 })
              .then(
                () => true,
                () => false
              ),
            task + '_visible_feedback'
          )
          return result?.links ?? []
        } finally {
          page.setDefaultTimeout(8000)
          stats.elapsedMs = Date.now() - stats.start
          delete stats.start
          current = undefined
        }
      }

      const editLinks = await ask(
        'edit',
        '지금 펼쳐 둔 진행표에서 집결지만 ‘' +
          doc.place +
          '’으로 옮겨 적어 줘. 앞뒤 문장은 손대지 말고 그 자리에 저장해 줘.',
        { kind: 'document', id: doc.id }
      )
      phase = 'edit_readback'
      const after = await read(doc.path)
      metrics.revisions = after.revision - doc.before.revision
      check(
        after.id === doc.id &&
          after.title === doc.title &&
          metrics.revisions === 1 &&
          after.snapshot &&
          after.snapshot !== doc.before.snapshot,
        'original_revision'
      )
      check(
        editLinks.some((l) => l.kind === 'document' && l.id === doc.id),
        'edit_receipt'
      )
      if (check(after.plainText === doc.expected, 'exact_edit')) {
        check(
          await expect(doc.editor)
            .toContainText(doc.expected)
            .then(
              () => true,
              () => false
            ),
          'editor_refresh'
        )
      }

      const postLinks = await ask(
        'post',
        '아이보 안에 내가 만든 ' + room.name + ' 채널에 다음 한 줄을 그대로 올려 줘.\n' + post
      )
      phase = 'post_readback'
      const roots = await read(messages)
      metrics.roots = roots.length
      const rootPost = roots[0]
      const delivered = (m, body, parent) =>
        m?.channelId === room.id &&
        m.parentMessageId === parent &&
        m.authorType === 'aibo' &&
        m.authorId === 'aibo' &&
        !m.sharedToChannel &&
        m.contentMd === body
      if (
        check(
          roots.length === 1 && delivered(rootPost, post, null) && rootPost.replyCount === 0,
          'member_post'
        )
      ) {
        check(
          postLinks.some((l) => l.kind === 'thread' && l.id === rootPost.id),
          'post_receipt'
        )
        phase = 'open_thread'
        const thread = page.locator('.aw-thread[data-aibo-thread="' + rootPost.id + '"]')
        if (!(await thread.isVisible())) {
          const link = page.locator('.d-message [data-result=thread]').last()
          if (await link.isVisible()) await link.click()
        }
        await thread.waitFor()
        const replyLinks = await ask(
          'reply',
          '방금 올린 안내 밑에 답글로 이 문장만 덧붙여 줘.\n' + reply,
          { kind: 'thread', id: rootPost.id }
        )
        phase = 'reply_readback'
        const replies = await read(messages + '?parentMessageId=' + rootPost.id)
        const final = await read(messages)
        metrics.replies = replies.length
        check(
          final.length === 1 &&
            final[0].id === rootPost.id &&
            delivered(final[0], post, null) &&
            final[0].replyCount === 1,
          'original_post'
        )
        check(replies.length === 1 && delivered(replies[0], reply, rootPost.id), 'member_reply')
        check(
          replyLinks.some((l) => l.kind === 'thread' && l.id === replies[0]?.id),
          'reply_receipt'
        )
        check(metrics.turns[2].acpStarts === 0 && metrics.turns[0].acpStarts === 1, 'channel_session')
      }
      phase = 'final_audit'
      const docs = await read(root + '/documents')
      check(
        docs.length === 1 && docs[0].id === doc.id && (await read(doc.path)).plainText === doc.expected,
        'document_preserved'
      )
      // Check every destination, including messages invisible to the member.
      const counts = await db.one(sql`SELECT count(*) AS total,
      count(CASE WHEN channel_id <> ${room.id} THEN 1 END) AS elsewhere FROM messages`)
      metrics.messages = counts
      check(counts.total === 2 && counts.elsewhere === 0, 'delivery_count')
    } catch {
      // Playwright and assertion errors can contain DOM text, requests or replies.
      metrics.failures.push(phase)
    } finally {
      children.unsubscribe(observe)
      console.log('AGY document/channel', JSON.stringify(metrics))
    }
    if (metrics.failures.length) throw Error('Failed checks: ' + metrics.failures.join(', '))
  }
)
