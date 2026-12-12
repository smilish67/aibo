import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync, strToU8 } from 'fflate'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { build } from 'esbuild'
import type { Workroom } from '../src/main/workroom'
import { decodeText, preview } from '../src/main/workroom/preview'
import { contentFlags } from '../src/main/workroom/model'
import { officeText } from '../src/main/workroom/office'
import { pdfText } from '../src/main/workroom/pdf'
import { parseDelimited, roomTable } from '../src/main/workroom/table'
import type { RoomFile } from '../src/shared/workroom'

function show(name: string, bytes: Buffer, thumbnail = false) {
  const file: RoomFile = {
    id: 'mock',
    characterId: 'demo',
    name,
    group: '자료',
    revision: 1,
    size: bytes.length,
    createdAt: 0,
    updatedAt: 0,
    trashedAt: null,
    change: 'import',
    ...contentFlags(name, bytes.length, false)
  }
  return preview({ file, bytes }, thumbnail)
}
function archive(entries: Record<string, string>) {
  return Buffer.from(
    zipSync(
      Object.fromEntries(Object.entries(entries).map(([key, value]) => [key, strToU8(value)]))
    )
  )
}

test('multiline CSV, quoted separators, exact decimal and rejected inconsistent columns', async () => {
  const text = '이름,수량,비용,번호\r\n"소금 ""A""\r\n큰 것",1,"1,200.06",007\r\n후추,2,-0.03,008'
  const result = await show('비용.csv', Buffer.from(text))
  assert.equal(result.text, text)
  assert.equal(result.table?.rows[0][0], '소금 "A"\r\n큰 것')
  assert.deepEqual(result.table?.totals, [
    { column: '수량', count: 2, sum: '3' },
    { column: '비용', count: 2, sum: '1200.03' }
  ])
  assert.equal(roomTable(parseDelimited('비용\n0.1\n0.2', ',')).totals[0].sum, '0.3')
  assert.throws(() => parseDelimited('"oops', ','))
  assert.throws(() => roomTable([['a'], ['b', 'c']]))
  const uneven = await show('비용.tsv', Buffer.from('날짜\t비용\n99'))
  assert.equal(uneven.table, undefined)
  assert.match(uneven.warnings[0], /열 개수/)
})

test('safe text decoding, no HTML rendering or mismatched image signature', async () => {
  assert.equal(decodeText(Buffer.from([0xc7, 0xd1, 0xb1, 0xdb])).text, '한글')
  const readonly = await show('자막.srt', Buffer.from('\ufeff테스트', 'utf16le'))
  assert.equal(readonly.text, '테스트')
  assert.equal(readonly.file.canEdit, false)
  const broken = await show('제목.txt', Buffer.from([0, 1, 2]))
  assert.equal(broken.file.canAttach, false)
  const fake = await show('이미지.png', Buffer.from('<svg />'))
  assert.equal(fake.imageUrl, undefined)
  assert.equal(fake.file.canAttach, false)
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  )
  const image = await show('작은.png', png, true)
  assert.deepEqual(image.dimensions, { width: 1, height: 1 })
  assert.equal(image.imageUrl, 'data:image/png;base64,' + png.toString('base64'))
  assert.equal(image.text, '')
  assert.equal(image.file.canAttach, false)
  assert.equal((await show('가짜.jpg', png)).imageUrl, undefined)
})

