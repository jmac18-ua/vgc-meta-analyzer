import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import Showdown from './Showdown.tsx'
import './showdown.css'
import './assistant/editor.css'
import './assistant/game.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {new URLSearchParams(location.search).has('showdown') ? <Showdown dev={import.meta.env.DEV} /> : <App />}
  </StrictMode>,
)
