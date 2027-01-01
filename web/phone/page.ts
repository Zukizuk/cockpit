// The phone's page itself: which version of it is on this phone, and taking a newer one.

/** Loads the page again, the newer one: public/sw.js, which opens the page from this phone, fetches it first. */
export async function newerPage() {
  const keeper = navigator.serviceWorker?.controller
  if (keeper)
    await new Promise<void>(done => {
      const { port1, port2 } = new MessageChannel()
      port1.onmessage = () => done()
      keeper.postMessage('renew', [port2])
      setTimeout(done, 15_000)
    })
  location.reload()
}

/** The same, when the page on this phone is too old for what's on the server: once in a while at most, so one that
 *  can't be had doesn't load over and over. */
export function pageTooOld() {
  let last = 0
  try {
    last = Number(sessionStorage.getItem('cockpit-phone.again')) || 0
    sessionStorage.setItem('cockpit-phone.again', String(Date.now()))
  } catch {
    return
  }
  if (navigator.onLine && Date.now() - last > 60_000) void newerPage()
}
