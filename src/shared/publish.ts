import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import type { Root, Nodes } from 'mdast'

export type DocumentFormat = 'docx' | 'pptx' | 'xlsx'
const parser = unified().use(remarkParse).use(remarkGfm, { singleTilde: false }).freeze()

export function parsePublish(markdown: string): Root {
  if (typeof markdown !== 'string' || !markdown.trim()) throw Error('내보낼 본문이 비어 있어요.')
  if (markdown.length > 120_000) throw Error('본문은 120,000자 이내로 나눠서 내보내 주세요.')
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff\ud800-\udfff]/u.test(markdown))
    throw Error('문서에 저장할 수 없는 문자가 있어요.')
  try {
    const root = parser.parse(markdown)
    let count = 0
    function verify(node: Nodes, depth: number) {
      if (depth > 64 || ++count > 40_000) throw Error()
      if ('children' in node) for (const child of node.children) verify(child, depth + 1)
    }
    verify(root, 0)
    return root
  } catch {
    throw Error('문서가 복잡해요. 목록과 표를 나눠서 내보내 주세요.')
  }
}

/** Check Markdown tables, including nested ones, without treating fenced examples as data. */
export function hasPublishTable(markdown: string): boolean {
  if (typeof markdown !== 'string' || !markdown.includes('|')) return false
  function content(node: Nodes): boolean {
    if (node.type === 'text' || node.type === 'inlineCode') return !!node.value.trim()
    if (node.type === 'image' || node.type === 'imageReference') return !!node.alt?.trim()
    return 'children' in node && node.children.some(content)
  }
  function find(node: Nodes): boolean {
    return node.type === 'table' ? content(node) : 'children' in node && node.children.some(find)
  }
  try {
    return find(parsePublish(markdown))
  } catch {
    return false
  }
}
