import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { unzipSync, strFromU8 } from 'fflate'
import { XMLValidator } from 'fast-xml-parser'
import { makeDocument } from '../src/main/publish'
import { hasPublishTable, type DocumentFormat } from '../src/shared/publish'
import { officeText } from '../src/main/workroom/office'
import { Workroom } from '../src/main/workroom'
import type { RoomPreview } from '../src/shared/workroom'

const title = '검토 <실험> & 의견'
const source = [
  '# 검토 <실험> & 의견',
  '',
  '## 개선 계획',
  '',
  '이번에는 **업무 흐름**과 *확인 기준*을 점검합니다.',
  '',
  '3. 첫 단계',
  '4. 다음 단계',
  '   - 항목의 세부 사항',
  '',
  '> 중요한 주의점',
  '',
  '## 분기 [비용] / 보고',
  '',
  '| 업무 | 단가 | 수량 |',
  '| --- | ---: | ---: |',
  '| **배송** | **10.1** | 2 |',
  '| 재고 | 2.2 | 3 |',
  '',
  '## 분기 [비용] / 보고',
  '',
  '| 원본 코드 | 표시할 글 |',
  '| --- | --- |',
  '| 00074 | =SUM(A1:A3) |',
  '| +113 | @메뉴 |',
  '| -0 | +계산 |'
].join('\n')

async function open(format: DocumentFormat, markdown = source, name = title) {
  const bytes = await makeDocument(format, name, markdown)
  const parts = Object.fromEntries(
    Object.entries(unzipSync(bytes)).map(([path, raw]) => [path, strFromU8(raw)])
  )
  assert.ok(parts['[Content_Types].xml'])
  assert.ok(parts['_rels/.rels'])
  for (const [path, xml] of Object.entries(parts)) {
    assert.equal(XMLValidator.validate(xml), true, path + ' should contain valid XML')
    assert.doesNotMatch(xml, /<!DOCTYPE|<!ENTITY|TargetMode="External"/i)
    assert.doesNotMatch(path, /vbaProject|embeddings|activeX|externalLinks/i)
    if (path.endsWith('.rels')) {
      const dir = posix.dirname(posix.dirname(path))
      for (const [, target] of xml.matchAll(/ Target="([^"]+)"/g)) {
        const part = posix.normalize(posix.join(dir, target))
        assert.ok(parts[part], path + ' should point to an existing part ' + part)
      }
    }
  }
  return { bytes, parts }
}

test('table detection uses the same Markdown grammar as publishing', async () => {
  assert.equal(hasPublishTable(source), true)
  assert.equal(hasPublishTable('내용에 | 기호만 있음'), false)
  assert.equal(hasPublishTable('| | |\n| --- | --- |'), false)
  assert.equal(hasPublishTable('~~~\n항목 | 금액\n--- | ---\n가 | 13\n~~~'), false)
  assert.equal(hasPublishTable('> 항목 | 금액\n> --- | ---\n> 가 | 13'), true)
  await assert.rejects(makeDocument('xlsx', '항목', '표가 없는 글'), /표가 없/)
  await assert.rejects(makeDocument('pptx', '항목', '  '), /비어/)
  await assert.rejects(makeDocument('docx', '항목', '\x00'), /문자/)
  await assert.rejects(makeDocument('docx', '\ud833', '테스트'), /제목/)
  await assert.rejects(makeDocument('docx', '메모', 'x'.repeat(120001)), /120,000/)
  await assert.rejects(makeDocument('other' as DocumentFormat, '메모', '내용'), /형식/)
})

