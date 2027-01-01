// Working pages: small HTML pages on the board (a checklist, a calculator, a budget splitter, a drawing from a chat)
// that keep what's typed in them. A page runs sealed off from Cockpit (a sandbox with no origin of its own), so it
// can't save anything itself: a short script put into it as it's served tells the board what's in its fields, and the
// board keeps that with the card's entry (pageState) and hands it back when the page opens again.
//
// What's kept, for any page: every input, text box, choice and checkbox (by its id, else its name, else its place),
// and anything with contenteditable. A page written for Cockpit can keep more with window.cockpit:
//   cockpit.get(key) / cockpit.set(key, value)   (a value that goes into JSON)
//   addEventListener('cockpit-ready', …)          (fired once what was kept is back in place)
import fs from 'node:fs'
import path from 'node:path'
import { UserError, writeFileAtomic } from './config.js'
import { ensureNotes, notesRoot, slug } from './notes.js'

/** The most a page may keep (its JSON). */
export const MAX_STATE = 256 * 1024
/** The most a page Claude writes may be. */
const MAX_PAGE = 2 * 1024 * 1024

/** What a page keeps, checked: a JSON object no bigger than MAX_STATE. */
export function cleanState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new UserError('A page keeps an object')
  const text = JSON.stringify(state)
  if (Buffer.byteLength(text) > MAX_STATE) throw new UserError('That page is keeping too much (over 256 KB)')
  return JSON.parse(text)
}

// Runs inside the page (no Cockpit code in reach, only messages to the board around it).
// A page runs sealed off (no origin of its own), where localStorage and sessionStorage throw: a page that keeps
// something in them (a checklist's ticks, a counter) stopped with an error. Here they are stand-ins kept in memory, so
// such a page works while it's open (what's typed in its boxes is kept by the keeper below, as for any page).
const STORAGE = `(function () {
  function mem() {
    var d = {}
    return {
      getItem: function (k) { k = String(k); return Object.prototype.hasOwnProperty.call(d, k) ? d[k] : null },
      setItem: function (k, v) { d[String(k)] = String(v) },
      removeItem: function (k) { delete d[String(k)] },
      clear: function () { d = {} },
      key: function (i) { var ks = Object.keys(d); return i < ks.length ? ks[i] : null },
      get length() { return Object.keys(d).length }
    }
  }
  ;['localStorage', 'sessionStorage'].forEach(function (n) {
    try { void window[n].length } catch (err) {
      try { Object.defineProperty(window, n, { value: mem(), configurable: true }) } catch (e) {}
    }
  })
})()`

