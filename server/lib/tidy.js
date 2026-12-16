// Housekeeping for what Cockpit itself leaves in its data folder and that nothing else removes: old update downloads
// (a whole copy of the app each), and the chat timings log. Never the user's notes, pages, tables or files: those are
// theirs, and removing a card from the board leaves them where they are on purpose.
import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR, VERSION } from './config.js'

const newer = (a, b) => {
  const x = String(a).split('.').map(Number)
  const y = String(b).split('.').map(Number)
  if (x.length !== 3 || x.some(Number.isNaN)) return false
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0)
  return false
}

/** Update downloads: once this version runs, the downloads of the others are spent. This version's download goes too,
 * but its install.log stays (it's what says how the update went). Returns the bytes freed. */
export function tidyUpdates({ dir = path.join(DATA_DIR, 'updates'), version = VERSION, busy = false } = {}) {
  if (busy) return 0
  let freed = 0
  let names = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    return 0
  }
  for (const name of names) {
    const p = path.join(dir, name)
    // a newer version downloaded ahead (updates.prefetch), waiting for Restart to update: kept
    if (newer(name, version)) continue
    if (name === version) {
      for (const big of ['cockpit.zip', 'Cockpit']) {
        const q = path.join(p, big)
        freed += sizeOf(q)
        fs.rmSync(q, { recursive: true, force: true })
      }
    } else {
      freed += sizeOf(p)
      fs.rmSync(p, { recursive: true, force: true })
    }
  }
  return freed
}

/** An append-only log kept to its newest lines once it passes maxBytes. */
export function trimLog(file, { maxBytes = 1024 * 1024, keepLines = 2000 } = {}) {
  try {
    if (fs.statSync(file).size <= maxBytes) return false
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
    fs.writeFileSync(file, lines.slice(-keepLines).join('\n') + '\n')
    return true
  } catch {
    return false
  }
}

function sizeOf(p) {
  let n = 0
  try {
    const st = fs.statSync(p)
    if (!st.isDirectory()) return st.size
    for (const e of fs.readdirSync(p)) n += sizeOf(path.join(p, e))
  } catch {}
  return n
}
