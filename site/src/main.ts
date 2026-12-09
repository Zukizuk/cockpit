import './styles.css'

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel) as T
const $$ = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)]
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
const root = document.documentElement
root.classList.add('js')

// ---------- the hero board ----------
// Two layouts in board pixels: a wide board, and a tall one for phones.
// Each card is [left, top, width]; a card a layout leaves out is hidden.
type Layout = {
  w: number
  h: number
  c: Record<string, [number, number, number]>
  orb: [number, number]
  whisper: [number, number, number]
  arrow: [string, string] | null
}
const LAYOUTS: Record<'wide' | 'tall', Layout> = {
  wide: {
    w: 1240, h: 540,
    c: { 'plan-note': [70, 60, 230], table: [340, 40, 380], link: [760, 50, 290], ask: [780, 250, 270], snip: [340, 300, 300], pink: [90, 330, 200], green: [1080, 90, 150] },
    orb: [1150, 450], whisper: [790, 462, 340], arrow: ['plan-note', 'table'],
  },
  tall: {
    w: 420, h: 820,
    c: { 'plan-note': [20, 20, 190], table: [20, 200, 380], ask: [150, 440, 250], snip: [20, 600, 280], pink: [226, 40, 170] },
    orb: [340, 740], whisper: [30, 748, 290], arrow: null,
  },
}

const board = $('#board')
const shell = $('#shell')
const orb = $('#orb')
const whisper = $('#whisper')
const live = $('#live')
const cursor = $('#cursor')
const frame = $('#frame')
const frameLabel = $('#frameLabel')
const cards = $$('#board .c')
let mode: keyof typeof LAYOUTS | '' = ''

const px = (n: number) => `${n}px`
const boardScale = () => parseFloat(getComputedStyle(board).getPropertyValue('--s')) || 1

function place() {
  const m = shell.clientWidth < 720 ? 'tall' : 'wide'
  const lay = LAYOUTS[m]
  if (m !== mode) {
    mode = m
    board.style.setProperty('--dw', px(lay.w))
    board.style.setProperty('--dh', px(lay.h))
    for (const el of cards) {
      const p = lay.c[el.dataset.k ?? '']
      el.hidden = !p
      if (p) Object.assign(el.style, { left: px(p[0]), top: px(p[1]), width: px(p[2]) })
    }
    Object.assign(orb.style, { left: px(lay.orb[0]), top: px(lay.orb[1]) })
    Object.assign(whisper.style, { left: px(lay.whisper[0]), top: px(lay.whisper[1]), width: px(lay.whisper[2]) })
  }
  const s = Math.min(1, (shell.clientWidth - 16) / lay.w)
  board.style.setProperty('--s', String(s))
  shell.style.setProperty('--bh', px(Math.round(lay.h * s + 24)))
  drawArrow()
}

function drawArrow() {
  const path = $<SVGPathElement>('#arrow path')
  const lay = mode ? LAYOUTS[mode] : null
  if (!lay?.arrow) { path.setAttribute('d', ''); return }
  const a = board.querySelector<HTMLElement>(`[data-k="${lay.arrow[0]}"]`)
  const b = board.querySelector<HTMLElement>(`[data-k="${lay.arrow[1]}"]`)
  if (!a || !b) return
  const x1 = a.offsetLeft + a.offsetWidth, y1 = a.offsetTop + a.offsetHeight / 2
  const x2 = b.offsetLeft - 6, y2 = b.offsetTop + 60, mx = (x1 + x2) / 2
  path.setAttribute('d', `M${x1 + 6} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2} M${x2 - 9} ${y2 - 6} L${x2} ${y2} L${x2 - 9} ${y2 + 6}`)
}

new ResizeObserver(place).observe(shell)

// The small boards beside each feature, and the feature tiles: a fixed stage scaled to fit.
for (const v of $$('.vig')) {
  const stage = document.createElement('div')
  stage.className = 'stage'
  while (v.firstChild) stage.appendChild(v.firstChild)
  v.appendChild(stage)
}
const vigObserver = new ResizeObserver((entries) => {
  for (const e of entries) {
    const v = e.target as HTMLElement
    const k = Math.min(1, (v.clientWidth - 16) / 520)
    v.style.setProperty('--vs', String(k))
    v.style.height = px(Math.round(340 * k + 16))
  }
})
$$('.vig').forEach((v) => vigObserver.observe(v))
const tileObserver = new ResizeObserver((entries) => {
  for (const e of entries) (e.target as HTMLElement).style.setProperty('--vs', String(Math.min(1, (e.target.clientWidth - 12) / 360)))
})
$$('.tv').forEach((v) => tileObserver.observe(v))

