import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { BoardCard } from '@aibo/protocol'
import { localDay } from '../src/apps/clock.ts'
import { deeds } from '../src/arcadia/deeds.ts'
import { installArcadia } from '../src/arcadia/index.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { memoryOf } from '../src/arcadia/vault.ts'
import { installCharacters } from '../src/characters/index.ts'
import type { Actor } from '../src/contract.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installWork } from '../src/work/index.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'

test(
  'what a person chooses, throws away and takes back reaches the next conversation',
  {
    skip: process.platform === 'win32',
    timeout: 60000
  },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'aibo-taste-'))
    const restore = await fakeAgent(root)
    t.after(async () => {
      restore()
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
    })
    const { owner, project, p, w, ctx } = await live(t, [
      installWork,
      installCharacters,
      installDesk,
      installDesktop,
      installArcadia,
      installAssistant
    ])
    const base = '/api/workspaces/' + w
    const { user } = await owner.api('/api/auth/me')
    const actor = { user, workspaceId: w, role: 'owner', deviceId: owner.deviceId } as Actor
    const memory = memoryOf(ctx, actor)
    const journal = () => memory.day(localDay(new Date()))
    const ask = async (...steps: [string, unknown][]) =>
      (
        await owner.api(project + '/instructions', 'POST', {
          id: randomUUID(),
          projectId: p,
          blockIds: [],
          prompt: JSON.stringify(steps)
        })
      ).text as string
    const until = async <T>(find: () => Promise<T | undefined | false>): Promise<T> => {
      for (let i = 0; i < 100; i++) {
        const value = await find()
        if (value) return value
        await new Promise((r) => setTimeout(r, 50))
      }
      throw Error('never happened')
    }

    await t.test('the answer to a question is written down with what it was chosen from', async () => {
      const turn = ask(['ask', { question: '어떤 모양이 좋아요?', choices: ['표', '긴 글'] }])
      const open = await until(async () => (await owner.api(base + '/assistant/asks'))[0])
      await owner.api(base + '/assistant/asks/' + open.id, 'POST', { answer: '표' }, 204)
      assert.match(await turn, /The user answered: 표/)
      assert.match(await journal(), /^- 고름: 어떤 모양이 좋아요\? → 표 \(the others: 긴 글\)$/m)
    })

    await t.test('a page of a turn that is thrown away is noticed', async () => {
      await ask(['write_document', { title: '요금 정리', text: '# 결론\n\n기본 요금제로 시작해요.' }])
      const card = await until(async () =>
        ((await owner.api(project + '/board')) as BoardCard[]).find(
          (c) => c.payload.title === '요금 정리'
        )
      )
      // Left to the person a moment after the answer.
      await new Promise((r) => setTimeout(r, 300))
      await owner.api(project + '/board/trash', 'POST', {
        items: [{ id: card.id, revision: card.revision }],
        restore: false
      })
      await deeds(ctx, actor).collect()
      assert.match(await journal(), /^- 한 일: ‘요금 정리’ 문서를 지움 \(만든 지 1분/m)
    })

    await t.test('what the night or the person changed is said once, in the next turn', async () => {
      await ask([
        'remember',
        { title: '보고서는 표로', kind: 'preference', body: '표가 먼저 온다.', quote: '표가 먼저 온다' }
      ])
      const said = await ask(['told', 0])
      assert.doesNotMatch(said, /tidied up|to follow no longer/)
      await memory.save({ title: '배포는 금요일에', kind: 'decision', body: '금요일 오후에 한다.' })
      const next = await ask(['told', 0])
      assert.match(next, /Your memory was tidied up:[^]*배포는 금요일에/)
      assert.doesNotMatch(next, /보고서는 표로/)
      assert.doesNotMatch(await ask(['told', 0]), /tidied up/)
      assert.ok(await memory.archive('배포는 금요일에'))
      assert.match(await ask(['told', 0]), /Memories to follow no longer: 배포는 금요일에/)
      assert.doesNotMatch(await ask(['told', 0]), /to follow no longer/)
    })

    await t.test('Aibo forgets when asked to, and only what there is', async () => {
      assert.match(await ask(['forget', { title: '없는 기억' }]), /No memory with this title/)
      assert.match(await ask(['forget', { title: '보고서는 표로' }]), /Forgotten/)
      assert.deepEqual(
        (await memory.list()).map((m) => m.title),
        []
      )
      // It did this itself, so nobody has to tell it.
      assert.doesNotMatch(await ask(['told', 0]), /to follow no longer/)
    })
  }
)
