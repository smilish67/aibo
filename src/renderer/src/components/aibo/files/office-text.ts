import { openPackage, type OfficePackage, valid, within } from './office-package'

const limit = 64000

class Text {
  private chunks: string[] = []
  private size = 0

  append(s: string) {
    if (s) {
      this.size += s.length
      within(this.size, limit + 1)
      this.chunks.push(s)
    }
  }

  finish() {
    const output = this.chunks.join('').trim()
    within(output.length, limit)
    return output
  }
}

function children(node: Element, name: string) {
  return Array.from(node.children).filter((e) => e.localName === name)
}
function child(node: Element, name: string) {
  return children(node, name)[0]
}

function hidden(node: Element) {
  return /^(1|true)$/iu.test(node.getAttribute('hidden') ?? '')
}

function isElement(node: Node): node is Element {
  return node.nodeType === 1
}

function bodyText(root: Element, buffer: Text) {
  const skip = new Set([
    'del',
    'moveFrom',
    'Fallback',
    'header',
    'footer',
    'footNote',
    'endNote',
    'memo',
    'script',
    'ctrl',
    'extLst',
    'instrText',
    'tblPr',
    'rPr',
    'pPr',
    'binData'
  ])
  function visit(node: Element, depth: number, out: Text) {
    within(depth, 96)
    const name = node.localName
    if (skip.has(name) || hidden(node)) {
      return
    }
    if (name === 'r') {
      const props = child(node, 'rPr')
      if (props && (child(props, 'vanish') || child(props, 'webHidden'))) {
        return
      }
    }
    if (name === 'sp' || name === 'graphicFrame' || name === 'grpSp') {
      const props = node.firstElementChild && child(node.firstElementChild, 'cNvPr')
      if (props && hidden(props)) {
        return
      }
    }
    if (name === 't') {
      for (const part of Array.from(node.childNodes)) {
        if (part.nodeType === 3 || part.nodeType === 4) {
          out.append(part.textContent ?? '')
        } else if (isElement(part)) {
          visit(part, depth + 1, out)
        }
      }
      return
    }
    if (name === 'tab' || name === 'br' || name === 'cr' || name === 'lineBreak') {
      out.append(name === 'tab' ? '\t' : '\n')
      return
    }
    if (name === 'tc') {
      const cell = new Text()
      for (const part of Array.from(node.children)) {
        visit(part, depth + 1, cell)
      }
      if (node.previousElementSibling?.localName === 'tc') {
        out.append('\t')
      }
      out.append(cell.finish())
      return
    }
    for (const part of Array.from(node.children)) {
      visit(part, depth + 1, out)
    }
    if (name === 'p' || name === 'tr') {
      out.append(buffer === out ? '\n' : ' ')
    }
  }
  visit(root, 0, buffer)
}

async function orderedParts(pkg: OfficePackage, spreadsheet: boolean) {
  const dir = spreadsheet ? 'xl' : 'ppt'
  const root = spreadsheet ? 'workbook' : 'presentation'
  const doc = await pkg.xml(`${dir}/${root}.xml`, root)
  const rels = await pkg.xml(`${dir}/_rels/${root}.xml.rels`, 'Relationships')
  const byId = new Map<string, Element>()
  for (const rel of children(rels, 'Relationship')) {
    const id = rel.getAttribute('Id')
    valid(id && !byId.has(id))
    byId.set(id, rel)
  }
  const names = child(doc, spreadsheet ? 'sheets' : 'sldIdLst')
  valid(names)
  const entries = children(names, spreadsheet ? 'sheet' : 'sldId')
  within(entries.length, 300)
  const paths: string[] = []
  for (const node of entries) {
    if (spreadsheet && (node.getAttribute('state') ?? 'visible') !== 'visible') {
      continue
    }
    const id = Array.from(node.attributes).find((attr) => attr.name.endsWith(':id'))?.value
    const rel = id && byId.get(id)
    valid(rel && (rel.getAttribute('TargetMode') ?? 'Internal') === 'Internal')
    const target = rel.getAttribute('Target')
    valid(target)
    const path = target.startsWith('/') ? target.slice(1) : `${dir}/${target}`
    valid(
      spreadsheet
        ? /^xl\/worksheets\/sheet\d+\.xml$/u.test(path)
        : /^ppt\/slides\/slide\d+\.xml$/u.test(path)
    )
    paths.push(path)
  }
  return paths
}

