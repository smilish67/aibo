import type { SlashMenuItem } from '@blocksuite/affine/widgets/slash-menu'
import { tr } from '@aibo/words'

const names: Record<string, string> = {
  Basic: tr('Basic'),
  List: tr('Lists'),
  Style: tr('Style'),
  'Content & Media': tr('Tables and media'),
  'Edgeless Element': tr('Canvas'),
  Date: tr('Date'),
  Actions: tr('Edit'),
  Text: tr('Text'),
  'Other Headings': tr('Smaller headings'),
  'Bulleted List': tr('Bulleted list'),
  'Numbered List': tr('Numbered list'),
  'To-do List': tr('To-do list'),
  'Code Block': tr('Code block'),
  Quote: tr('Quote§block'),
  Divider: tr('Divider'),
  Code: tr('Inline code'),
  Bold: tr('Bold'),
  Italic: tr('Italic'),
  Underline: tr('Underline'),
  Strikethrough: tr('Strikethrough'),
  Table: tr('Table'),
  Database: tr('Database'),
  'Table View': tr('Database table'),
  'Kanban View': tr('Kanban board'),
  Image: tr('Picture'),
  Link: tr('Link'),
  Attachment: tr('Attached file'),
  Callout: tr('Callout'),
  'Inline equation': tr('Inline equation'),
  Equation: tr('Equation'),
  Frame: tr('Frame'),
  'Mind Map': tr('Mind map'),
  Today: tr('Today'),
  Tomorrow: tr('Tomorrow'),
  Yesterday: tr('Yesterday'),
  Now: tr('Now'),
  'Move Up': tr('Move up'),
  'Move Down': tr('Move down'),
  Copy: tr('Copy'),
  Duplicate: tr('Duplicate'),
  Delete: tr('Delete'),
  Transparent: tr('Transparent'),
  White: tr('White'),
  Black: tr('Black'),
  Grey: tr('Grey'),
  Red: tr('Red'),
  Orange: tr('Orange'),
  Yellow: tr('Yellow'),
  Green: tr('Green'),
  Blue: tr('Blue'),
  Purple: tr('Purple'),
  Magenta: tr('Magenta')
}

export function labelFor(text: string) {
  const level = /^Heading (\d)$/.exec(text)?.[1]
  return names[text] ?? (level ? tr('Heading {level}', { level }) : text)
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