test('DOCX body and table only. Tracking, macros, entities and unsafe ZIP entries are refused', async () => {
  const word = (body: string) => '<w:document><w:body>' + body + '</w:body></w:document>'
  const para = (text: string) => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>'
  const doc = word(
    para('공개 &amp; 내역') +
      '<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>제외</w:t></w:r></w:p>' +
      '<w:tbl><w:tr><w:tc>' +
      para('값') +
      '</w:tc></w:tr></w:tbl>'
  )
  const read = (xml: string, extra: Record<string, string> = {}) =>
    officeText('docx', archive({ 'word/document.xml': xml, ...extra }))
  assert.equal(read(doc, { 'word/comments.xml': para('비고') }).text, '공개 & 내역\n값')
  assert.equal(
    (await show('프로젝트.docx', archive({ 'word/document.xml': doc }))).text,
    '공개 & 내역\n값'
  )
  assert.throws(
    () => read(doc, { 'word/styles.xml': '<w:styles><w:style><w:vanish/></w:style></w:styles>' }),
    /숨긴/
  )
  assert.throws(() => read(word('<w:del>' + para('전') + '</w:del>')), /변경 추적/)
  assert.throws(() => read(doc, { 'word/vbaProject.bin': 'data' }), /매크로/)
  assert.throws(() => read(doc, { '../other.xml': 'data' }))
  assert.throws(() => read('<!DOCTYPE a [<!ENTITY x "bad">]>' + doc), /XML/)
  assert.throws(() =>
    read(doc, { '[Content_Types].xml': '<Types><Override ContentType="macroEnabled"/></Types>' })
  )
  const inflated = archive({ 'word/document.xml': doc })
  const central = inflated.indexOf(Buffer.from([0x50, 0x4b, 1, 2]))
  inflated.writeUInt32LE(128 * 1024 * 1024, central + 24)
  assert.throws(() => officeText('docx', inflated), /압축/)
  const corrupt = archive({ 'word/document.xml': doc })
  corrupt.writeUInt32LE(0, corrupt.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 16)
  const rejected = await show('손상.docx', corrupt)
  assert.equal(rejected.file.canAttach, false)
  assert.equal(rejected.text, '')
})

test('HWPX reads only linked sections in spine order, including tables', async () => {
  const manifest =
    '<opf:package><opf:manifest><opf:item id="s" href="Contents/section0.xml"/><opf:item id="t" href="section1.xml"/></opf:manifest>' +
    '<opf:spine><opf:itemref idref="t"/><opf:itemref idref="s"/></opf:spine></opf:package>'
  const p = (value: string) => '<hp:p><hp:run>' + value + '</hp:run></hp:p>'
  const parts = {
    mimetype: 'application/hwp+zip',
    'Contents/content.hpf': manifest,
    'Contents/section0.xml':
      '<hs:sec>' +
      p(
        '<hp:tbl><hp:tr><hp:tc><hp:subList>' +
          p('<hp:t>표</hp:t>') +
          '</hp:subList></hp:tc></hp:tr></hp:tbl>'
      ) +
      '</hs:sec>',
    'Contents/section1.xml':
      '<hs:sec>' +
      p('<hp:t>일&#xC815;<hp:lineBreak/>공유</hp:t><hp:ctrl><hp:t>메모</hp:t></hp:ctrl>') +
      '</hs:sec>',
    'Contents/section2.xml': '<hs:sec>' + p('<hp:t>제외</hp:t>') + '</hs:sec>'
  }
  const result = officeText('hwpx', archive(parts))
  assert.equal(result.text, '[구역 1]\n일정\n공유\n\n[구역 2]\n표')
  assert.throws(
    () =>
      officeText(
        'hwpx',
        archive({ ...parts, 'Contents/section1.xml': '<hs:sec><hp:insertBegin/></hs:sec>' })
      ),
    /변경 추적/
  )
  assert.match((await show('예전.hwp', Buffer.from('abc'))).warnings[0], /HWPX/)
})

const relation = (id: string, type: string, target: string) =>
  '<Relationship Id="' +
  id +
  '" Target="' +
  target +
  '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/' +
  type +
  '"/>'
test('PPTX page order, slide visibility, presenter notes, invisible and off-screen shapes', () => {
  const shape = (value: string, style = '', prop = '') =>
    '<p:sp>' +
    prop +
    '<p:txBody><a:p><a:r>' +
    style +
    '<a:t>' +
    value +
    '</a:t></a:r></a:p></p:txBody></p:sp>'
  const slide = (shapes: string, visibility = '') =>
    '<p:sld ' + visibility + '><p:cSld><p:spTree>' + shapes + '</p:spTree></p:cSld></p:sld>'
  const deck = {
    'ppt/presentation.xml':
      '<p:presentation><p:sldIdLst><p:sldId r:id="b"/><p:sldId r:id="a"/></p:sldIdLst><p:sldSz cx="800" cy="400"/></p:presentation>',
    'ppt/_rels/presentation.xml.rels':
      '<Relationships>' +
      relation('a', 'slide', 'slides/slide1.xml') +
      relation('b', 'slide', 'slides/slide2.xml') +
      '</Relationships>',
    'ppt/slides/slide1.xml': slide(shape('비공개'), 'show="0"'),
    'ppt/slides/slide2.xml': slide(
      shape('공개') +
        shape('제외', '<a:rPr><a:noFill/></a:rPr>') +
        shape('숨김', '', '<p:nvSpPr><p:cNvPr hidden="1"/></p:nvSpPr>') +
        shape(
          '바깥',
          '',
          '<p:spPr><a:xfrm><a:off x="850" y="5"/><a:ext cx="20" cy="90"/></a:xfrm></p:spPr>'
        )
    ),
    'ppt/notesSlides/notesSlide2.xml': '발표자 메모'
  }
  const result = officeText('pptx', archive(deck))
  assert.equal(result.text, '[슬라이드 1]\n공개')
  assert.match(result.warnings.join(' '), /노트/)
  assert.match(result.warnings.join(' '), /숨긴 슬라이드/)
})