function cellText(element: Element) {
  const plain = child(element, 't')
  if (plain) {
    return plain.textContent ?? ''
  }
  return children(element, 'r')
    .map((r) => child(r, 't')?.textContent ?? '')
    .join('')
}

function columnIndex(cell: Element) {
  const ref = cell.getAttribute('r')
  if (!ref) {
    return undefined
  }
  const column = ref.match(/^([A-Z]{1,3})\d+$/u)?.[1]
  valid(column)
  return Array.from(column).reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0)
}

async function spreadsheetText(pkg: OfficePackage, out: Text) {
  const shared = 'xl/sharedStrings.xml'
  const table = pkg.members.has(shared)
    ? children(await pkg.xml(shared, 'sst'), 'si').map(cellText)
    : []
  for (const path of await orderedParts(pkg, true)) {
    const sheet = await pkg.xml(path, 'worksheet')
    const data = child(sheet, 'sheetData')
    valid(data)
    const excluded = new Uint8Array(16385)
    const cols = child(sheet, 'cols')
    if (cols) {
      const columns = children(cols, 'col')
      within(columns.length, 2048)
      for (const col of columns.filter(hidden)) {
        const first = Number(col.getAttribute('min'))
        const last = Number(col.getAttribute('max'))
        valid(
          Number.isInteger(first) &&
            Number.isInteger(last) &&
            first >= 1 &&
            first <= last &&
            last <= 16384
        )
        excluded.fill(1, first, last + 1)
      }
    }
    for (const row of children(data, 'row')) {
      if (hidden(row)) {
        continue
      }
      let index = 0
      let started = false
      for (const c of children(row, 'c')) {
        index = columnIndex(c) ?? index + 1
        valid(index <= 16384)
        if (excluded[index]) {
          continue
        }
        const type = c.getAttribute('t')
        let value = child(c, 'v')?.textContent ?? ''
        // A formula without a stored result cannot be read without executing it.
        valid(value || !child(c, 'f'))
        if (type === 's') {
          valid(/^\d+$/u.test(value) && Number(value) < table.length)
          value = table[Number(value)]
        } else if (type === 'inlineStr') {
          const inline = child(c, 'is')
          valid(inline)
          value = cellText(inline)
        }
        if (value) {
          if (started) {
            out.append('\t')
          }
          out.append(value)
          started = true
        }
      }
      if (started) {
        out.append('\n')
      }
    }
  }
}

export async function officeText(blob: Blob, extension: string): Promise<string> {
  try {
    const pkg = await openPackage(blob)
    const out = new Text()
    if (extension === 'docx') {
      const body = child(await pkg.xml('word/document.xml', 'document'), 'body')
      valid(body)
      bodyText(body, out)
    } else if (extension === 'hwpx') {
      const paths = Array.from(pkg.members.keys()).filter((name) =>
        /^Contents\/section\d+\.xml$/u.test(name)
      )
      within(paths.length, 300)
      for (let i = 0; i < paths.length; i++) {
        bodyText(await pkg.xml(`Contents/section${i}.xml`, 'sec'), out)
      }
    } else if (extension === 'pptx') {
      for (const path of await orderedParts(pkg, false)) {
        const slide = await pkg.xml(path, 'sld')
        if (!/^(0|false)$/iu.test(slide.getAttribute('show') ?? '')) {
          const content = child(slide, 'cSld')
          valid(content)
          const shapes = child(content, 'spTree')
          valid(shapes)
          bodyText(shapes, out)
        }
      }
    } else if (extension === 'xlsx') {
      await spreadsheetText(pkg, out)
    }
    const text = out.finish()
    valid(text)
    return text
  } catch (err) {
    if (err instanceof Error && err.message === 'limit') {
      throw err
    }
    throw new Error('unreadable')
  }
}
