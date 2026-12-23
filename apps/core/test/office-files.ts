import { buffer } from 'node:stream/consumers'
import { ZipFile } from 'yazl'

// Small files of the kinds offices write, built here so that no real document lies in the project.
export async function zip(files: Record<string, string>) {
  const out = new ZipFile()
  for (const [name, text] of Object.entries(files)) out.addBuffer(Buffer.from(text), name)
  out.end()
  return buffer(out.outputStream)
}
const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
export const word = (body: string) =>
  zip({
    '[Content_Types].xml': '<Types/>',
    'word/styles.xml': `<w:styles ${w}><w:style w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style></w:styles>`,
    'word/document.xml': `<w:document ${w}><w:body>${body}</w:body></w:document>`
  })
export const line = (text: string, style = '') =>
  `<w:p>${style && `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`}<w:r><w:t>${text}</w:t></w:r></w:p>`
export const excel = (rows: (string | number)[][], name = '비용') =>
  zip({
    '[Content_Types].xml': '<Types/>',
    'xl/workbook.xml': `<workbook xmlns:r="r"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${rows
      .map(
        (row, y) =>
          `<row r="${y + 1}">${row
            .map((cell, x) => {
              const at = `r="${String.fromCharCode(65 + x)}${y + 1}"`
              return typeof cell === 'number'
                ? `<c ${at}><v>${cell}</v></c>`
                : `<c ${at} t="inlineStr"><is><t>${cell}</t></is></c>`
            })
            .join('')}</row>`
      )
      .join('')}</sheetData></worksheet>`
  })

/** A .hwp file: a container with a small file system inside, holding records. */
export function hangulFile(paragraphs: string[]) {
  const none = 0xffffffff
  const record = (text: string) => {
    const body = Buffer.from(text + '\r', 'utf16le')
    const head = Buffer.alloc(4)
    head.writeUInt32LE(67 | (body.length << 20))
    return Buffer.concat([head, body])
  }
  const about = Buffer.alloc(256)
  about.write('HWP Document File')
  const section = Buffer.concat(paragraphs.map(record))
  const pad = (data: Buffer, size: number) =>
    Buffer.concat([data, Buffer.alloc((size - (data.length % size)) % size)])
  // Sector 0 holds the list, 1 the names, and then come the two files.
  const parts = [pad(about, 512), pad(section, 512)]
  const list = Buffer.alloc(512, 0xff)
  list.writeUInt32LE(0xfffffffd, 0)
  list.writeUInt32LE(0xfffffffe, 4)
  let next = 2
  const starts = parts.map((part) => {
    const first = next
    for (let left = part.length / 512; left > 0; left--)
      list.writeUInt32LE(left === 1 ? 0xfffffffe : next + 1, next++ * 4)
    return first
  })
  const entry = (
    name: string,
    type: number,
    child: number,
    right: number,
    first: number,
    size: number
  ) => {
    const row = Buffer.alloc(128)
    row.write(name, 'utf16le')
    row.writeUInt16LE((name.length + 1) * 2, 64)
    row[66] = type
    row.writeUInt32LE(none, 68)
    row.writeUInt32LE(right, 72)
    row.writeUInt32LE(child, 76)
    row.writeUInt32LE(first, 116)
    row.writeUInt32LE(size, 120)
    return row
  }
  const names = Buffer.concat([
    entry('Root Entry', 5, 1, none, 0xfffffffe, 0),
    entry('FileHeader', 2, none, 2, starts[0], about.length),
    entry('BodyText', 1, 3, none, 0, 0),
    entry('Section0', 2, none, none, starts[1], section.length)
  ])
  const head = Buffer.alloc(512, 0xff)
  Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(head)
  head.fill(0, 8, 76)
  head.writeUInt16LE(9, 30)
  head.writeUInt16LE(6, 32)
  head.writeUInt32LE(1, 48)
  head.writeUInt32LE(0, 56)
  head.writeUInt32LE(0xfffffffe, 60)
  head.writeUInt32LE(0xfffffffe, 68)
  head.writeUInt32LE(0, 76)
  return Buffer.concat([head, list, names, ...parts])
}
