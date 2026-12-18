// Cockpit makes speech with transformers.js, never images: it only needs sharp to be there when it loads.
export default function sharp() {
  throw new Error('Cockpit has no image library here')
}