test('DOCX uses native numbering, title styles, repeated table headers, editable runs and a page field', async () => {
  const { parts, bytes } = await open('docx')
  const word = parts['word/document.xml']
  assert.match(word, /검토 &lt;실험&gt; &amp; 의견/)
  assert.match(word, /<w:pStyle w:val="Heading2"\/>/)
  assert.match(word, /<w:numPr>/)
  assert.match(parts['word/numbering.xml'], /<w:startOverride w:val="3"/)
  assert.equal(word.match(/<w:tblHeader\/>/g)?.length, 2)
  assert.match(word, /<w:i\/>/)
  assert.match(word, /<w:b\/>/)
  assert.match(word, /C34C2C/)
  assert.match(parts['word/footer1.xml'], /w:instr="PAGE"/)
  assert.doesNotMatch(word, /w:type="page"/)
  const visible = officeText('docx', Buffer.from(bytes)).text
  for (const text of [title, '업무 흐름', '주의점', '세부 사항', '10.1', '00074', '=SUM(A1:A3)'])
    assert.ok(visible.includes(text))
  assert.equal(visible.split(title).length, 2)
})

test('XLSX names stay unique, identifiers remain literal and amounts are numeric', async () => {
  const { parts, bytes } = await open('xlsx')
  const book = parts['xl/workbook.xml']
  assert.match(book, /<sheet name="분기 비용 보고"/)
  assert.match(book, /<sheet name="분기 비용 보고 \(2\)"/)
  const first = parts['xl/worksheets/sheet1.xml']
  assert.match(first, /state="frozen"/)
  assert.match(first, /<autoFilter ref="A1:C3"/)
  assert.match(first, /t="n"><v>10.1<\/v>/)
  assert.match(first, /r="B2" s="12" t="n"/)
  const second = parts['xl/worksheets/sheet2.xml']
  assert.doesNotMatch(second, /<f(?: |>)/)
  for (const text of ['00074', '=SUM(A1:A3)', '+113', '@메뉴', '-0', '+계산']) {
    assert.ok(second.includes('t="inlineStr"><is><t>' + text + '</t>'))
  }
  const view = officeText('xlsx', Buffer.from(bytes))
  assert.deepEqual(view.table?.totals, [
    { column: '단가', count: 2, sum: '12.3' },
    { column: '수량', count: 2, sum: '5' }
  ])
  assert.match(view.warnings.join(' '), /첫 번째/)
})

test('PPTX contains editable native tables with resolved layouts and bounded shape geometry', async () => {
  const { parts, bytes } = await open('pptx')
  const slides = Object.entries(parts)
    .filter(([path]) => /^ppt\/slides\/slide\d+\.xml$/.test(path))
    .map(([, xml]) => xml)
  assert.ok(slides.length >= 2)
  assert.match(slides.join(''), /uri="http:\/\/schemas.openxmlformats.org\/drawingml\/2006\/table"/)
  assert.match(slides.join(''), /<a:tbl>/)
  assert.match(slides.join(''), /C34C2C/)
  for (const slide of slides) {
    assert.doesNotMatch(slide, /NaN|Infinity|<p:pic>/)
    const ids = [...slide.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => Number(m[1]))
    assert.equal(ids.length, new Set(ids).size)
    const bounds = [
      ...slide.matchAll(/<a:off x="(-?\d+)" y="(-?\d+)"\/><a:ext cx="(-?\d+)" cy="(-?\d+)"\/>/g)
    ]
    assert.ok(bounds.length >= 5)
    for (const match of bounds.slice(1)) {
      const [x, y, width, height] = match.slice(1).map(Number)
      assert.ok(x >= 0 && y >= 0 && width > 0 && height > 0)
      assert.ok(x + width <= 960 * 12700)
      assert.ok(y + height <= 540 * 12700)
    }
  }
  const result = officeText('pptx', Buffer.from(bytes))
  for (const name of ['개선 계획', '첫 단계', '세부 사항', '중요한 주의점', '재고', '=SUM(A1:A3)'])
    assert.ok(result.text.includes(name))
})

