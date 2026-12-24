import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Part } from '@aibo/client'
import { Gate } from './gate'
import '@aibo/client/look.css'
import './style.css'

if ('serviceWorker' in navigator && import.meta.env.PROD)
  void navigator.serviceWorker.register('./sw.js').catch(() => {})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Part>
      <Gate />
    </Part>
  </StrictMode>
)
