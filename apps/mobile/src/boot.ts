import { start } from '@aibo/words/start'

// A part of the app can't be fetched: the line is cut, or the app on the PC was updated and has it
// under another name. Only a new page asks for it again, so one is loaded once the PC answers.
let waiting = false
window.addEventListener('vite:preloadError', async () => {
  if (waiting || sessionStorage.getItem('aibo:again')) return
  waiting = true
  const answers = () =>
    fetch('./', { method: 'HEAD', cache: 'no-store' }).then(
      (response) => response.ok,
      () => false
    )
  while (!(await answers())) await new Promise((next) => setTimeout(next, 2000))
  sessionStorage.setItem('aibo:again', '1')
  location.reload()
})
// Once between two touches, so that a part that is broken does not load the page round and round.
window.addEventListener('pointerdown', () => sessionStorage.removeItem('aibo:again'), true)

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
