import { isLanguage, speak, teach, type Language, type Words } from './index.ts'

const books: { [language in Language]?: () => Promise<{ [key: string]: Words }> } = {
  ko: () => import('./ko.ts'),
  ja: () => import('./ja.ts'),
  zh: () => import('./zh.ts')
}

/** Before anything else of a page is read, so that also what is written once speaks the language. */
export async function start(wanted: string) {
  const which = wanted.slice(0, 2)
  const language = isLanguage(which) ? which : 'en'
  const book = await books[language]?.()
  if (book) teach({ [language]: book[language] })
  speak(language)
}
