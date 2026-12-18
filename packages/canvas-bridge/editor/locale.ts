import type { SlashMenuItem } from '@blocksuite/affine/widgets/slash-menu'

const names: Record<string, string> = {
  Basic: '기본',
  List: '목록',
  Style: '서식',
  'Content & Media': '표와 미디어',
  'Edgeless Element': '캔버스',
  Date: '날짜',
  Actions: '편집',
  Text: '본문',
  'Other Headings': '작은 제목',
  'Bulleted List': '글머리 기호 목록',
  'Numbered List': '번호 목록',
  'To-do List': '할 일 목록',
  'Code Block': '코드 블록',
  Quote: '인용문',
  Divider: '구분선',
  Code: '인라인 코드',
  Bold: '굵게',
  Italic: '기울임',
  Underline: '밑줄',
  Strikethrough: '취소선',
  Table: '표',
  Database: '데이터베이스',
  'Table View': '데이터베이스 표',
  'Kanban View': '칸반 보드',
  Image: '이미지',
  Link: '링크',
  Attachment: '파일 첨부',
  Callout: '강조 상자',
  'Inline equation': '인라인 수식',
  Equation: '수식',
  Frame: '프레임',
  'Mind Map': '마인드맵',
  Today: '오늘',
  Tomorrow: '내일',
  Yesterday: '어제',
  Now: '현재 시각',
  'Move Up': '위로 이동',
  'Move Down': '아래로 이동',
  Copy: '복사',
  Duplicate: '복제',
  Delete: '삭제'
}

export function labelFor(text: string) {
  return names[text] ?? text.replace(/^Heading (\d)$/, '제목 $1')
}

export function localize(item: SlashMenuItem): SlashMenuItem {
  const name = labelFor(item.name)
  const group = item.group?.replace(
    /_(.+)@/,
    (_, key) => '_' + (names[key] ?? key) + '@'
  ) as SlashMenuItem['group']
  const common = {
    name,
    group,
    searchAlias: [item.name, ...(item.searchAlias ?? [])],
    description: item.group?.startsWith('6_') ? item.description : undefined
  }
  if ('subMenu' in item) return { ...item, ...common, subMenu: item.subMenu.map(localize) }
  return { ...item, ...common, tooltip: item.tooltip && { ...item.tooltip, caption: name } }
}
