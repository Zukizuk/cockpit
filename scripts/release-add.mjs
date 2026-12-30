// Adds a system's downloads to the release of this tag, and its install line to the release notes
// (.github/workflows/release.yml: mac-publish and linux-publish). Safe to run again, as "Re-run failed jobs" does:
//   - a file already on the release and the same is left alone. (`gh release upload --clobber` takes the old one off
//     first, so an upload that then failed left 0.2.113 without its Linux files for some minutes, 30 Dec 2026)
//   - an upload that fails is tried again, a moment later;
//   - each system's lines go into the notes once, the Mac's before Linux's, whichever is added first.
// node scripts/release-add.mjs mac|linux <folder with the built files>
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const LINE = '`curl -fsSL https://raw.githubusercontent.com/Zukizuk/cockpit/main/scripts/package/get.sh | bash`'
export const SYSTEMS = {
  mac: {
    files: [/^Cockpit-.+(-mac-arm64\.zip)$/, /^Cockpit-.+(-mac-x64\.zip)$/],
    starts: 'On a Mac,',
    notes: `On a Mac, paste this in Terminal: ${LINE}. Or download the zip for your Mac (mac-arm64 for Apple silicon, mac-x64 for Intel), unzip it and double-click Install.command (the first time, macOS asks: System Settings > Privacy & Security > Open Anyway).`,
  },
  linux: {
    files: [/^Cockpit-.+(-linux-x64\.tar\.gz)$/, /^Cockpit-.+(-linux-arm64\.tar\.gz)$/],
    starts: 'On Linux,',
    notes: `On Linux, paste this in a terminal: ${LINE}. It installs Cockpit for you alone, no sudo, in ~/.local/share/cockpit. Or download the .tar.gz for your computer (linux-x64 or linux-arm64), unpack it and run Cockpit/install.sh.`,
  },
}

/** The notes with this system's paragraph in them, once; the Mac's goes before Linux's. */
export function withNotes(body, system) {
  const { starts, notes } = SYSTEMS[system]
  const parts = body.replace(/\r\n/g, '\n').trimEnd().split(/\n{2,}/).filter(Boolean)
  if (parts.some(p => p.startsWith(starts))) return body
  const linux = system === 'mac' ? parts.findIndex(p => p.startsWith(SYSTEMS.linux.starts)) : -1
  parts.splice(linux < 0 ? parts.length : linux, 0, notes)
  return parts.join('\n\n')
}

/** What to upload: each built file, and a copy whose name has no version, for the README's download buttons
 *  (releases/latest/download/...). */
export function filesFor(dir, system) {
  const names = fs.readdirSync(dir)
  return SYSTEMS[system].files.flatMap(re => {
    const found = names.filter(n => re.test(n))
    if (found.length !== 1) throw new Error(`${dir}: ${found.length} files like ${re.source}, not one`)
    const from = path.join(dir, found[0])
    return [{ from, name: found[0] }, { from, name: `Cockpit${re.exec(found[0])[1]}` }]
  })
}

const sha256 = file => `sha256:${createHash('sha256').update(fs.readFileSync(file)).digest('hex')}`
const sleep = ms => new Promise(r => setTimeout(r, ms))

export async function addToRelease({ tag, system, dir, gh, wait = 15_000, tries = 4, log = console.log }) {
  if (!SYSTEMS[system]) throw new Error(`mac or linux, not "${system}"`)
  const files = filesFor(dir, system)
  const on = () => JSON.parse(gh(['release', 'view', tag, '--json', 'assets,body']))
  const same = (assets, f) => assets.some(a => a.name === f.name && a.state === 'uploaded' && a.digest === f.sha)
  const tmp = fs.mkdtempSync(path.join(dir, 'upload-'))
  try {
    for (const f of files) {
      f.sha = sha256(f.from)
      for (let t = 1; ; t++) {
        if (same(on().assets, f)) {
          log(`${f.name}: on the release`)
          break
        }
        if (t > tries) throw new Error(`${f.name} isn't on the release after ${tries} tries`)
        if (t > 1) await sleep(wait)
        // (gh names an asset after its file)
        const as = path.join(tmp, f.name)
        fs.copyFileSync(f.from, as)
        try {
          gh(['release', 'upload', tag, as, '--clobber'])
        } catch (e) {
          log(`${f.name}, try ${t}: ${String(e.stderr || e.message).trim()}`)
        }
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
  const { body } = on()
  const notes = withNotes(body, system)
  if (notes !== body) gh(['release', 'edit', tag, '--notes', notes])
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [system, dir] = process.argv.slice(2)
  const gh = args => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  await addToRelease({ tag: process.env.GITHUB_REF_NAME, system, dir, gh })
}
