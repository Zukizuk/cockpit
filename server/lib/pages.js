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
const KEEPER = `(function () {
  if (window.parent === window || window.__cockpitKeeper) return
  window.__cockpitKeeper = true
  var state = {}, ready = false, timer = 0, readyFns = []
  var SKIP = ['button', 'submit', 'reset', 'file', 'password', 'hidden', 'image']
  function fields() {
    return Array.prototype.slice.call(document.querySelectorAll('input, textarea, select, [contenteditable]')).filter(function (e) {
      if (e.hasAttribute('data-cockpit-skip')) return false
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
  function flush() {
    clearTimeout(timer)
    timer = 0
    if (!ready) return
    state.fields = read()
    parent.postMessage({ cockpitPage: 'save', state: state }, '*')
  }
  function save() {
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
    apply(e.data.fields)
    if (ready) flush()
  })
  addEventListener('message', function (e) {
    if (e.source !== parent || !e.data || e.data.cockpitPage !== 'state' || ready) return
    state = e.data.state && typeof e.data.state === 'object' ? e.data.state : {}
    if (state.fields) {
      for (var k in state.fields) pending[k] = state.fields[k]
      apply(state.fields)
      if (window.MutationObserver) {
        var seen = new MutationObserver(function () {
          if (!Object.keys(pending).length) return seen.disconnect()
          apply(pending)
        })
        seen.observe(document.documentElement, { childList: true, subtree: true })
      }
    }
    ready = true
    readyFns.splice(0).forEach(function (fn) { try { fn() } catch (err) {} })
    dispatchEvent(new Event('cockpit-ready'))
  })
  document.addEventListener('input', save, true)
  document.addEventListener('change', save, true)
  // a pinch or Ctrl+wheel, or Ctrl + / Ctrl − / Ctrl 0, over the page would zoom the whole window (Edge remembers it,
  // pushing the tray and the pill off screen): it zooms the board instead, as everywhere else on it
  addEventListener('wheel', function (e) {
    if (!e.ctrlKey && !e.metaKey) return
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
  function hello() { parent.postMessage({ cockpitPage: 'hello' }, '*') }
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

/** Whether a file is a working page Claude made (kept in the notes folder's pages/). */
export function isWorkingPage(cfg, file) {
  try {
    const dir = path.resolve(notesRoot(cfg), 'pages') + path.sep
    return path.resolve(file).toLowerCase().startsWith(dir.toLowerCase())
  } catch {
    return false
  }
}

/** The page as served on the board: the keeper put in at the top of its head (or of the page); a working page gets its "Anything else for Claude" box at the end. */
export function withKeeper(html, { note = false } = {}) {
  const tag = `<script>${KEEPER}</script>`
  if (note && !hasOwnNote(html)) {
    const end = html.search(/<\/body>/i)
    html = end >= 0 ? html.slice(0, end) + ANYTHING_ELSE + html.slice(end) : html + ANYTHING_ELSE
  }
  const head = /<head[^>]*>/i.exec(html)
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
  // a bare fragment gets a page round it, with the title
  const page = /<html[\s>]/i.test(body) ? body : `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${t.replace(/[<&>]/g, c => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;' })[c])}</title>\n</head>\n<body>\n${body}\n</body>\n</html>\n`
  writeFileAtomic(file, page)
  return file
}
