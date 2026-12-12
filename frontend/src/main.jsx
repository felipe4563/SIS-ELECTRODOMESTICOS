import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { iniciarDeteccionDeVersion } from './lib/swUpdate'
import './index.css'
import App from './App.jsx'

// Registra el service worker. Cuando hay una versión nueva no se recarga sola:
// aparece el botón flotante "Actualizar versión" (ver components/BotonActualizar).
iniciarDeteccionDeVersion()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
