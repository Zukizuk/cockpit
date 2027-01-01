import { createRoot } from 'react-dom/client'
import { useTheme } from '../src/theme'
import '../src/styles.css'
import './phone.css'
import { App } from './App'
import { pageTooOld } from './page'
import { start } from './store'

function Page() {
  // (as the phone is set)
  useTheme('system')
  return <App />
}
// (a part of the page fetched only when it's needed, and gone from the server meanwhile: a newer page is there)
addEventListener('vite:preloadError', pageTooOld)
createRoot(document.getElementById('root')!).render(<Page />)
void start()
// (the built page only: it keeps its own files on the phone, so it opens with no connection)
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {})
