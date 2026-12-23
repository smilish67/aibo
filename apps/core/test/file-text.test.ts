import assert from 'node:assert/strict'
import { test } from 'node:test'
import { plain, textOf } from '../src/assistant/file-text.ts'
import { excel, hangulFile, line, word, zip } from './office-files.ts'

test('a Word file keeps its headings, tables and marks that are not letters', async () => {
  const text = await textOf(
    await word(
      line('출시 계획', 'Heading1') +
        line('R&amp;D 예산 &lt;초안&gt;') +
        `<w:tbl><w:tr><w:tc>${line('항목')}</w:tc><w:tc>${line('금액')}</w:tc></w:tr>` +
        `<w:tr><w:tc>${line('음성')}</w:tc><w:tc>${line('350000')}</w:tc></w:tr></w:tbl>`
    )
  )
  assert.match(text!, /# 출시 계획\n+R&D 예산 <초안>/)
  assert.match(text!, /\| 항목 \| 금액 \|\n\| --- \| --- \|\n\| 음성 \| 350000 \|/)
})

test('a sheet says which column and row a value stands in', async () => {
  const text = await textOf(
    await excel([
      ['항목', '금액'],
      ['서버', 1200000],
      ['', 7.5]
    ])
  )
  assert.match(text!, /## 비용/)
  assert.match(text!, /A\tB/)
  assert.match(text!, /2\t서버\t1200000/)
  assert.match(text!, /3\t\t7\.5/)
})

test('Hangul files, new and old', async () => {
  const p = (text: string) => `<hp:p><hp:run><hp:t>${text}</hp:t></hp:run></hp:p>`
  assert.match(
    (await textOf(
      await zip({
        mimetype: 'application/hwp+zip',
        'Contents/section0.xml': `<hs:sec xmlns:hs="s" xmlns:hp="p">${p('회의록')}${p('다음 주에 결정')}</hs:sec>`
      })
    ))!,
    /회의록\n+다음 주에 결정/
  )
  assert.equal(await textOf(hangulFile(['회의록', '예산은 350000원'])), '회의록\n예산은 350000원')
})

test('old encodings are told apart by their letters, and what holds no text says so', async () => {
  const old = Buffer.from('b3bbc0cf20c8b8c0c7b4c220bfc0c0fc203130bdc3bfa120bdc3c0dbc7d5b4cfb4d9', 'hex')
  assert.equal(plain(old), '내일 회의는 오전 10시에 시작합니다')
  assert.equal(plain(Buffer.from('\ufeffgrüße', 'utf16le')), 'grüße')
  assert.equal(plain(Buffer.from([0, 1, 2, 3, 0, 255, 254, 0, 7, 0])), undefined)
  assert.equal(await textOf(await zip({ 'a.bin': 'x' })), undefined)
  // Broken in the middle, it is not read half.
  await assert.doesNotReject(textOf((await word(line('끊긴 파일'))).subarray(0, 120)))
})
