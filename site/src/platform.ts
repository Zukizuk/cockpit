// A guess at the visitor's computer, to put its download first. A wrong guess costs one click:
// every platform's files are listed on the page anyway.
import type { Platform } from './release.ts'

// uaPlatform is Chromium's navigator.userAgentData.platform ("Windows", "macOS", "Linux", "Chrome OS",
// "Android"); it's more reliable than the user agent, so it wins when present. Phones can't run Cockpit,
// so they get the default (Mac), like anything unknown.
export function detectPlatform(ua: string, uaPlatform?: string): Platform {
  const hint = (uaPlatform ?? '').toLowerCase()
  if (hint === 'windows') return 'win'
  if (hint === 'macos') return 'mac'
  if (hint === 'linux' || hint === 'chrome os' || hint === 'chromeos') return 'linux'
  if (hint) return 'mac'
  if (/Windows/.test(ua)) return 'win'
  if (/Android|iPhone|iPad|Macintosh|Mac OS X/.test(ua)) return 'mac'
  if (/CrOS|Linux|X11/.test(ua)) return 'linux'
  return 'mac'
}

// Chromium can say a Mac's chip ("arm" or "x86"); Safari and Firefox can't, so Apple silicon is the default.
export function macChip(architecture?: string): 'arm64' | 'x64' {
  return architecture === 'x86' ? 'x64' : 'arm64'
}
