// Pictures made small for the phone (phone-pack.js), by what the computer already has: Cockpit carries no picture
// library of its own.
//   - shrunk(): a picture with its longer side cut to a size. sips on a Mac, .NET's drawing (through PowerShell) on Windows.
//   - faceOf(): what the first page of a PDF, a Word file, a deck or a video looks like, and faceOfPage(): the first
//     screen of a web page. Quick Look, on a Mac only.
// Where neither is there (Linux), or it fails, the answer is null and the caller does without. What's made is kept in
// ~/.cockpit/phone/small under the file's path, size and time (a page's: what's in it), so each is made once.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { DATA_DIR } from './config.js'
import { extOf } from './files.js'

const DIR = () => path.join(DATA_DIR, 'phone', 'small')
const KEEP = 800
/** Drawn by the phone as they are: lines, not dots (svg), or moving (gif). */
const AS_IS = new Set(['svg', 'gif', 'ico'])
const MAC = process.platform === 'darwin'
const WIN = process.platform === 'win32'

/** Runs a program to its end, its words back; stopped after `ms`. */
function run(cmd, args, ms = 20_000) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    // (one that couldn't be started has no pipes, and isn't there to be stopped: phone.js, connect)
    const timer = setTimeout(() => p.pid && p.kill('SIGKILL'), ms)
    p.on('error', e => (clearTimeout(timer), reject(e)))
    p.stdout?.on('data', d => (out += d))
    p.on('close', code => (clearTimeout(timer), code === 0 ? resolve(out) : reject(new Error(`${cmd} ended with ${code}`))))
  })
}

// two at a time: a board of sixty pictures doesn't take the whole computer
let busy = 0
const queue = []
async function inTurn(fn) {
  if (busy >= 2) await new Promise(r => queue.push(r))
  busy++
  try {
    return await fn()
  } finally {
    busy--
    queue.shift()?.()
  }
}

const making = new Map()
const failed = new Set()

const sha1 = text => crypto.createHash('sha1').update(text).digest('hex')
/** A file as it is now: changed, it's another one. */
const asItIs = abs => {
  const st = fs.statSync(abs, { throwIfNoEntry: false })
  return st ? `${path.resolve(abs)}|${st.size}|${st.mtimeMs}` : ''
}

/** The kept picture of `what`, made by `make(out)` (which answers the file it wrote) when there's none. */
async function kept(what, make) {
  const key = sha1(what).slice(0, 24)
  for (const ext of ['jpg', 'png']) {
    const have = path.join(DIR(), `${key}.${ext}`)
    if (fs.existsSync(have)) return have
  }
  if (failed.has(key)) return null
  if (!making.has(key)) {
    const job = inTurn(async () => {
      fs.mkdirSync(DIR(), { recursive: true })
      const tmp = fs.mkdtempSync(path.join(DIR(), 'making-'))
      try {
        const made = await make(tmp)
        if (!made || !fs.statSync(made).size) throw new Error('nothing was made')
        const to = path.join(DIR(), `${key}${path.extname(made).toLowerCase()}`)
        fs.renameSync(made, to)
        return to
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true })
      }
    })
      // (not tried again until the file changes or Cockpit starts again)
      .catch(() => (failed.add(key), null))
      .finally(() => making.delete(key))
    making.set(key, job)
  }
  return making.get(key)
}

