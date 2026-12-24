import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { circling, straight } from '../src/assistant/circling.ts'

/** After how many letters it is noticed, when they arrive in pieces. */
function noticed(text: string, piece = 37) {
  const round = circling()
  for (let at = 0; at < text.length; at += piece)
    if (round(text.slice(at, at + piece))) return at + piece
}

test('the same thing over and over is noticed soon, however long it is', () => {
  const before = Array.from({ length: 400 }, (_, i) => `${i}번째 줄`).join('\n')
  for (const unit of ['</view>', '네', '이 문장을 계속 써요. '.repeat(8), ' \n'])
    assert.ok(noticed(before + unit.repeat(9000 / unit.length))! < before.length + 3700, unit)
})

test('only what came before it is left', () => {
  assert.equal(straight('다 썼어요.\n' + '</view>'.repeat(500)), '다 썼어요.\n')
  assert.equal(straight('네. '.repeat(1200)), '')
  for (const text of ['', '다 썼어요.', '네. 네. 네.']) assert.equal(straight(text), text)
})

test('what somebody would write is left alone', async () => {
  const read = (name: string) => readFile(new URL(name, import.meta.url), 'utf8')
  const table = Array.from({ length: 300 }, (_, i) => `| ${i + 1} | 예정 | 담당 없음 |`).join('\n')
  const form = '| 이름 | 날짜 | 메모 |\n| --- | --- | --- |\n' + '|  |  |  |\n'.repeat(60)
  for (const text of [table, form + table, await read('./makings.test.ts'), await read('./live.ts')])
    assert.equal(noticed(text), undefined)
})