const KEEPER = `(function () {
  if (window.parent === window || window.__cockpitKeeper) return
  window.__cockpitKeeper = true
  var state = {}, ready = false, timer = 0, readyFns = []
  var SKIP = ['button', 'submit', 'reset', 'file', 'password', 'hidden', 'image']
  function fields() {
    return Array.prototype.slice.call(document.querySelectorAll('input, textarea, select, [contenteditable]')).filter(function (e) {
      if (e.hasAttribute('data-cockpit-skip') || e.closest('[data-cockpit-send]')) return false
      if (e.tagName === 'INPUT' && SKIP.indexOf((e.type || '').toLowerCase()) >= 0) return false
      if (e.hasAttribute('contenteditable') && e.getAttribute('contenteditable') === 'false') return false
      return true
    })
  }
  function key(e, i) {
    if (e.id) return '#' + e.id
    if (e.name) return (e.type || '').toLowerCase() === 'radio' ? 'n:' + e.name + '=' + e.value : 'n:' + e.name
    return e.tagName.toLowerCase() + ':' + i
  }
  var editable = function (e) { return !('value' in e) || e.tagName === 'LI' }
  function read() {
    var out = {}
    for (var p in pending) out[p] = pending[p]
    fields().forEach(function (e, i) {
      var t = (e.type || '').toLowerCase()
      out[key(e, i)] = t === 'checkbox' || t === 'radio' ? e.checked : e.isContentEditable && editable(e) ? e.innerHTML : e.value
    })
    return out
  }
  function fire(e, name) { e.dispatchEvent(new Event(name, { bubbles: true })) }
  // what was kept for fields not there yet (a page that draws some later): put in as they appear, once each
  var pending = {}
  function apply(f) {
    fields().forEach(function (e, i) {
      var k = key(e, i)
      if (!(k in f)) return
      var v = f[k]
      delete pending[k]
      var t = (e.type || '').toLowerCase()
      if (t === 'checkbox' || t === 'radio') {
        if (e.checked !== !!v) { e.checked = !!v; fire(e, 'input'); fire(e, 'change') }
      } else if (e.isContentEditable && editable(e)) {
        if (e.innerHTML !== v) { e.innerHTML = v; fire(e, 'input') }
      } else if (e.value !== v) {
        e.value = v; fire(e, 'input'); fire(e, 'change')
      }
    })
  }
  // Each answer with the words it sits under, as the user sees them, so whoever reads it back knows what was asked
  // (a field's id alone says nothing): a choice's group under its question, a box under its label or question.
  function words(e) { return ((e && (e.innerText || e.textContent)) || '').replace(/\\s+/g, ' ').trim() }
  function ownLabel(e) {
    var l = (e.id && document.querySelector('label[for="' + (window.CSS && CSS.escape ? CSS.escape(e.id) : e.id) + '"]')) || e.closest('label')
    var t = l ? words(l) : ''
    return t || e.getAttribute('aria-label') || ''
  }
  // the question a field is under: its fieldset's legend, else the nearest block round it with words of its own
  // (what is left of its text once the fields, their labels and buttons are taken out)
  var NOT_OWN = ['LABEL', 'INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'BUTTON', 'SCRIPT', 'STYLE']
  function own(n) {
    var out = ''
    Array.prototype.forEach.call(n.childNodes, function (c) {
      if (c.nodeType === 3) out += ' ' + c.nodeValue
      else if (c.nodeType === 1 && NOT_OWN.indexOf(c.tagName) < 0 && !c.hasAttribute('contenteditable') && !c.hasAttribute('data-cockpit-send')) out += ' ' + own(c)
    })
    return out
  }
  function questionOf(e) {
    var set = e.closest('fieldset'), legend = set && set.querySelector('legend')
    if (legend && words(legend)) return words(legend)
    for (var n = e.parentElement, i = 0; n && n !== document.body && i < 8; n = n.parentElement, i++) {
      // (the field's own label is its option's name, not the question)
      if (NOT_OWN.indexOf(n.tagName) >= 0) continue
      var t = own(n).replace(/\\s+/g, ' ').trim()
      if (t) return t.slice(0, 240)
    }
    return ''
  }
  function answers() {
    var out = [], groups = {}
    fields().forEach(function (e) {
      var t = (e.type || '').toLowerCase(), q = questionOf(e)
      if (t === 'radio' || t === 'checkbox') {
        var g = t + ':' + (e.name || q)
        if (!(g in groups)) { groups[g] = out.length; out.push({ question: q || ownLabel(e), picked: [] }) }
        if (e.checked) out[groups[g]].picked.push(ownLabel(e) || e.value || 'ticked')
        return
      }
      var a = e.isContentEditable && editable(e) ? words(e) : String(e.value || '').trim()
      if (e.tagName === 'SELECT' && e.selectedOptions && e.selectedOptions[0]) a = words(e.selectedOptions[0])
      // (a box under a question with a choice too: its own label or placeholder says which box it is)
      var label = ownLabel(e) || e.getAttribute('placeholder') || ''
      out.push({ question: label && q && label !== q ? q + ' (' + label + ')' : label || q, answer: a })
    })
    return out.map(function (x) {
      return x.picked ? { question: x.question, answer: x.picked.join(', ') } : x
    }).filter(function (x) { return x.answer !== '' })
  }
  // the page as the user sees it: told to the board once it has loaded, and again when that changes, so an agent reads
  // what its scripts drew without anybody typing in it first
  function shown() { return ((document.body && document.body.innerText) || '').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 20000) }
  var told = null, tellTimer = 0
  function tellShown() {
    tellTimer = 0
    try {
      var now = shown()
      if (now === told) return
      told = now
      parent.postMessage({ cockpitPage: 'shows', text: now }, '*')
    } catch (err) {}
  }
  // (a clock on the page changes every second: told at most every 2 s)
  function soon() { if (!tellTimer) tellTimer = setTimeout(tellShown, 2000) }
  function watchShown() {
    setTimeout(tellShown, 300)
    if (window.MutationObserver && document.body) new MutationObserver(soon).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open'] })
  }
  function flush() {
    clearTimeout(timer)
    timer = 0
    if (!ready) return
    state.fields = read()
    try { state.answers = answers() } catch (err) {}
    // the page as the user sees it (one drawn by a script reads, from its file, as little more than its heading)
    try { state.shown = shown() } catch (err) {}
    // (its page named: a last save sent as the frame goes arrives with no frame to know it by)
    parent.postMessage({ cockpitPage: 'save', state: state, id: myId, at: editedAt }, '*')
  }
  // Send: what's in the page goes now to the chat that made it; the board answers how that went, said under the button
  document.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest && e.target.closest('[data-cockpit-send] button')
    if (!btn || !ready) return
    flush()
    btn.disabled = true
    var say = document.querySelector('[data-cockpit-send] [data-say]')
    if (say) say.textContent = 'Sending…'
    parent.postMessage({ cockpitPage: 'send', state: state }, '*')
  }, true)
  addEventListener('message', function (e) {
    if (e.source !== parent || !e.data || e.data.cockpitPage !== 'sent') return
    var btn = document.querySelector('[data-cockpit-send] button'), say = document.querySelector('[data-cockpit-send] [data-say]')
    if (btn) btn.disabled = false
    if (say) say.textContent = String(e.data.text || '')
  })
  var quiet = false
  var myId = ''
  // when this frame was last changed (typed in, ticked, set, filled): a save says it, so one from the page's other
  // frame that's older than a change here never undoes it (full screen's last save arriving after a tick on the card)
  var editedAt = 0
  // fields changed before what was kept came in: what was kept doesn't overwrite them
  var touched = {}
  function save(e) {
    if (quiet) return
    editedAt = Date.now()
    var t = e && e.target
    if (!ready && t && t.nodeType === 1) { var i = fields().indexOf(t); if (i >= 0) touched[key(t, i)] = true }
    clearTimeout(timer)
    timer = setTimeout(flush, 300)
  }
  // going away (the board reloads, the card is closed): what's waiting is sent now
  addEventListener('pagehide', function () { if (timer) flush() })
  window.cockpit = {
    get: function (k) { return (state.data || {})[k] },
    set: function (k, v) { state.data = state.data || {}; state.data[k] = v; save() },
    onReady: function (fn) { ready ? fn() : readyFns.push(fn) },
  }
  // Claude filling in boxes on the page as it is (its card's fill): put in, kept like anything typed
  addEventListener('message', function (e) {
    if (e.source !== parent || !e.data || e.data.cockpitPage !== 'fill' || !e.data.fields || typeof e.data.fields !== 'object') return
    for (var k in e.data.fields) pending[k] = e.data.fields[k]
    editedAt = Date.now()
    quiet = true
    try { apply(e.data.fields) } finally { quiet = false }
    if (ready) flush()
  })
  // the board copying the card as a picture (it can't see into this sealed page): a copy of the page as it looks now,
  // what's typed and ticked written into it, its drawings (canvas) as pictures, and no scripts, to draw in its place
  addEventListener('message', function (e) {
    if (e.source !== parent || !e.data || e.data.cockpitPage !== 'snapshot') return
    var html = ''
    try {
      var live = document.documentElement, copy = live.cloneNode(true)
      var from = live.querySelectorAll('input, textarea, select, canvas'), to = copy.querySelectorAll('input, textarea, select, canvas')
      for (var i = 0; i < from.length && i < to.length; i++) {
        var a = from[i], b = to[i], t = (a.type || '').toLowerCase()
        if (a.tagName === 'CANVAS') {
          try {
            var img = document.createElement('img')
            img.src = a.toDataURL('image/png')
            img.setAttribute('style', a.getAttribute('style') || '')
            img.width = a.clientWidth || a.width
            img.height = a.clientHeight || a.height
            b.parentNode.replaceChild(img, b)
          } catch (err) {}
        } else if (t === 'checkbox' || t === 'radio') {
          if (a.checked) b.setAttribute('checked', '')
          else b.removeAttribute('checked')
        } else if (a.tagName === 'TEXTAREA') b.textContent = a.value
        else if (a.tagName === 'SELECT') {
          for (var j = 0; j < a.options.length && j < b.options.length; j++) {
            if (a.options[j].selected) b.options[j].setAttribute('selected', '')
            else b.options[j].removeAttribute('selected')
          }
        } else b.setAttribute('value', a.value)
      }
      Array.prototype.forEach.call(copy.querySelectorAll('script'), function (n) { n.remove() })
      var head = copy.querySelector('head')
      if (head) {
        var base = document.createElement('base')
        base.href = location.href
        head.insertBefore(base, head.firstChild)
      }
      html = '<!DOCTYPE html>' + copy.outerHTML
    } catch (err) {}
    parent.postMessage({ cockpitPage: 'snapshot', n: e.data.n, html: html, scroll: [scrollX, scrollY] }, '*')
  })
  // what was typed in this page's other frame (its card, or full screen): shown here, not saved again
  addEventListener('message', function (e) {
    var s = e.data && e.data.state
    if (e.source !== parent || !e.data || e.data.cockpitPage !== 'sync' || !s || typeof s !== 'object') return
    var at = Number(e.data.at) || 0
    // (come before what was kept: put in once that has, unless it's older)
    if (!ready) { if (!early || at >= early.at) early = { state: s, at: at }; return }
    takeSync(s, at)
  })
  var early = null
  function takeSync(s, at) {
    if (at < editedAt) return
    editedAt = at
    state = s
    quiet = true
    try { apply(s.fields || {}) } finally { quiet = false }
  }
  addEventListener('message', function (e) {
    if (e.source !== parent || !e.data || e.data.cockpitPage !== 'state' || ready) return
    if (typeof e.data.id === 'string') myId = e.data.id
    state = e.data.state && typeof e.data.state === 'object' ? e.data.state : {}
    if (state.fields) {
      for (var t in touched) delete state.fields[t]
      for (var k in state.fields) pending[k] = state.fields[k]
      // (putting back what was kept isn't a change: it saves nothing, so it can't pass for newer than a change made in
      // the page's other frame meanwhile)
      quiet = true
      try { apply(state.fields) } finally { quiet = false }
      if (window.MutationObserver) {
        var seen = new MutationObserver(function () {
          if (!Object.keys(pending).length) return seen.disconnect()
          quiet = true
          try { apply(pending) } finally { quiet = false }
        })
        seen.observe(document.documentElement, { childList: true, subtree: true })
      }
    }
    ready = true
    if (early) { takeSync(early.state, early.at); early = null }
    readyFns.splice(0).forEach(function (fn) { try { fn() } catch (err) {} })
    dispatchEvent(new Event('cockpit-ready'))
  })
  document.addEventListener('input', save, true)
  document.addEventListener('change', save, true)
  // a pinch or Ctrl+wheel, or Ctrl + / Ctrl − / Ctrl 0, over the page would zoom the whole window (Edge remembers it,
  // pushing the tray and the pill off screen): it zooms the board instead, as everywhere else on it
  // a plain wheel the page can't use (nothing in it scrolls further that way) moves the board, so a scroll across the
  // board doesn't stop dead on a page; one the page can use scrolls it, till that scroll stops
  var ownUntil = 0
  var canScroll = function (from, dx, dy) {
    for (var p = from; p && p.nodeType === 1; p = p.parentElement) {
      var cs = getComputedStyle(p)
      var root = p === document.scrollingElement
      if (dy && (root || /auto|scroll/.test(cs.overflowY)) && (dy > 0 ? p.scrollTop + p.clientHeight < p.scrollHeight - 1 : p.scrollTop > 0)) return true
      if (dx && (root || /auto|scroll/.test(cs.overflowX)) && (dx > 0 ? p.scrollLeft + p.clientWidth < p.scrollWidth - 1 : p.scrollLeft > 0)) return true
    }
    return false
  }
  addEventListener('wheel', function (e) {
    if (!e.ctrlKey && !e.metaKey) {
      if (parent === window) return
      var k = e.deltaMode === 1 ? 20 : 1
      var side = e.shiftKey && !/Mac/.test(navigator.platform)
      var dx = side ? e.deltaY * k : e.deltaX * k
      var dy = side ? 0 : e.deltaY * k
      var now = Date.now()
      if (now < ownUntil || canScroll(e.target, dx, dy)) return void (ownUntil = now + 300)
      e.preventDefault()
      parent.postMessage({ cockpitPage: 'pan', dx: dx, dy: dy }, '*')
      return
    }
    e.preventDefault()
    parent.postMessage({ cockpitPage: 'zoom', deltaY: e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY }, '*')
  }, { passive: false })
  addEventListener('keydown', function (e) {
    if ((!e.ctrlKey && !e.metaKey) || e.altKey || ['=', '+', '-', '0'].indexOf(e.key) < 0) return
    e.preventDefault()
    parent.postMessage({ cockpitPage: 'zoom', key: e.key }, '*')
  }, true)
  // a screenshot pasted here (a page has nowhere to keep a picture): it goes on the board, as a picture card beside it
  addEventListener('paste', function (e) {
    var cd = e.clipboardData
    if (!cd || (cd.getData('text') || '').trim()) return
    var img = Array.prototype.slice.call(cd.items || []).filter(function (i) { return i.kind === 'file' && i.type.indexOf('image/') === 0 })[0]
    var file = img && img.getAsFile()
    if (!file) return
    e.preventDefault()
    parent.postMessage({ cockpitPage: 'pasteImage', file: file }, '*')
  }, true)
  // words selected in the page: told to the board, which shows its Comment button above them (a page can't reach it)
  var lastPick = ''
  function tellPick() {
    setTimeout(function () {
      var sel = getSelection()
      var text = sel && !sel.isCollapsed && sel.rangeCount ? String(sel).replace(/\\s+/g, ' ').trim() : ''
      var at = document.activeElement
      if (at && /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName)) text = ''
      if (!text && !lastPick) return
      lastPick = text
      var r = text ? sel.getRangeAt(0).getBoundingClientRect() : null
      parent.postMessage({ cockpitPage: 'selection', text: text.slice(0, 2000), rect: r ? { left: r.left, right: r.right, top: r.top } : null }, '*')
    }, 120)
  }
  document.addEventListener('mouseup', tellPick, true)
  document.addEventListener('keyup', tellPick, true)
  document.addEventListener('selectionchange', function () { if (lastPick && getSelection().isCollapsed) tellPick() })
  addEventListener('message', function (e) { if (e.source === parent && e.data && e.data.cockpitPage === 'unselect') { lastPick = ''; getSelection().removeAllRanges() } })
  function hello() { parent.postMessage({ cockpitPage: 'hello' }, '*'); watchShown() }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hello)
  else hello()
})()`

