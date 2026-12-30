// The home page and the docs share these: the copy buttons, and the Mac's name for Ctrl.
import { detectPlatform } from './platform.ts'

for (const b of document.querySelectorAll<HTMLButtonElement>('.copy')) {
  b.addEventListener('click', async () => {
    const text = b.previousElementSibling?.textContent ?? ''
    const status = document.querySelector('#copyStatus')!
    try {
      await navigator.clipboard.writeText(text)
      b.textContent = 'Copied'
      status.textContent = `${(b.getAttribute('aria-label') ?? 'Copy the install line').replace(/^Copy/, 'Copied')}.`
    } catch {
      b.textContent = 'Select it'
      status.textContent = "Couldn't copy. Select the line and copy it."
    }
    setTimeout(() => { b.textContent = 'Copy'; status.textContent = '' }, 1600)
  })
}

// Cockpit takes Cmd for Ctrl on a Mac, so show the Mac key there.
const hint = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform
if (detectPlatform(navigator.userAgent, hint) === 'mac') {
  for (const k of document.querySelectorAll('.kbd')) if (k.textContent === 'Ctrl') k.textContent = '⌘'
}
