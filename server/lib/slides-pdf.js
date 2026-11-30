// A PowerPoint deck shown as it looks: saved as a PDF once, in the background, and kept beside the deck's other
// preview (~/.cockpit/cache/office). The text view (office-parse.js) stays for reading and for Claude.
//
// Who makes the PDF, first that's there:
//   - PowerPoint itself (Windows), driven hidden through COM: the slides exactly as PowerPoint draws them. A PowerPoint
//     the person already had open is left open; one started for this is closed again.
//   - LibreOffice (Windows, Mac, Linux), headless.
// Neither: no PDF, and the viewer stays on the text. Each takes seconds the first time; after that the kept PDF is
// served at once until the deck changes.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { DATA_DIR, UserError } from './config.js'

const CACHE = () => path.join(DATA_DIR, 'cache', 'office')
const making = new Map()

/** Where this version of the deck's PDF is kept (a changed deck gets a new one). */
export function pdfPathOf(deck) {
  const st = fs.statSync(deck)
  const key = crypto.createHash('sha1').update(`slides-pdf|1|${path.resolve(deck)}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 24)
  return path.join(CACHE(), key, 'slides.pdf')
}

/** The kept PDF, if it's made already (nothing is started). */
export function keptPdf(deck) {
  try {
    const p = pdfPathOf(deck)
    return fs.existsSync(p) ? p : null
  } catch {
    return null
  }
}

const exists = p => {
  try {
    return fs.statSync(p).isFile()
  } catch {
    return false
  }
}

function sofficePath() {
  const tries =
    process.platform === 'win32'
      ? [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'LibreOffice', 'program', 'soffice.exe'), path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'LibreOffice', 'program', 'soffice.exe')]
      : process.platform === 'darwin'
        ? ['/Applications/LibreOffice.app/Contents/MacOS/soffice']
        : ['/usr/bin/soffice', '/usr/local/bin/soffice', '/usr/bin/libreoffice', '/snap/bin/libreoffice', '/var/lib/flatpak/exports/bin/org.libreoffice.LibreOffice']
  return tries.find(exists) || null
}

function powerPointThere() {
  if (process.platform !== 'win32') return false
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)
  return roots.some(r => ['root\\Office16', 'Office16', 'root\\Office15', 'Office15'].some(d => exists(path.join(r, 'Microsoft Office', d, 'POWERPNT.EXE'))))
}

function run(cmd, args, { timeout = 120_000, env } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: env || process.env })
    let out = ''
    p.stdout.on('data', d => (out += d))
    p.stderr.on('data', d => (out += d))
    const timer = setTimeout(() => (p.kill(), reject(new Error('it took too long'))), timeout)
    p.on('error', e => (clearTimeout(timer), reject(e)))
    p.on('close', code => (clearTimeout(timer), code === 0 ? resolve(out) : reject(new Error(out.trim().split('\n').pop() || `exited ${code}`))))
  })
}

// PowerPoint through COM, hidden: open read-only with no window, save as PDF (32 = ppSaveAsPDF), close. It quits
// only if it wasn't running before, so a PowerPoint the person has open stays as it is.
const PS = `
$ErrorActionPreference = 'Stop'
$deck = $env:COCKPIT_DECK; $out = $env:COCKPIT_PDF
$was = @(Get-Process POWERPNT -ErrorAction SilentlyContinue).Count -gt 0
$pp = New-Object -ComObject PowerPoint.Application
try {
  $p = $pp.Presentations.Open($deck, -1, 0, 0)
  try { $p.SaveAs($out, 32) } finally { $p.Close() }
} finally {
  if (-not $was -and $pp.Presentations.Count -eq 0) { $pp.Quit() }
  [void][Runtime.InteropServices.Marshal]::ReleaseComObject($pp)
}
`

async function withPowerPoint(deck, out) {
  const tmp = out + '.part.pdf'
  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS], { env: { ...process.env, COCKPIT_DECK: path.resolve(deck), COCKPIT_PDF: tmp } })
  if (!exists(tmp)) throw new Error('PowerPoint made no PDF')
  fs.renameSync(tmp, out)
}

async function withLibreOffice(soffice, deck, out) {
  // its own profile folder, so a LibreOffice the person has open doesn't swallow the request
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-slides-'))
  try {
    const profile = 'file:///' + path.join(work, 'profile').replace(/\\/g, '/').replace(/^\/+/, '')
    await run(soffice, [`-env:UserInstallation=${profile}`, '--headless', '--convert-to', 'pdf', '--outdir', work, path.resolve(deck)])
    const made = path.join(work, path.basename(deck).replace(/\.[^.]+$/, '') + '.pdf')
    if (!exists(made)) throw new Error('LibreOffice made no PDF')
    fs.copyFileSync(made, out)
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

/** Who can make the PDF on this computer, in the order tried. */
export function makers() {
  // (tests name them: COCKPIT_SLIDES_MAKERS=none, or PowerPoint,LibreOffice)
  const named = process.env.COCKPIT_SLIDES_MAKERS
  if (named !== undefined) return named.split(',').filter(m => m === 'PowerPoint' || m === 'LibreOffice')
  const m = []
  if (powerPointThere()) m.push('PowerPoint')
  if (sofficePath()) m.push('LibreOffice')
  return m
}

/**
 * The deck's PDF: the kept one, or made now (seconds). Throws a UserError saying why when it can't be made; the
 * viewer then stays on the text. Two asks for the same deck share the one making.
 */
export async function slidesPdf(deck, { use } = {}) {
  const out = pdfPathOf(deck)
  if (exists(out)) return out
  if (making.has(out)) return making.get(out)
  const job = (async () => {
    fs.mkdirSync(path.dirname(out), { recursive: true })
    const why = []
    const order = use || makers()
    if (!order.length) throw new UserError('Showing the slides as they look needs PowerPoint or LibreOffice on this computer. Their text is under Text.')
    for (const who of order) {
      try {
        if (who === 'PowerPoint') await withPowerPoint(deck, out)
        else await withLibreOffice(sofficePath(), deck, out)
        return out
      } catch (e) {
        why.push(`${who}: ${e.message}`)
      }
    }
    throw new UserError(`Couldn't make the slides (${why.join('; ')}). Their text is under Text.`)
  })().finally(() => making.delete(out))
  making.set(out, job)
  return job
}
