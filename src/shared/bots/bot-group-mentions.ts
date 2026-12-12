// Local room adaptation. No remote runtime addresses or implicit replies.
type Named = { id: string; name: string }
const NATIVE_CHAT_QUOTED_FILE_REFERENCE = /@"(?:\\"|[^"])*"|@'[^']*'/

export type BotGroupMention = {
  start: number
  end: number
  /** Part of the address list the text opens with. */
  leading: boolean
  match: 'member' | 'everyone' | 'ambiguous' | 'none'
  ids: readonly string[]
}

const EVERYONE = '@everyone'
const MENTION_START = /(^|[^\p{L}\p{N}_.@])@/gu
const MENTION_END = /^(?:$|[\s,:;!?)]|\.(?:\s|$))/u
const LEADING_GAP = /^[\s,:!?]*$/u
// Code and quoted prose is data, never an address; blanked to keep every offset in place.
const UNADDRESSED_PROSE =
  /```[\s\S]*?(?:```|(?![\s\S]))|~~~[\s\S]*?(?:~~~|(?![\s\S]))|`[^`\n]*`|^[ \t]*>.*$|\u201c[^\u201d]*\u201d|"[^"\n]*"/gmu
// A file's `@path`, as drops and attachments write it, is data too. A quoted one is blanked first,
// so a stray quote before it never pairs with its opening quote.
const QUOTED_FILE_REFERENCES = new RegExp(NATIVE_CHAT_QUOTED_FILE_REFERENCE, 'gu')
// A rooted one shares a left-to-right pass with prose, so whichever span opens first owns its
// closing quote or backtick.
const withFileReferences = (unaddressed: RegExp) =>
  new RegExp(`@(?:[\\\\/~]|[a-zA-Z]:[\\\\/])\\S*|${unaddressed.source}`, 'gmu')
const UNADDRESSED_TEXT = withFileReferences(UNADDRESSED_PROSE)
const blank = (span: string) => ' '.repeat(span.length)

/** Every `@` in `text` that could address someone: the longest member name it spells, `@everyone`,
 *  or `none` with the unmatched `@word`. Send, draft and display all read mentions through this. */
export function botGroupMentions(
  text: string,
  members: readonly Named[],
  everyone: readonly string[],
  nameEnd = MENTION_END
): BotGroupMention[] {
  const mentions: BotGroupMention[] = []
  let leadingEnd: number | null = 0
  for (const found of text.matchAll(MENTION_START)) {
    const start = found.index + found[1].length
    // Matches never overlap: an `@` inside a name already matched is part of that name.
    if (start < (mentions.at(-1)?.end ?? 0)) {
      continue
    }
    const rest = text.slice(start)
    const leading: boolean = leadingEnd !== null && LEADING_GAP.test(text.slice(leadingEnd, start))
    const named = members.filter(
      (bot) =>
        rest.slice(1, 1 + bot.name.length).toLocaleLowerCase() === bot.name.toLocaleLowerCase() &&
        nameEnd.test(rest.slice(1 + bot.name.length))
    )
    const longest = Math.max(0, ...named.map((bot) => bot.name.length))
    const best = named.filter((bot) => bot.name.length === longest)
    const broadcast = /^@everyone/iu.test(rest) && nameEnd.test(rest.slice(EVERYONE.length))
    // A member name spelled here (`Everyone Helper`) wins; one named exactly `Everyone` is ambiguous.
    const clash = broadcast && longest === EVERYONE.length - 1
    const mention: BotGroupMention =
      broadcast && best.length === 0
        ? { start, end: start + EVERYONE.length, leading, match: 'everyone', ids: everyone }
        : best.length > 0
          ? {
              start,
              end: start + 1 + longest,
              leading,
              match: best.length > 1 || clash ? 'ambiguous' : 'member',
              ids: best.map((bot) => bot.id)
            }
          : {
              start,
              // Up to the next `@`, so an unknown name never swallows a mention right after it.
              end: start + (/^@[^\s@]*/u.exec(rest)?.[0].length ?? 1),
              leading,
              match: 'none',
              ids: []
            }
    mentions.push(mention)
    leadingEnd = leading ? mention.end : null
  }
  return mentions
}

export function addressedMembers(text: string, members: readonly Named[]): string[] {
  const plain = text.replace(QUOTED_FILE_REFERENCES, blank).replace(UNADDRESSED_TEXT, blank)
  const mentions = botGroupMentions(
    plain,
    members,
    members.map((m) => m.id)
  )
  return [
    ...new Set(
      mentions.filter((m) => m.match === 'member' || m.match === 'everyone').flatMap((m) => m.ids)
    )
  ]
}