// The orb looks at what's being added, and at your pointer otherwise.
let busy = false
function lookAt(x: number, y: number) {
  const dx = x - (orb.offsetLeft + 23), dy = y - (orb.offsetTop + 23), d = Math.hypot(dx, dy) || 1
  orb.style.setProperty('--look-x', px(+(dx / d * 4).toFixed(1)))
  orb.style.setProperty('--look-y', px(+(dy / d * 3).toFixed(1)))
}
shell.addEventListener('pointermove', (e) => {
  if (busy || reduce) return
  const r = board.getBoundingClientRect(), s = boardScale()
  lookAt((e.clientX - r.left) / s, (e.clientY - r.top) / s)
})

// You add some things, Claude adds others. The caption types out; screen readers get it once.
let timers: number[] = []
const later = (fn: () => void, ms: number) => { timers.push(window.setTimeout(fn, ms)) }
function typeOut(text: string) {
  live.textContent = text
  whisper.textContent = ''
  if (reduce) { whisper.textContent = text; return }
  ;[...text].forEach((ch, i) => later(() => { whisper.textContent += ch }, i * 22))
}
const moveCursor = (x: number, y: number) => Object.assign(cursor.style, { left: px(x), top: px(y) })
const END = "Your things and Claude's work, side by side."

function play() {
  timers.forEach(clearTimeout)
  timers = []
  busy = true
  orb.classList.add('working')
  const steps = $$('#board .drop').filter((el) => !el.hidden).sort((a, b) => Number(a.dataset.o) - Number(b.dataset.o))
  const done = () => {
    frame.style.opacity = '0'
    cursor.style.opacity = '0'
    busy = false
    orb.classList.remove('working')
    orb.style.setProperty('--look-x', '0px')
    orb.style.setProperty('--look-y', '0px')
    typeOut(END)
  }
  if (reduce) { steps.forEach((el) => el.classList.add('in')); done(); return }
  steps.forEach((el) => el.classList.remove('in'))
  frame.style.opacity = '0'
  cursor.style.opacity = '0'
  const lay = LAYOUTS[mode || 'wide']
  moveCursor(lay.w * 0.45, lay.h - 20)
  let t = 700
  for (const el of steps) {
    const you = el.dataset.who === 'you'
    const cx = el.offsetLeft + el.offsetWidth * 0.4, cy = el.offsetTop + 26
    later(() => {
      typeOut(el.dataset.say ?? '')
      if (you) { frame.style.opacity = '0'; cursor.style.opacity = '1'; moveCursor(cx, cy) }
      lookAt(cx, cy)
    }, t)
    later(() => {
      el.classList.add('in')
      if (you) {
        cursor.classList.add('press')
        later(() => cursor.classList.remove('press'), 170)
        el.classList.add('flash')
        later(() => el.classList.remove('flash'), 850)
        return
      }
      cursor.style.opacity = '0'
      const p = 6
      Object.assign(frame.style, { left: px(el.offsetLeft - p), top: px(el.offsetTop - p), width: px(el.offsetWidth + p * 2), height: px(el.offsetHeight + p * 2), opacity: '1' })
      frameLabel.textContent = `Claude · ${el.dataset.label ?? ''}`
    }, t + (you ? 750 : 250))
    t += 1600
  }
  later(done, t)
}

// The frame's gradient turns while it's on screen.
let angle = 0
if (!reduce) {
  const spin = () => {
    angle = (angle + 0.6) % 360
    frame.style.setProperty('--fa', `${angle}deg`)
    requestAnimationFrame(spin)
  }
  requestAnimationFrame(spin)
}
$('#replay').addEventListener('click', play)

