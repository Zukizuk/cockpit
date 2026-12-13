// What every page of the site shares: the theme switch and the nav's border once the page moves.
const root = document.documentElement

// ---------- light and dark: follows the computer until the visitor picks ----------
const dark = matchMedia('(prefers-color-scheme: dark)')
const themeButton = document.querySelector<HTMLButtonElement>('#theme')!
let chosen: 'light' | 'dark' | null = null
try {
  const t = localStorage.getItem('cockpit-theme')
  if (t === 'light' || t === 'dark') chosen = t
} catch { /* storage blocked: follow the computer */ }
function applyTheme() {
  const isDark = chosen ? chosen === 'dark' : dark.matches
  if (chosen) root.dataset.theme = chosen
  else delete root.dataset.theme
  root.classList.toggle('is-dark', isDark)
  themeButton.setAttribute('aria-label', isDark ? 'Switch to light theme' : 'Switch to dark theme')
}
themeButton.addEventListener('click', () => {
  chosen = root.classList.contains('is-dark') ? 'light' : 'dark'
  try { localStorage.setItem('cockpit-theme', chosen) } catch { /* keeps it for this visit */ }
  applyTheme()
})
dark.addEventListener('change', applyTheme)
applyTheme()

// The nav gets a border once the page moves.
const nav = document.querySelector('#nav')
addEventListener('scroll', () => nav?.classList.toggle('scrolled', scrollY > 8), { passive: true })