/** { w, h, alpha } of a picture, as sips says. */
async function sizeOf(abs) {
  const out = await run('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'hasAlpha', abs])
  const n = k => Number(new RegExp(`${k}: (\\d+)`).exec(out)?.[1]) || 0
  return { w: n('pixelWidth'), h: n('pixelHeight'), alpha: /hasAlpha: yes/.test(out) }
}

const PS = `
param($from, $out, $max)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$i = [System.Drawing.Image]::FromFile($from)
try {
  # a photo lying on its side says so in a tag (0x0112): turned the right way up first
  if ($i.PropertyIdList -contains 274) {
    $t = $i.GetPropertyItem(274).Value[0]
    $turn = @{ 3 = 'Rotate180FlipNone'; 6 = 'Rotate90FlipNone'; 8 = 'Rotate270FlipNone' }[[int]$t]
    if ($turn) { $i.RotateFlip($turn) }
  }
  $k = [Math]::Min(1, $max / [Math]::Max($i.Width, $i.Height))
  $w = [Math]::Max(1, [int]($i.Width * $k)); $h = [Math]::Max(1, [int]($i.Height * $k))
  $b = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($b)
  $g.InterpolationMode = 'HighQualityBicubic'; $g.PixelOffsetMode = 'HighQuality'
  $alpha = [System.Drawing.Image]::IsAlphaPixelFormat($i.PixelFormat)
  if (-not $alpha) { $g.Clear([System.Drawing.Color]::White) }
  $g.DrawImage($i, 0, 0, $w, $h)
  $g.Dispose()
  if ($alpha) { $b.Save("$out.png", [System.Drawing.Imaging.ImageFormat]::Png) }
  else {
    $c = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
    $p = New-Object System.Drawing.Imaging.EncoderParameters 1
    $p.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality, [long]80)
    $b.Save("$out.jpg", $c, $p)
  }
  $b.Dispose()
} finally { $i.Dispose() }
`

/** The picture with its longer side at most `max`, or null when the file itself is as good (small, moving, drawn) or it can't be made. */
export function shrunk(abs, max) {
  if (AS_IS.has(extOf(abs)) || !(MAC || WIN)) return Promise.resolve(null)
  const now = asItIs(abs)
  return !now ? Promise.resolve(null) : kept(`shrunk ${max}|${now}`, async tmp => {
    const out = path.join(tmp, 'small')
    if (WIN) {
      const script = path.join(tmp, 'small.ps1')
      fs.writeFileSync(script, PS)
      await run('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, abs, out, String(max)], 30_000)
      return fs.existsSync(`${out}.png`) ? `${out}.png` : `${out}.jpg`
    }
    const s = await sizeOf(abs)
    // see-through pictures (a window's screenshot has a soft shadow) stay png: a jpg would fill them with black
    const as = s.alpha ? ['png', []] : ['jpeg', ['-s', 'formatOptions', '80']]
    const file = `${out}.${s.alpha ? 'png' : 'jpg'}`
    // (-Z makes a small picture bigger too)
    await run('sips', [...(Math.max(s.w, s.h) > max ? ['-Z', String(max)] : []), '-s', 'format', as[0], ...as[1], abs, '--out', file])
    return file
  })
}

/** How wide or tall a face is at most. */
const FACE = 640
/** What Quick Look shows of a file, as a small picture in `tmp`; null when it shows nothing. */
async function looked(abs, tmp) {
  // (a fifth of a second as a rule; for a file it can't read it may never answer)
  await run('qlmanage', ['-t', '-s', String(FACE), '-o', tmp, abs], 6_000)
  const png = fs.readdirSync(tmp).find(n => n.endsWith('.png'))
  if (!png) return null
  const jpg = path.join(tmp, 'face.jpg')
  await run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '78', path.join(tmp, png), '--out', jpg])
  // a page that draws itself by script comes out blank (Quick Look runs none): one flat colour, which a jpg keeps in
  // about a byte for each 56 dots
  const s = await sizeOf(jpg)
  return fs.statSync(jpg).size > (s.w * s.h) / 48 + 900 ? jpg : null
}
/** How a PDF, Word file, deck or video looks at its start, or null when this computer can't say. */
export function faceOf(abs) {
  const now = MAC && asItIs(abs)
  return now ? kept(`face ${FACE}|${now}`, tmp => looked(abs, tmp)) : Promise.resolve(null)
}

// (Quick Look would draw any picture on this computer that a page names: only what's in the page itself, or on the web)
const ITS_OWN = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src data: https: http: 'unsafe-inline'">`
/** How a web page looks at its start, from its text with all it takes from its folder inside (standAlone, phone-pack.js). */
export function faceOfPage(html) {
  if (!MAC) return Promise.resolve(null)
  return kept(`page ${FACE}|${sha1(html)}`, tmp => {
    const start = /<head[^<>]*>/i.exec(html) ?? /^\s*<!doctype[^<>]*>/i.exec(html)
    const at = start ? start.index + start[0].length : 0
    const file = path.join(tmp, 'page.html')
    fs.writeFileSync(file, html.slice(0, at) + ITS_OWN + html.slice(at))
    return looked(file, tmp)
  })
}

/** Lets go of the oldest, past the newest few hundred. */
export function prunePictures() {
  try {
    const all = fs.readdirSync(DIR()).map(n => ({ n, t: fs.statSync(path.join(DIR(), n)).mtimeMs }))
    if (all.length <= KEEP) return
    all.sort((a, b) => a.t - b.t)
    for (const { n } of all.slice(0, all.length - KEEP)) fs.rmSync(path.join(DIR(), n), { recursive: true, force: true })
  } catch {
    // only a cache
  }
}
