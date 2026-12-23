// What Aibo says on the screen, in the language of the person using it.
//
// The English sentence in the source is the key: tr('Delete {name}', { name }). ko.ts, ja.ts and
// zh.ts say the same in the other languages, and a sentence they lack stays English.
//
//   {name}             a hole for a value
//   {n/issue/issues}   the first word when n is one, the second otherwise
//   'Open§state'       the same English word in another sense. The part from § on is never shown

export const languages = { en: 'English', ko: '한국어', ja: '日本語', zh: '简体中文' } as const
export type Language = keyof typeof languages
export type Words = Readonly<Record<string, string>>
export type Value = string | number | boolean | null | undefined

/** The name of a language as a model understands it best. */
export const named = { en: 'English', ko: 'Korean', ja: 'Japanese', zh: 'Simplified Chinese' } as const
const places = { en: 'en-US', ko: 'ko-KR', ja: 'ja-JP', zh: 'zh-CN' } as const

const tables: { [language in Language]?: Words } = {}
let current: () => Language = () => 'en'

export const isLanguage = (value: unknown): value is Language =>
  typeof value === 'string' && Object.hasOwn(languages, value)
export const language = () => current()
/** For Intl: how dates, numbers and sorting work here. */
export const locale = () => places[current()]

/** Adds the sentences of a language. English needs none. */
export function teach(known: { [language in Language]?: Words }) {
  Object.assign(tables, known)
}
/** One language for good, as in a page, or a question asked anew for every sentence, as in the server. */
export function speak(which: Language | (() => Language)) {
  current = typeof which === 'function' ? which : () => which
}

const hole = /\{(\w+)(?:\/([^/}]*)\/([^/}]*))?\}/g
const find = (text: string, which = current()) => tables[which]?.[text] ?? text.split('§', 1)[0]

export function tr(text: string, values?: Record<string, Value>): string {
  const said = find(text)
  if (!values) return said
  return said.replace(hole, (all, name: string, one?: string, many?: string) => {
    if (!Object.hasOwn(values, name)) return all
    const value = values[name]
    if (one !== undefined) return String(value) === '1' ? one : many!
    return value === null || value === undefined || typeof value === 'boolean' ? '' : String(value)
  })
}

/** The same in a language of its own, for a voice that speaks another one than the screen. */
export const trIn = (which: Language, text: string) => find(text, which)

/** Marks a sentence of a table that is said later: tr(table[key]). */
export const word = (text: string) => text

/** The same with things in the holes that are not text, in the order the language wants them. */
export function pieces<T>(text: string, values: Record<string, T>): (string | T)[] {
  const said = find(text)
  const list: (string | T)[] = []
  let from = 0
  for (const match of said.matchAll(hole)) {
    const [all, name, one, many] = match
    if (!Object.hasOwn(values, name)) continue
    if (match.index > from) list.push(said.slice(from, match.index))
    list.push(one === undefined ? values[name] : String(values[name]) === '1' ? one : many)
    from = match.index + all.length
  }
  if (from < said.length) list.push(said.slice(from))
  return list
}

/** An error whose message is meant for the person, not one of the browser's own. */
export class Told extends Error {
  override name = 'Told'
}
/** By its name, because every bundle brings a class of its own. */
export const told = (e: unknown): e is Error => e instanceof Error && e.name === 'Told'

/** A sentence in every language there is. For reading back what was written while another one was set. */
export const everyWay = (text: string) => [
  ...new Set((Object.keys(languages) as Language[]).map((which) => find(text, which)))
]
