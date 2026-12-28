// Turns a web link into a clean, readable article (Mozilla's Readability, the engine behind Firefox's Reader
// View) and keeps a copy, so a saved link stays readable if the page changes or disappears.
import { Worker } from 'node:worker_threads'
import { appPath } from './app-root.js'
import { UserError } from './config.js'

const MAX_BYTES = 6 * 1024 * 1024

export function checkUrl(raw) {
  let url
  try {
    url = new URL(String(raw).trim())
  } catch {
    throw new UserError('Not a link')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UserError('Only http and https links can be read')
  return url
}

/** Makes relative links and images absolute, against the page's address. */
function absolutize(doc, base) {
  for (const [sel, attr] of [['a[href]', 'href'], ['img[src]', 'src'], ['source[src]', 'src'], ['video[src]', 'src']]) {
    for (const el of doc.querySelectorAll(sel)) {
      try {
        el.setAttribute(attr, new URL(el.getAttribute(attr), base).href)
      } catch {
        // leave it as it was
      }
    }
  }
  for (const el of doc.querySelectorAll('img[srcset], source[srcset]')) {
    const fixed = el
      .getAttribute('srcset')
      .split(',')
      .map(part => {
        const [u, ...rest] = part.trim().split(/\s+/)
        try {
          return [new URL(u, base).href, ...rest].join(' ')
        } catch {
          return ''
        }
      })
      .filter(Boolean)
      .join(', ')
    el.setAttribute('srcset', fixed)
  }
  for (const img of doc.querySelectorAll('img[data-src]')) {
    if (!img.getAttribute('src')) {
      try {
        img.setAttribute('src', new URL(img.getAttribute('data-src'), base).href)
      } catch {
        // ignore
      }
    }
  }
}

/** Fetches a page and returns { title, byline, siteName, excerpt, html, words } or throws a readable error. */
export async function readArticle(raw, fetchImpl = fetch) {
  const url = checkUrl(raw)
  let res
  try {
    res = await fetchImpl(url.href, {
      redirect: 'follow',
      signal: AbortSignal.timeout(20_000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
    })
  } catch (e) {
    throw new UserError(`Could not reach ${url.host}${e?.name === 'TimeoutError' ? ' (took too long)' : ''}`, 502)
  }
  if (!res.ok) throw new UserError(`${url.host} answered ${res.status}`, 502)
  const type = res.headers.get('content-type') || ''
  if (!/html|xml/i.test(type)) throw new UserError(`That link is a ${type.split(';')[0] || 'file'}, not a web page`, 415)
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length > MAX_BYTES) throw new UserError('That page is too large to read here', 413)
  const finalUrl = res.url || url.href
  return inWorker(pageText(buf, type), finalUrl, url.host)
}

/** A page's bytes as text, in the charset it says it is in (its header, a byte-order mark, its <meta>); UTF-8 if none. */
export function pageText(buf, type = '') {
  const said =
    (buf[0] === 0xfe && buf[1] === 0xff ? 'utf-16be' : buf[0] === 0xff && buf[1] === 0xfe ? 'utf-16le' : '') ||
    /charset\s*=\s*["']?([\w:-]+)/i.exec(type)?.[1] ||
    /<(?:meta|\?xml)[^>]*?(?:charset|encoding)\s*=\s*["']?([\w:-]+)/i.exec(buf.subarray(0, 4096).toString('latin1'))?.[1]
  try {
    return new TextDecoder(said || 'utf-8').decode(buf)
  } catch {
    return buf.toString('utf8') // a charset nobody knows
  }
}

// Making the article out of the page takes from a tenth of a second to over a second for a big one, and nothing else
// runs meanwhile: it's done in a worker, kept for a couple of minutes for the next link. Where a worker can't start, it's
// done here as before.
let worker = null
let idle = null
let seq = 0
const pending = new Map()
function inWorker(html, url, host) {
  return new Promise((resolve, reject) => {
    try {
      if (!worker) {
        worker = new Worker(appPath('server', 'lib', 'reader-worker.js'))
        worker.on('message', ({ id, ok, out, error, status }) => {
          const p = pending.get(id)
          pending.delete(id)
          if (!pending.size) worker?.unref()
          if (!p) return
          if (ok) p.resolve(out)
          else p.reject(new UserError(error, status || 422))
        })
        const fail = e => {
          for (const p of pending.values()) p.fallback()
          pending.clear()
          worker = null
          void e
        }
        worker.on('error', fail)
        worker.on('exit', () => fail())
        // (it holds the process only while a page is being read: after its listeners, which would hold it again)
        worker.unref()
      }
      clearTimeout(idle)
      idle = setTimeout(() => (worker?.terminate(), (worker = null)), 120_000)
      idle.unref?.()
      const id = ++seq
      pending.set(id, { resolve, reject, fallback: () => parseArticle(html, url, host).then(resolve, reject) })
      worker.ref()
      worker.postMessage({ id, html, url, host })
    } catch {
      parseArticle(html, url, host).then(resolve, reject)
    }
  })
}

/** The article in a page's HTML (in the worker, or here): { url, title, byline, siteName, excerpt, image, html, words }. */
export async function parseArticle(text, finalUrl, host) {
  const [{ parseHTML }, { Readability }] = await Promise.all([import('linkedom'), import('@mozilla/readability')])
  const { document } = parseHTML(text)
  absolutize(document, finalUrl)
  const pageTitle = document.querySelector('title')?.textContent?.trim() || host
  const site = document.querySelector('meta[property="og:site_name"]')?.getAttribute('content') || host.replace(/^www\./, '')
  const image = document.querySelector('meta[property="og:image"]')?.getAttribute('content') || ''
  const article = new Readability(document, { charThreshold: 300 }).parse()
  if (!article || !article.content || (article.textContent || '').trim().length < 200) {
    throw new UserError('This page has no readable article (it may need a login or run on scripts). Open it in the browser instead.', 422)
  }
  const words = (article.textContent || '').trim().split(/\s+/).length
  return {
    url: finalUrl,
    title: (article.title || pageTitle).trim(),
    byline: (article.byline || '').trim(),
    siteName: (article.siteName || site || '').trim(),
    excerpt: (article.excerpt || '').trim().slice(0, 400),
    image,
    html: article.content,
    words,
  }
}
