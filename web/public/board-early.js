// Ask for the board now, while the bundle downloads and runs (App.tsx picks this up; if it failed it asks again).
// Its own file, not inline in index.html: the page's Content-Security-Policy (script-src 'self') blocks inline scripts.
window.__cockpitBoard = fetch('/api/board').then(function (r) {
  if (!r.ok) throw new Error('board ' + r.status)
  return r.json()
})
window.__cockpitBoard.catch(function () {})
