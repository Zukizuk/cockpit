// A server that stops answering says so in its log while it is still stuck (server/lib/stall.js).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'

test('a thread that never gets another turn is said in the log, with what it was last asked', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-stall-'))
  const log = path.join(dir, 'server.log')
  const mod = pathToFileURL(path.resolve('server/lib/stall.js')).href
  const stuck = `const { watchStalls } = await import(${JSON.stringify(mod)})
    const w = watchStalls(${JSON.stringify(log)}, { after: 600, every: 100 })
    w.request('GET /api/board')
    setTimeout(() => { for (;;) {} }, 500)`
  const child = spawn(process.execPath, ['--input-type=module', '-e', stuck], { stdio: 'ignore', windowsHide: true })
  try {
    let text = ''
    for (let i = 0; i < 100 && !text.includes('stuck'); i++) {
      await new Promise(r => setTimeout(r, 100))
      text = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : ''
    }
    assert.match(text, /The server is stuck: nothing for [\d.]+ s \(last request: GET \/api\/board\)/)
    await new Promise(r => setTimeout(r, 500))
    assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, 1, 'said once, not at every look')
  } finally {
    child.kill()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