/**
 * Every working page Claude makes ends with a box for anything else the user wants Claude to know: part of the form,
 * kept with what's typed in it, and read by Claude with the rest (its field is #cockpit-anything-else). Not added to
 * a page that already has one of its own.
 */
export const ANYTHING_ELSE = `<div data-cockpit-note style="margin:24px 0 8px;padding:12px 14px;border-radius:10px;background:rgba(127,127,127,.12);font:13px/1.4 system-ui,sans-serif;color:inherit">
<label for="cockpit-anything-else" style="display:block;font-weight:600;margin-bottom:6px">Anything else for Claude</label>
<textarea id="cockpit-anything-else" rows="2" placeholder="Something the form doesn't ask, a change of mind, a question…" style="box-sizing:border-box;width:100%;min-height:52px;padding:8px 10px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:rgba(127,127,127,.08);color:inherit;font:inherit;resize:vertical"></textarea>
</div>`
const hasOwnNote = html => /cockpit-anything-else|data-cockpit-note|anything else for claude|notes? for claude/i.test(html)

/** Who a page's Send goes to, in a word: the agent of the chat that made it ("Claude · cockpit" is Claude). */
const agentWord = to => (String(to || '').split(' · ')[0].trim() || 'Claude').replace(/[<&>"]/g, '').slice(0, 40)
/**
 * The bar at the end of every working page: Send, which hands what's in it back to the chat that made it (that chat is
 * woken, or told on its next look at the board), and a line saying how it went.
 */
export const sendBar = to =>
  `<div data-cockpit-send style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:12px 0 8px;font:13px/1.4 system-ui,sans-serif;color:inherit">` +
  `<button type="button" title="${String(to || '').replace(/[<&>"]/g, '')}" style="padding:7px 16px;border-radius:8px;border:0;background:#d97757;color:#fff;font:600 13px/1.2 system-ui,sans-serif;cursor:pointer">Send to ${agentWord(to)}</button>` +
  `<span data-say style="opacity:.75">Done? Send it, and ${agentWord(to)} gets what you put here.</span></div>`

/** Whether a file is a working page Claude made (kept in the notes folder's pages/). */
export function isWorkingPage(cfg, file) {
  try {
    const dir = path.resolve(notesRoot(cfg), 'pages') + path.sep
    return path.resolve(file).toLowerCase().startsWith(dir.toLowerCase())
  } catch {
    return false
  }
}

/** Where the page's body ends: the last </body> (one before it is in a script's words). -1 if it has none. */
const bodyEnd = html => [...html.matchAll(/<\/body>/gi)].at(-1)?.index ?? -1

/** The page as served on the board: the keeper put in at the top of its head (or of the page); a working page gets its "Anything else for Claude" box at the end. */
export function withKeeper(html, { note = false, to = '' } = {}) {
  const tag = `<script>${STORAGE}</script><script>${KEEPER}</script>`
  if (note) {
    // its "Anything else for Claude" box (unless it has its own), then Send (unless it has its own: data-cockpit-send)
    const add = (hasOwnNote(html) ? '' : ANYTHING_ELSE) + (/data-cockpit-send/i.test(html) ? '' : sendBar(to))
    const end = bodyEnd(html)
    html = end >= 0 ? html.slice(0, end) + add + html.slice(end) : html + add
  }
  const head = /<head[^<>]*>/i.exec(html)
  if (head) return html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length)
  return tag + html
}

/** A page Claude writes: kept in the notes folder (pages/), a new file each time; returns its path. */
export function savePage(cfg, title, html) {
  const t = String(title || '').trim().slice(0, 120) || 'Page'
  const body = String(html || '')
  if (!body.trim()) throw new UserError('A page needs some HTML')
  if (Buffer.byteLength(body) > MAX_PAGE) throw new UserError('That page is over 2 MB')
  ensureNotes(cfg)
  const dir = path.join(notesRoot(cfg), 'pages')
  fs.mkdirSync(dir, { recursive: true })
  const base = slug(t) || 'page'
  let file = path.join(dir, `${base}.html`)
  for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `${base}-${i}.html`)
  writeFileAtomic(file, wrapPage(t, body))
  return file
}

