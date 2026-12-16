// "The user just did X": said from where it happens (a sticky made, a paste, something read full screen, Ctrl+K), for
// what's listening (the welcome notes, which go once what they explain has been done). No data leaves the window.
export type Did = 'paste' | 'sticky' | 'read' | 'find' | 'agents'
export const did = (what: Did) => dispatchEvent(new CustomEvent('cockpit:did', { detail: what }))
export function onDid(fn: (what: Did) => void) {
  const h = (e: Event) => fn((e as CustomEvent<Did>).detail)
  addEventListener('cockpit:did', h)
  return () => removeEventListener('cockpit:did', h)
}
