// Keeps the phone's page on the phone, so it opens at once and with no connection. What's on the boards isn't its
// business: the page fetches and keeps that itself, still locked (web/phone/store.ts).
const KEPT = 'cockpit-phone-page'
const HOME = new URL('./', location.href)
const nameOf = url => new URL(url).pathname.slice(HOME.pathname.length)
/** (Nothing, where the phone has no room or keeps nothing for a page: it comes from the server then.) */
const keptHere = async at => {
  try {
    return await (await caches.open(KEPT)).match(at)
  } catch {
    return undefined
  }
}

/** The page as it is on the server now, with the files it starts with; kept once all of them are here. With no room for
 *  it the one before goes: an old page that can't be replaced would stay for ever. */
async function renew() {
  try {
    await keepNewer()
  } catch (e) {
    if (e?.name === 'QuotaExceededError') await caches.delete(KEPT)
    throw e
  }
}
async function keepNewer() {
  const kept = await caches.open(KEPT)
  const r = await fetch(HOME, { cache: 'no-store' })
  if (!r.ok) throw new Error(String(r.status))
  const page = await r.clone().text()
  const was = await (await kept.match(HOME))?.text()
  if (was === page) return
  for (const [, file] of page.matchAll(/(?:src|href)="\.\/(assets\/[^"]+)"/g)) {
    if (await kept.match(new URL(file, HOME))) continue
    const f = await fetch(new URL(file, HOME))
    if (!f.ok) throw new Error(String(f.status))
    await kept.put(new URL(file, HOME), f)
  }
  await kept.put(HOME, r)
  if (was) await tidy(kept)
}

/** The files only an older page used go. */
async function tidy(kept) {
  const all = await (await fetch(new URL('files.json', HOME), { cache: 'no-store' })).json()
  const used = new Set(Object.values(all).flatMap(f => [f.file, ...(f.css ?? []), ...(f.assets ?? [])]))
  for (const r of await kept.keys()) if (nameOf(r.url).startsWith('assets/') && !used.has(nameOf(r.url))) await kept.delete(r)
}

self.addEventListener('install', e => e.waitUntil(renew().catch(() => {}).then(() => self.skipWaiting())))
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))
// (the page asks for a newer one: web/phone/page.ts)
self.addEventListener('message', e => e.waitUntil(renew().catch(() => {}).then(() => e.ports[0]?.postMessage('done'))))
self.addEventListener('fetch', e => {
  const r = e.request
  if (r.method !== 'GET' || !r.url.startsWith(HOME.href)) return
  const name = nameOf(r.url)
  // the page: the one kept, and a newer one fetched behind it for the next time
  if (r.mode === 'navigate' && (name === '' || name === 'index.html')) {
    const newer = renew()
    e.waitUntil(newer.catch(() => {}))
    e.respondWith(keptHere(HOME).then(was => was ?? fetch(r)))
    return
  }
  // its files have what's in them in their names: one kept is good for ever
  if (name.startsWith('assets/')) {
    e.respondWith(
      keptHere(r.url).then(async was => {
        if (was) return was
        const f = await fetch(r)
        if (f.ok) await caches.open(KEPT).then(k => k.put(r.url, f.clone())).catch(() => {})
        return f
      }),
    )
  }
})