/**
 * Cockpit's look for a page Claude writes as a fragment: plain type, tables, boxes, buttons and inputs, so Claude needn't
 * send CSS (each page used to carry its own, and each looked different). Claude's own <style> comes after it and wins.
 */
export const PAGE_STYLE = `<style data-cockpit-style>
:root{--ink:#1f2937;--soft:#6b7280;--line:#e5e7eb;--tint:#f6f7f9;--accent:#d97757;--ok:#1a7f37;--no:#c0392b;--warn:#b26a00}
body{font:14px/1.55 "Segoe UI",system-ui,-apple-system,sans-serif;color:var(--ink);margin:0;padding:16px 20px;max-width:760px}
h1{font-size:20px;margin:4px 0 6px}h2{font-size:16px;margin:18px 0 6px}h3{font-size:14px;margin:14px 0 4px}
p{margin:6px 0 10px}ul,ol{margin:6px 0 10px;padding-left:22px}li{margin:3px 0}a{color:#2563eb}
table{border-collapse:collapse;margin:8px 0 12px;font-size:13px}th,td{border:1px solid var(--line);padding:6px 10px;text-align:left;vertical-align:top}th{background:var(--tint);font-weight:600}
code{font:12.5px Consolas,ui-monospace,monospace;background:var(--tint);padding:1px 4px;border-radius:4px}pre{background:var(--tint);padding:10px 12px;border-radius:8px;overflow:auto}
.box{background:var(--tint);border-radius:10px;padding:12px 14px;margin:10px 0}.muted,.meta{color:var(--soft);font-size:12.5px}
.ok{color:var(--ok)}.no{color:var(--no)}.warn{color:var(--warn)}
button{font:600 13px/1.2 inherit;padding:7px 14px;border-radius:8px;border:1px solid var(--line);background:#fff;cursor:pointer}button.primary{background:var(--accent);border-color:var(--accent);color:#fff}
input,select,textarea{font:inherit;border:1px solid #d1d5db;border-radius:6px;padding:5px 8px}textarea{width:100%;min-height:70px;box-sizing:border-box}
label{cursor:pointer}fieldset{border:1px solid var(--line);border-radius:10px;margin:12px 0;padding:10px 14px}legend{font-weight:600;padding:0 4px}
</style>`

