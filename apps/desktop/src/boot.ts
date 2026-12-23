import { start } from '@aibo/words/start'

// Core serves the page in the language of whoever opens it. The words come first, because much of
// the app is said once, while it is read. The page of the development server only knows English.
const { documentElement: page } = document
const asked = import.meta.env.DEV
  ? fetch('/api/language')
      .then((response) => response.json())
      .then(({ language }) => (page.lang = language))
      .catch(() => page.lang)
  : Promise.resolve(page.lang)
void asked.then(start).then(() => import('./main'))