test('XLSX uses first visible worksheet, ignores hidden data and refuses formula cells', () => {
  const parts = {
    'xl/workbook.xml':
      '<workbook><sheets><sheet r:id="b" state="veryHidden"/><sheet r:id="a"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<Relationships>' + relation('a', 'worksheet', 'worksheets/sheet1.xml') + '</Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>금액</t></si><si><t>제외</t></si></sst>',
    'xl/worksheets/sheet1.xml':
      '<worksheet><cols><col min="2" max="2" hidden="1"/></cols><sheetData>' +
      '<row><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
      '<row><c r="A2"><v>30</v></c></row><row hidden="1"><c r="A3"><v>90</v></c></row></sheetData></worksheet>'
  }
  const result = officeText('xlsx', archive(parts))
  assert.equal(result.text, '금액\n30')
  assert.equal(result.table?.totals[0].sum, '30')
  assert.throws(
    () =>
      officeText(
        'xlsx',
        archive({
          ...parts,
          'xl/styles.xml': '<styleSheet><numFmt formatCode=";;;"/></styleSheet>'
        })
      ),
    /숨기는/
  )
  parts['xl/worksheets/sheet1.xml'] = parts['xl/worksheets/sheet1.xml'].replace(
    '<v>30',
    '<f>3*10</f><v>30'
  )
  assert.throws(() => officeText('xlsx', archive(parts)), /수식/)
})

function simplePdf() {
  const commands = 'BT /F1 14 Tf 20 70 Td (Local paper) Tj ET\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 160 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + commands.length + ' >>\nstream\n' + commands + 'endstream'
  ]
  let text = '%PDF-1.4\n'
  const offsets = ['0000000000 65535 f ']
  objects.forEach((object, i) => {
    offsets.push(String(text.length).padStart(10, '0') + ' 00000 n ')
    text += i + 1 + ' 0 obj\n' + object + '\nendobj\n'
  })
  const xref = text.length
  text +=
    'xref\n0 6\n' +
    offsets.join('\n') +
    '\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' +
    xref +
    '\n%%EOF\n'
  return Buffer.from(text, 'ascii')
}

test('PDF worker extracts local text and rejects invalid files', async () => {
  const result = await pdfText(simplePdf())
  assert.equal(result.text, '[1쪽]\nLocal paper')
  assert.equal(result.missing, 0)
  assert.equal(result.pages, 1)
  const page = await pdfText(simplePdf(), 1)
  assert.match(page.pageImage ?? '', /^data:image\/png;base64,iVBOR/)
  assert.equal(page.text, '')
  await assert.rejects(pdfText(simplePdf(), 2), /쪽/)
  await assert.rejects(pdfText(Buffer.from('not a PDF')), /PDF/)
})

test('the packaged CJS entry loads a sibling Office worker without relying on tsx or Electron', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'aibo-office-cjs-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  await build({
    entryPoints: {
      index: 'src/main/workroom/index.ts',
      'workroom-office': 'src/main/workroom/office-worker.ts'
    },
    outdir: folder,
    outExtension: { '.js': '.cjs' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    minify: true,
    target: 'node22',
    external: ['electron', 'pdfjs-dist', 'pdfjs-dist/*']
  })
  const require = createRequire(join(folder, 'index.cjs'))
  const module = require('./index.cjs') as { Workroom: typeof Workroom }
  const room = new module.Workroom(join(folder, 'store'))
  const doc = join(folder, '검토.docx')
  await writeFile(
    doc,
    archive({
      'word/document.xml':
        '<w:document><w:body><w:p><w:r><w:t>확인</w:t></w:r></w:p></w:body></w:document>'
    })
  )
  const [file] = await room.importPaths('demo', [doc])
  assert.equal(await room.readText('demo', file.id, 1), '확인')
})
