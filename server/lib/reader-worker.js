// Makes an article out of a page's HTML away from the server's own thread (reader.js sends it the page, this answers
// with the article or why there isn't one).
import { parentPort } from 'node:worker_threads'
import { parseArticle } from './reader.js'

parentPort.on('message', async ({ id, html, url, host }) => {
  try {
    parentPort.postMessage({ id, ok: true, out: await parseArticle(html, url, host) })
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: e?.message || String(e), status: e?.status })
  }
})