// Drag any card on the hero board, or move it with the arrow keys.
const STEP: Record<string, [number, number]> = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }
for (const el of cards) {
  el.addEventListener('pointerdown', (e) => {
    const s = boardScale(), sx = e.clientX, sy = e.clientY, ox = el.offsetLeft, oy = el.offsetTop
    el.setPointerCapture(e.pointerId)
    el.classList.add('dragging')
    const move = (ev: PointerEvent) => {
      el.style.left = px(ox + (ev.clientX - sx) / s)
      el.style.top = px(oy + (ev.clientY - sy) / s)
      drawArrow()
    }
    const up = () => {
      el.classList.remove('dragging')
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  })
  el.addEventListener('keydown', (e) => {
    const d = STEP[e.key]
    if (!d) return
    e.preventDefault()
    el.style.left = px(el.offsetLeft + d[0])
    el.style.top = px(el.offsetTop + d[1])
    drawArrow()
  })
}

// ---------- downloads for the visitor's computer ----------
type UAData = { platform?: string; getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string }> }
const uaData = (navigator as Navigator & { userAgentData?: UAData }).userAgentData
const uaText = (uaData?.platform || navigator.platform || navigator.userAgent).toLowerCase()
const os = /mac|iphone|ipad/.test(uaText) ? 'mac' : /win/.test(uaText) ? 'win' : /linux|x11|cros/.test(uaText) ? 'linux' : 'mac'
const mine = document.querySelector<HTMLElement>(`.os[data-os="${os}"]`)
if (mine) {
  mine.classList.add('mine')
  mine.querySelector<HTMLElement>('.you')!.hidden = false
  mine.parentElement?.prepend(mine)
}
const heroDl = $<HTMLAnchorElement>('#heroDl')
const FIRST: Record<string, [string, string]> = {
  mac: ['Download for Mac', 'https://github.com/Zukizuk/cockpit/releases/download/v0.2.64/Cockpit-0.2.64-mac-arm64.zip'],
  win: ['Download for Windows', 'https://github.com/Zukizuk/cockpit/releases/download/v0.2.64/Cockpit-Setup-0.2.64.exe'],
  linux: ['Install on Linux', '#download'],
}
$('#heroDlText').textContent = FIRST[os][0]
heroDl.href = FIRST[os][1]
// Cockpit takes Cmd for Ctrl on a Mac, so show the Mac key there.
if (os === 'mac') for (const k of $$('.kbd')) if (k.textContent === 'Ctrl') k.textContent = '⌘'
// Chromium browsers can tell Apple silicon from Intel; Safari can't, so Apple silicon stays the default.
const macFiles = $$<HTMLAnchorElement>('.os[data-os="mac"] .files a')
const pickMac = (arm: boolean) => {
  macFiles.forEach((a, i) => a.classList.toggle('pick', arm ? i === 0 : i === 1))
  if (os === 'mac' && macFiles.length > 1) heroDl.href = macFiles[arm ? 0 : 1].href
}
if (os === 'mac') {
  pickMac(true)
  uaData?.getHighEntropyValues?.(['architecture']).then((v) => pickMac(v.architecture !== 'x86')).catch(() => {})
}

// ---------- light and dark: follows the computer until the visitor picks ----------
const dark = matchMedia('(prefers-color-scheme: dark)')
const themeButton = $('#theme')
let chosen: string | null = null
try { chosen = localStorage.getItem('cockpit-theme') } catch { /* storage blocked: follow the computer */ }
function applyTheme() {
  const isDark = chosen ? chosen === 'dark' : dark.matches
  if (chosen) root.dataset.theme = chosen
  else delete root.dataset.theme
  root.classList.toggle('is-dark', isDark)
  themeButton.setAttribute('aria-label', isDark ? 'Switch to light theme' : 'Switch to dark theme')
}
themeButton.addEventListener('click', () => {
  chosen = root.classList.contains('is-dark') ? 'light' : 'dark'
  try { localStorage.setItem('cockpit-theme', chosen) } catch { /* keeps it for this visit */ }
  applyTheme()
})
dark.addEventListener('change', applyTheme)
applyTheme()

// ---------- copy buttons ----------
for (const b of $$<HTMLButtonElement>('.copy')) {
  b.addEventListener('click', async () => {
    const text = b.previousElementSibling?.textContent ?? ''
    try { await navigator.clipboard.writeText(text); b.textContent = 'Copied' } catch { b.textContent = 'Select it' }
    setTimeout(() => { b.textContent = 'Copy' }, 1600)
  })
}

// The nav gets a border once the page moves.
addEventListener('scroll', () => $('#nav').classList.toggle('scrolled', scrollY > 8), { passive: true })

// ---------- sections arrive as you scroll; tiles and vignettes move only while in view ----------
const arriving = $$('.never .wrap>div,.feat .txt,.vig,.more-hd,.tile,.agents>*,.zone,.zone-out,.log article,.os,#ph,#ch,#dh,#oh')
for (const el of arriving) {
  el.classList.add('rv')
  el.style.setProperty('--i', String([...(el.parentElement?.children ?? [])].indexOf(el) % 4))
}
const moving = $$('.tile,.vig')
if ('IntersectionObserver' in window) {
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); seen.unobserve(e.target) }
  }, { rootMargin: '0px 0px -6% 0px' })
  arriving.forEach((el) => seen.observe(el))
  const inView = new IntersectionObserver((entries) => {
    for (const e of entries) e.target.classList.toggle('on', e.isIntersecting)
  }, { threshold: 0.3 })
  moving.forEach((el) => inView.observe(el))
} else {
  arriving.forEach((el) => el.classList.add('in'))
  moving.forEach((el) => el.classList.add('on'))
}

place()
play()
