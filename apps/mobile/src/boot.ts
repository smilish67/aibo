import { start } from '@aibo/words/start'

// A part of the app that is no longer on the PC after an update. The new one has its own.
window.addEventListener('vite:preloadError', (event) => {
  if (sessionStorage.getItem('aibo:again')) return
  sessionStorage.setItem('aibo:again', '1')
  event.preventDefault()
  location.reload()
})

// Core serves the page in the language of the PC. The words come first, because much of the app
// is said once, while it is read. The page of the development server only knows English.
const { documentElement: page } = document
const asked = import.meta.env.DEV
  ? fetch('/api/language')
      .then((response) => response.json())
      .then(({ language }) => (page.lang = language))
      .catch(() => page.lang)
  : Promise.resolve(page.lang)
void asked.then(start).then(() => import('./main'))
