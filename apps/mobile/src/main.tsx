import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Gate } from './gate'
import '@aibo/client/look.css'
import './style.css'

if ('serviceWorker' in navigator && import.meta.env.PROD)
  void navigator.serviceWorker.register('./sw.js').catch(() => {})
// A part of the app that is no longer on the PC after an update. The new one has its own.
window.addEventListener('vite:preloadError', (event) => {
  if (sessionStorage.getItem('aibo:again')) return
  sessionStorage.setItem('aibo:again', '1')
  event.preventDefault()
  location.reload()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Gate />
  </StrictMode>
)