test('Korean long copy and multi-slide rows retain their text and repeat the table header', async () => {
  const prose = '앞부분부터 긴 한글 낱말을 확인합니다. '.repeat(57)
  const rows = Array.from(
    { length: 29 },
    (_, i) =>
      '| 자료-' +
      String(i + 1).padStart(2, '0') +
      ' | ' +
      (i === 4 ? '긴 설명 '.repeat(215) : '확인') +
      ' |'
  )
  const content = [
    '# 긴 문서',
    '',
    '## 업무',
    '',
    '## 검토',
    '',
    prose,
    '',
    '## 표',
    '',
    '| 자료명 | 설명 |',
    '| --- | --- |',
    ...rows,
    '',
    '## 마지막',
    '',
    '문서 끝'
  ].join('\n')
  const { bytes, parts } = await open('pptx', content, '긴 문서')
  const visible = officeText('pptx', Buffer.from(bytes)).text
  assert.ok(visible.includes('업무 · 검토'))
  // Cross-page sentences are interrupted by slide numbering in the workroom transcript.
  // Compare the editable body text directly to ensure no character was dropped.
  const slides = Object.values(parts).filter((xml) => xml.includes('<p:sld '))
  const text = (xml: string) =>
    [...xml.matchAll(/<a:t>(.*?)<\/a:t>/g)]
      .map((m) => m[1])
      .join('')
      .replace(/\s/g, '')
  const paragraphs = slides
    .flatMap((slide) =>
      [...slide.matchAll(/<p:sp>.*?<\/p:sp>/g)]
        .filter(([shape]) => shape.includes('name="본문"'))
        .map(([shape]) => text(shape))
    )
    .join('')
  assert.equal(paragraphs, prose.replace(/\s/g, '') + '문서끝')
  const values = slides
    .flatMap((slide) =>
      [...slide.matchAll(/<a:tbl>.*?<\/a:tbl>/g)].flatMap(([table]) =>
        [...table.matchAll(/<a:tr .*?<\/a:tr>/g)].slice(1).map(([row]) => text(row))
      )
    )
    .join('')
  assert.equal(values.split('긴설명').length - 1, 215)
  assert.ok(visible.includes('문서 끝'))
  assert.equal(visible.match(/자료-\d\d/g)?.length, 29)
  assert.ok(visible.split('자료명').length > 3)
  for (const slide of slides)
    assert.match(slide, /<p:cNvPr id="10" name="(?:본문|표 |소제목|목록 기호|인용 표시|코드)/)
})

test('wide tables split horizontally while preserving a key column and the final value', async () => {
  const row = (values: string[]) => '| ' + values.join(' | ') + ' |'
  const body = [
    row(Array.from({ length: 10 }, (_, i) => '항목' + (i + 1))),
    row(new Array(10).fill('---')),
    row(['첫값', '2', '3', '4', '5', '6', '7', '8', '9', '끝값'])
  ].join('\n')
  for (const format of ['docx', 'pptx'] as const) {
    const { bytes } = await open(format, body)
    const text = officeText(format, Buffer.from(bytes)).text
    assert.equal(text.split('첫값').length, 3)
    assert.ok(text.includes('끝값'))
  }
})

test('raw HTML, network destinations and embedded objects cannot become active content', async () => {
  const md = [
    '[보고서](https://example.invalid/hidden-route)',
    '',
    '![그림 설명](file:///mock/source/never-read.png)',
    '',
    '<script>ignoredMarkup()</script>',
    '',
    '| 값 | 설명 |',
    '| --- | --- |',
    '| =2+2 | [설명](https://example.invalid/never-read) |'
  ].join('\n')
  for (const format of ['docx', 'pptx', 'xlsx'] as const) {
    const { parts } = await open(format, md)
    const all = Object.values(parts).join('')
    assert.doesNotMatch(all, /example\.invalid|never-read|ignoredMarkup|file:\/\/\/|<f>/)
    assert.match(all, /=2\+2/)
  }
})

test('published files can be imported, previewed and attached in an independent workroom', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'aibo-publication-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const room = new Workroom(join(tmp, 'copies'))
  for (const ext of ['docx', 'pptx', 'xlsx'] as const) {
    const path = join(tmp, '검토.' + ext)
    await writeFile(path, await makeDocument(ext, title, source))
    const [file] = await room.importPaths('sample', [path])
    const result = (await room.invoke('files:preview', file)) as RoomPreview
    assert.equal(result.file.canAttach, true)
    assert.ok(result.text.includes('배송'))
    assert.equal(await room.readText('sample', file.id, 1), result.text)
  }
})
