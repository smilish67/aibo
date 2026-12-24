import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { BoardCard } from '@aibo/protocol'
import { sql } from '../db/connect.ts'
import { installDesk } from '../src/desk/index.ts'
import { covers } from '../src/desk/board.ts'
import { fixture } from './fixture.ts'

const place = ({ x, y, width, height }: BoardCard) => ({
  x,
  y,
  width: width ?? null,
  height: height ?? null
})

test('what a researcher wrote becomes a page of its own', async (t) => {
  const f = await fixture(t, [installDesk])
  const root = f.base + '/projects/' + f.p
  const api = async (path: string, method: 'GET' | 'POST' = 'GET', payload?: object, status = 200) => {
    const result = await f.app.inject({ method, url: root + path, payload })
    assert.equal(result.statusCode, status, method + ' ' + path + ' ' + result.body)
    return result.json()
  }
  const found = [
    '# 요금 비교',
    '정률이 싸다.',
    '- [가](https://a.example/price) 3%\n- `fee()` 는 그대로',
    '## 표',
    '| 업체 | 수수료 |\n| --- | --- |\n| 가 | 3% |',
    '```js\nconst fee = 0.03\n```'
  ].join('\n\n')
  const sources = [{ url: 'https://a.example/price', title: '가 요금', image: 'abc' }]
  const page = await api('/documents', 'POST', { title: '결제 업체' })
  const map = {
    state: 'done',
    branches: [
      { id: 'b1', title: '요금 비교', state: 'found', way: [], found, sources },
      { id: 'b2', title: '빈 곳', state: 'failed', way: [], sources: [] }
    ]
  }
  await f.db.rows(sql`UPDATE board_cards SET payload_json=${JSON.stringify({ title: '결제 업체', map })}
    WHERE id=${page.id}`)
  const cards = async () => (await api('/board')) as BoardCard[]
  const lift = (branch: string, status?: number) =>
    api('/documents/' + page.id + '/branches/' + branch, 'POST', undefined, status)

  await t.test('with its words and sources, clear of the unfolded map', async () => {
    const made = await lift('b1')
    assert.equal(made.title, '요금 비교')
    const all = await cards()
    const card = all.find((c) => c.id === made.id)!
    const from = all.find((c) => c.id === page.id)!
    const text = String(card.payload.text)
    // The first line only repeats the title, so it does not stand twice.
    assert(!text.startsWith('#') || text.startsWith('## '), text)
    for (const part of [
      '정률이 싸다.',
      '[가](https://a.example/price) 3%',
      '`fee()`',
      '## 표',
      '| 업체 | 수수료 |',
      'const fee = 0.03'
    ])
      assert(text.includes(part), part + ' in ' + text)
    assert.deepEqual(card.payload.sources, sources)
    assert.equal(card.personal, undefined)
    assert.equal(card.y, from.y)
    assert(card.x >= from.x + 760)
    assert(!covers(place(card), place(from)))
  })

  await t.test('again, in another free place', async () => {
    const made = await lift('b1')
    const all = await cards()
    const card = all.find((c) => c.id === made.id)!
    assert(all.every((c) => c.id === card.id || !covers(place(card), place(c))))
  })

  await t.test('a personal page stays personal', async () => {
    await f.db.rows(sql`UPDATE board_cards SET personal=1 WHERE id=${page.id}`)
    const made = await lift('b1')
    assert.equal((await cards()).find((c) => c.id === made.id)!.personal, true)
    await f.db.rows(sql`UPDATE board_cards SET personal=0 WHERE id=${page.id}`)
  })

  await t.test('nothing is made of nothing, a hidden page or without the right to write', async () => {
    const count = (await cards()).length
    for (const branch of ['b2', 'b9']) assert.equal((await lift(branch, 404)).code, 'document_not_found')
    const other = randomUUID()
    await f.db.rows(
      sql`INSERT INTO users(id,email,name,password_hash) VALUES(${other},'other@example.invalid','Other','!')`
    )
    await f.db.rows(sql`UPDATE board_cards SET personal=1,created_by=${other} WHERE id=${page.id}`)
    await lift('b1', 404)
    await f.db.rows(sql`UPDATE board_cards SET personal=0,created_by=${f.u} WHERE id=${page.id}`)
    f.actor.role = 'guest'
    await lift('b1', 403)
    f.actor.role = 'owner'
    assert.equal((await cards()).length, count)
  })
})
