// @vitest-environment happy-dom

import { strToU8, zipSync } from 'fflate'
import { expect, it } from 'vitest'
import { officeText } from './office-text'

function archive(parts: Record<string, string>, level: 0 | 6 = 6) {
  const data = Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)]))
  return Uint8Array.from(zipSync(data, { level }))
}

function read(extension: string, parts: Record<string, string>) {
  return officeText(new Blob([archive(parts)]), extension)
}

const document = 'word/document.xml'
const word = (body: string) =>
  `<w:document xmlns:w="urn:word"><w:body>${body}</w:body></w:document>`
const paragraph = (s: string) => `<w:p><w:r><w:t>${s}</w:t></w:r></w:p>`

it('keeps visible paragraphs, runs and table cells without private revisions or comments', async () => {
  const cells = ['제목', '초안'].map((s) => `<w:tc>${paragraph(s)}</w:tc>`).join('')
  expect(
    await read('docx', {
      [document]: word(`<w:p><w:r><w:t>A &amp; </w:t><w:t>B</w:t></w:r>
      <w:r><w:rPr><w:vanish/></w:rPr><w:t>hidden</w:t></w:r></w:p>
      <w:del>${paragraph('gone')}</w:del><w:tbl><w:tr>${cells}</w:tr></w:tbl>`),
      'word/comments.xml': paragraph('private')
    })
  ).toBe('A & B\n제목\t초안')
})

it('reads every HWPX section in numeric order and fails on a missing section', async () => {
  const part = (s: string) =>
    `<hs:sec xmlns:hs="urn:section" xmlns:hp="urn:para"><hp:p><hp:run><hp:t>${s}</hp:t></hp:run></hp:p></hs:sec>`
  const first = { 'Contents/section0.xml': part('처음') }
  expect(await read('hwpx', { 'Contents/section1.xml': part('다음'), ...first })).toBe('처음\n다음')
  await expect(read('hwpx', { ...first, 'Contents/section2.xml': part('마지막') })).rejects.toThrow(
    'unreadable'
  )
})

const rels = (prefix: string) => `<Relationships>
  <Relationship Id="first" Target="${prefix}1.xml"/>
  <Relationship Id="second" Target="${prefix}2.xml"/>
</Relationships>`

it('follows slide relationships in presentation order and ignores notes', async () => {
  const slide = (s: string) => `<p:sld xmlns:p="urn:slide" xmlns:a="urn:drawing"><p:cSld><p:spTree>
    <p:sp><p:txBody><a:p><a:r><a:t>${s}</a:t></a:r></a:p></p:txBody></p:sp>
    </p:spTree></p:cSld></p:sld>`
  expect(
    await read('pptx', {
      'ppt/presentation.xml':
        '<presentation xmlns:r="urn:rel"><sldIdLst><sldId r:id="second"/><sldId r:id="first"/></sldIdLst></presentation>',
      'ppt/_rels/presentation.xml.rels': rels('slides/slide'),
      'ppt/slides/slide1.xml': slide('last'),
      'ppt/slides/slide2.xml': slide('first'),
      'ppt/notesSlides/notesSlide1.xml': slide('secret')
    })
  ).toBe('first\nlast')
})

it('uses workbook order, shared strings, inline rich text and cached results only', async () => {
  expect(
    await read('xlsx', {
      'xl/workbook.xml':
        '<workbook xmlns:r="urn:rel"><sheets><sheet r:id="second"/><sheet r:id="first"/><sheet state="hidden"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': rels('/xl/worksheets/sheet'),
      'xl/sharedStrings.xml': '<sst><si><t>합계</t></si><si><t>secret</t></si></sst>',
      'xl/worksheets/sheet1.xml':
        '<worksheet><sheetData><row><c t="inlineStr"><is><r><t>확</t></r><r><t>인</t></r></is></c></row></sheetData></worksheet>',
      'xl/worksheets/sheet2.xml': `<worksheet><cols><col min="2" max="2" hidden="1"/></cols><sheetData>
       <row><c r="A1" t="s"><v>0</v></c><c r="B1"><v>42</v></c><c r="C1"><f>1+2</f><v>3</v></c></row>
       <row hidden="1"><c><v>8</v></c></row>
    </sheetData></worksheet>`
    })
  ).toBe('합계\t3\n확인')
})

it('rejects active XML, damaged member checksums and duplicate package paths', async () => {
  const xml = word(paragraph('original'))
  await expect(
    read('docx', { [document]: `<!DOCTYPE x [<!ENTITY x "secret">]>${xml}` })
  ).rejects.toThrow('unreadable')
  const corrupted = archive({ [document]: xml }, 0)
  corrupted[31 + document.length] ^= 1
  await expect(officeText(new Blob([corrupted]), 'docx')).rejects.toThrow('unreadable')
  const other = 'word/documenx.xml'
  const duplicate = archive({ [document]: xml, [other]: xml })
  const matches = Array.from(
    new TextDecoder('latin1').decode(duplicate).matchAll(/word\/documenx\.xml/gu)
  )
  for (const match of matches) {
    duplicate.set(strToU8(document), match.index)
  }
  await expect(officeText(new Blob([duplicate]), 'docx')).rejects.toThrow('unreadable')
})

it('bounds compressed input, declared expansion, actual expansion and total extracted characters', async () => {
  await expect(officeText(new Blob([new Uint8Array(8 * 1024 * 1024 + 1)]), 'docx')).rejects.toThrow(
    'limit'
  )
  for (const size of [32, 25 * 1024 * 1024]) {
    const forged = archive({ [document]: word(paragraph('x'.repeat(50000))) })
    const view = new DataView(forged.buffer)
    const central = view.getUint32(forged.length - 6, true)
    view.setUint32(22, size, true)
    view.setUint32(central + 24, size, true)
    await expect(officeText(new Blob([forged]), 'docx')).rejects.toThrow('limit')
  }
  await expect(read('docx', { [document]: word(paragraph('x'.repeat(64001))) })).rejects.toThrow(
    'limit'
  )
})

it('rejects external relationships and uncached formulas even after seeing valid rows', async () => {
  const links = 'xl/_rels/workbook.xml.rels'
  const workbook = {
    'xl/workbook.xml':
      '<workbook xmlns:r="urn:rel"><sheets><sheet r:id="first"/></sheets></workbook>',
    [links]: rels('worksheets/sheet'),
    'xl/worksheets/sheet1.xml':
      '<worksheet><sheetData><row><c><v>5</v></c></row><row><c><f>1+2</f></c></row></sheetData></worksheet>'
  }
  await expect(read('xlsx', workbook)).rejects.toThrow('unreadable')
  await expect(
    read('xlsx', {
      ...workbook,
      [links]: workbook[links].replace('Id="first"', 'Id="first" TargetMode="External"'),
      'xl/worksheets/sheet1.xml':
        '<worksheet><sheetData><row><c><v>5</v></c></row></sheetData></worksheet>'
    })
  ).rejects.toThrow('unreadable')
})
