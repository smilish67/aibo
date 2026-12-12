import type { RoomTable } from '../../shared/workroom'

const LIMIT = '표 미리보기는 32열, 2,000행 이내에서 지원해요.'

export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [],
    value = '',
    quoted = false,
    closed = false
  const next = () => {
    if (row.length >= 32) throw Error(LIMIT)
    row.push(value)
    value = ''
    closed = false
  }
  const finish = () => {
    next()
    if (row.some((v) => v.trim())) rows.push(row)
    if (rows.length > 2001) throw Error(LIMIT)
    row = []
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch !== '"') value += ch
      else if (text[i + 1] === '"') {
        value += '"'
        i++
      } else {
        quoted = false
        closed = true
      }
    } else if (ch === delimiter) next()
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      finish()
    } else if (ch === '"' && !closed && !value) quoted = true
    else if (closed || ch === '"') throw Error('따옴표 위치를 확인해 주세요.')
    else value += ch
  }
  if (quoted) throw Error('따옴표가 닫히지 않았어요.')
  if (row.length || value || closed) finish()
  return rows
}

function sum(values: string[]): string | null {
  let total = 0n
  for (const value of values) {
    if (!/^[+-]?(?:0|[1-9]\d{0,23}|[1-9]\d{0,2}(?:,\d{3}){1,7})(?:\.\d{1,10})?$/.test(value))
      return null
    const [whole, fraction = ''] = value.replace(/[,+-]/g, '').split('.')
    total += BigInt(whole + fraction.padEnd(10, '0')) * (value.startsWith('-') ? -1n : 1n)
  }
  const digits = (total < 0n ? -total : total).toString().padStart(11, '0')
  const decimals = digits.slice(-10).replace(/0+$/, '')
  return (total < 0n ? '-' : '') + digits.slice(0, -10) + (decimals ? '.' + decimals : '')
}

export function roomTable(matrix: string[][]): RoomTable {
  const [head, ...rows] = matrix
  if (!head || head.length > 32 || rows.length > 2000) throw Error(LIMIT)
  if (rows.some((row) => row.length !== head.length))
    throw Error('행마다 열 개수가 달라 표 변환을 생략했어요.')
  const columns = head.map((cell, i) => cell.trim() || String(i + 1) + '열')
  const totals: RoomTable['totals'] = []
  for (let i = 0; i < columns.length; i++) {
    const values = rows.map((row) => row[i].trim()).filter(Boolean)
    const result = values.length ? sum(values) : null
    if (result !== null) totals.push({ column: columns[i], count: values.length, sum: result })
  }
  return { columns, rows, totals }
}

export function toDelimited(matrix: string[][]): string {
  return matrix
    .map((row) =>
      row
        .map((value) => (/[",\r\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value))
        .join(',')
    )
    .join('\n')
}
