// Runs before the page paints, so a visitor who picked a theme doesn't see the other one flash first.
// The rest of the theme switch is in src/chrome.ts.
try {
  const t = localStorage.getItem('cockpit-theme')
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t
} catch { /* storage blocked: follow the computer */ }