// a bare fragment gets a page round it, with the title and Cockpit's look
const wrapPage = (t, body) =>
  /<html[\s>]/i.test(body)
    ? body
    : `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${t.replace(/[<&>]/g, c => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;' })[c])}</title>\n${PAGE_STYLE}\n</head>\n<body>\n${body}\n</body>\n</html>\n`

/**
 * A page Claude made, written anew in place (same file, so the same card, place and comments; its boxes keep what was
 * typed, by their ids), or added to at its end (append). Only a working page, never a file the user put on the board.
 */
/** A page Claude made, written anew (or added to). `whole`: html is the whole file as it was (an Undo puts it back).
 * `was` hears what the file held before (for that Undo). */
export function rewritePage(cfg, file, html, { append = false, whole = false, was } = {}) {
  const body = String(html || '')
  if (!body.trim()) throw new UserError('Give the HTML for the page')
  if (!file || !isWorkingPage(cfg, file)) throw new UserError('Only a page Claude made with addPage can be rewritten')
  let now
  try {
    now = fs.readFileSync(file, 'utf8')
  } catch {
    throw new UserError('That page is no longer there')
  }
  const title = (/<title>([^<]*)<\/title>/i.exec(now)?.[1] || 'Page').replace(/&lt;|&gt;|&amp;/g, m => ({ '&lt;': '<', '&gt;': '>', '&amp;': '&' })[m])
  if (typeof was === 'function') was(now)
  let page
  if (whole) page = body
  else if (append) {
    const end = bodyEnd(now)
    page = end >= 0 ? `${now.slice(0, end)}${body}\n${now.slice(end)}` : now + body
  } else page = wrapPage(title, body)
  if (Buffer.byteLength(page) > MAX_PAGE) throw new UserError('That page is over 2 MB')
  writeFileAtomic(file, page)
  return file
}
