import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { BoardCard } from '@aibo/protocol'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installWork } from '../src/work/index.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)
const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF')

test(
  'what a person hands over is seen',
  { skip: process.platform === 'win32', timeout: 60000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'aibo-seen-'))
    const restore = await fakeAgent(root)
    t.after(async () => {
      restore()
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
    })
    const { owner, project, base, p, origin } = await live(t, [
      installWork,
      installCharacters,
      installDesk,
      installDesktop,
      installAssistant
    ])
    const access = base + '/assistant/read-access'
    async function add(name: string, bytes: Buffer) {
      const form = new FormData()
      form.set('file', new File([new Uint8Array(bytes)], name))
      const res = await fetch(origin + project + '/companion-files?requestId=' + randomUUID(), {
        method: 'POST',
        headers: { cookie: owner.cookie, origin },
        body: form
      })
      assert.equal(res.status, 200)
      return (await res.json()) as BoardCard
    }
    /** Asks something, and answers the app when it wants to know whether this may be read. */
    async function ask(cards: BoardCard[], steps: [string, unknown][], decision?: string) {
      const res = await fetch(origin + project + '/instructions', {
        method: 'POST',
        headers: {
          cookie: owner.cookie,
          origin,
          accept: 'application/x-ndjson',
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          id: randomUUID(),
          projectId: p,
          blockIds: cards.map((c) => c.id),
          prompt: JSON.stringify(steps)
        })
      })
      let wanted = 0
      let last: any
      let rest = ''
      const stream = res.body!.pipeThrough(new TextDecoderStream())
      for await (const chunk of stream as unknown as AsyncIterable<string>) {
        const lines = (rest + chunk).split('\n')
        rest = lines.pop()!
        for (const line of lines.filter(Boolean)) {
          last = JSON.parse(line)
          if (last.type !== 'read-access') continue
          wanted++
          assert.ok(decision, 'nobody expected a question')
          await owner.api(access + '/' + last.id, 'POST', { decision })
        }
      }
      return { text: String(last.result?.text ?? last.text), wanted }
    }
    const photo = await add('화이트보드.png', png)
    const paper = await add('확인서.pdf', pdf)
    const seen: [string, unknown][] = [['seen', 0]]

    await t.test('only when the person lets it be read', async () => {
      const { text, wanted } = await ask([photo], seen, 'skip')
      assert.equal(wanted, 1)
      assert.match(text, /^\s*\| 화이트보드\.png \(they didn't allow you to see it\)/)
    })
    await t.test('a picture and a page as they are, and once', async () => {
      const first = await ask([photo, paper], seen, 'allow')
      assert.equal(first.wanted, 1)
      assert.match(
        first.text,
        new RegExp(`image image/png ${png.length}, resource application/pdf ${pdf.length} \\|`)
      )
      assert.match(first.text, /화이트보드\.png \(attached here\), 확인서\.pdf \(attached here\)/)
      const second = await ask([photo], seen)
      assert.equal(second.wanted, 0)
      assert.match(second.text, /^\s*\| 화이트보드\.png \(you saw it before\)/)
      assert.match((await ask([], seen)).text, /^\s*\|\s*$/)
    })
    await t.test('and what lies on the canvas when it wants to look', async () => {
      const cards = (await ask([], [['read', { things: ['canvas'] }]])).text
      assert.match(cards, / · picture · 화이트보드\.png · -?\d+,-?\d+ · \d+×\d+/)
      assert.match(cards, / · pdf · /)
      const { text } = await ask([], [['read', { things: [paper.id] }]])
      assert.match(text, new RegExp('"seen":\\["resource application/pdf ' + pdf.length))
      assert.match((await ask([], [['read', { things: ['none'] }]])).text, /nothing called that/)
    })
    await t.test('never against the setting', async () => {
      const { binding } = await owner.api(access)
      await owner.api(access, 'PUT', { binding, category: 'file', policy: 'deny' })
      const other = await add('다른 사진.png', png)
      const { text, wanted } = await ask([other], seen)
      assert.equal(wanted, 0)
      assert.match(text, /다른 사진\.png \(they didn't allow you to see it\)/)
      assert.match((await ask([], [['read', { things: [other.id] }]])).text, /does not want/)
    })
  }
)
