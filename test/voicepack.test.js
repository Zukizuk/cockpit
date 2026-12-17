// The voice pack's download: resumes after a drop, checks every file, stops on Cancel, comes off with Remove.
// And the tour audio cache: only WAVs, never past its cap.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'

const vp = await import('../server/lib/voicepack.js')
const ta = await import('../server/lib/tour-audio.js')

const sha = b => crypto.createHash('sha256').update(b).digest('hex')
const bytes = (n, seed) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 31 + seed) % 251))
const A = bytes(5000, 1)
const B = bytes(3000, 7)
const smallPack = () => ({
  id: 'test-pack-1',
  files: [
    { path: 'a/one.bin', url: 'https://x.test/one.bin', size: A.length, sha256: sha(A) },
    { path: 'two.bin', url: 'https://x.test/two.bin', size: B.length, sha256: sha(B) },
  ],
})
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-vp-'))

// a fake download site: serves the files with Range, and can drop a connection, send wrong bytes, or refuse
function site(files, { dropOnce = new Set(), corruptOnce = new Set(), refuse = new Set(), hang = new Set() } = {}) {
  const calls = []
  const get = async (url, { headers = {}, signal } = {}) => {
    const name = url.split('/').pop()
    const range = headers.Range ? Number(/bytes=(\d+)-/.exec(headers.Range)[1]) : 0
    calls.push({ name, range })
    if (refuse.has(name)) return new Response('no', { status: 404 })
    let body = files[name].subarray(range)
    if (corruptOnce.has(name)) {
      corruptOnce.delete(name)
      body = Buffer.from(body)
      body[0] ^= 0xff
    }
    const drop = dropOnce.has(name)
    if (drop) dropOnce.delete(name)
    const hangs = hang.has(name)
    let pulls = 0
    const stream = new ReadableStream({
      start(c) {
        if (hangs) signal?.addEventListener('abort', () => c.error(signal.reason))
      },
      pull(c) {
        if (hangs) return new Promise(() => {})
        pulls++
        if (drop) {
          // half comes, then the connection drops
          if (pulls === 1) c.enqueue(new Uint8Array(body.subarray(0, Math.floor(body.length / 2))))
          else c.error(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }))
          return
        }
        c.enqueue(new Uint8Array(body))
        c.close()
      },
    })
    return new Response(stream, { status: range ? 206 : 200 })
  }
  return { get, calls }
}

async function settled() {
  for (let i = 0; i < 200; i++) {
    const s = vp.status()
    if (s.state !== 'downloading') return s
    await new Promise(r => setTimeout(r, 10))
  }
  throw new Error('still downloading')
}

test('voice pack: downloads every file, checks it, then says ready and serves only its own files', async () => {
  const dir = tmp()
  vp._test.use(smallPack(), dir)
  assert.equal(vp.status().state, 'none')
  assert.equal(vp.fileOf('two.bin'), null, 'nothing served before it is ready')
  const { get } = site({ 'one.bin': A, 'two.bin': B })
  const first = vp.download({ get, wait: 1 })
  assert.equal(first.state, 'downloading', 'answers at once, with progress')
  const s = await settled()
  assert.equal(s.state, 'ready')
  assert.equal(s.onDisk >= A.length + B.length, true)
  assert.deepEqual(fs.readFileSync(path.join(dir, 'a/one.bin')), A)
  assert.equal(vp.fileOf('two.bin'), path.join(dir, 'two.bin'))
  assert.equal(vp.fileOf('../secret'), null)
  assert.equal(vp.fileOf('ready.json'), null)
})

test('voice pack: a dropped connection is tried again and carries on where it stopped (Range)', async () => {
  vp._test.use(smallPack(), tmp())
  const { get, calls } = site({ 'one.bin': A, 'two.bin': B }, { dropOnce: new Set(['one.bin']) })
  vp.download({ get, wait: 1 })
  const s = await settled()
  assert.equal(s.state, 'ready')
  const ones = calls.filter(c => c.name === 'one.bin')
  assert.equal(ones.length, 2)
  assert.equal(ones[1].range, Math.floor(A.length / 2), 'the second try asks only for the rest')
})

test('voice pack: a file that does not match its checksum is fetched again from the start', async () => {
  vp._test.use(smallPack(), tmp())
  const { get, calls } = site({ 'one.bin': A, 'two.bin': B }, { corruptOnce: new Set(['two.bin']) })
  vp.download({ get, wait: 1 })
  assert.equal((await settled()).state, 'ready')
  const twos = calls.filter(c => c.name === 'two.bin')
  assert.deepEqual(twos.map(c => c.range), [0, 0])
})

test('voice pack: a refusal (404) is not tried again and says why; a wrong file everywhere fails after the tries', async () => {
  vp._test.use(smallPack(), tmp())
  const { get, calls } = site({ 'one.bin': A, 'two.bin': B }, { refuse: new Set(['one.bin']) })
  vp.download({ get, wait: 1 })
  const s = await settled()
  assert.equal(s.state, 'failed')
  assert.match(s.error, /download failed \(404\)/)
  assert.equal(calls.length, 1)

  const p = smallPack()
  p.files[1].sha256 = 'f'.repeat(64)
  vp._test.use(p, tmp())
  vp.download({ get: site({ 'one.bin': A, 'two.bin': B }).get, wait: 1, tries: 3 })
  const s2 = await settled()
  assert.equal(s2.state, 'failed')
  assert.match(s2.error, /checksum.*after 3 tries/)
})

test('voice pack: Cancel stops at once and keeps what came; Download again resumes; Remove takes the folder off', async () => {
  const dir = tmp()
  vp._test.use(smallPack(), dir)
  // the first file comes, the second hangs
  vp.download({ get: site({ 'one.bin': A, 'two.bin': B }, { hang: new Set(['two.bin']) }).get, wait: 1 })
  for (let i = 0; i < 100 && vp.status().progress?.file !== 'two.bin'; i++) await new Promise(r => setTimeout(r, 10))
  assert.equal(vp.status().progress.file, 'two.bin')
  assert.equal(vp.status().progress.received, A.length)
  vp.cancel()
  assert.equal((await settled()).state, 'none')
  assert.ok(fs.existsSync(path.join(dir, 'a/one.bin')), 'what came is kept')

  const { get, calls } = site({ 'one.bin': A, 'two.bin': B })
  vp.download({ get, wait: 1 })
  assert.equal((await settled()).state, 'ready')
  assert.deepEqual(calls.map(c => c.name), ['two.bin'], 'the file already there is not fetched again')

  const after = await vp.remove()
  assert.equal(after.state, 'none')
  assert.equal(after.onDisk, 0)
  assert.equal(fs.existsSync(dir), false)
})

test('voice pack: a stalled download is given up on and tried again', async () => {
  vp._test.use(smallPack(), tmp())
  const s = site({ 'one.bin': A, 'two.bin': B }, { hang: new Set(['one.bin']) })
  vp.download({ get: s.get, wait: 1, stall: 30, tries: 2 })
  const r = await settled()
  assert.equal(r.state, 'failed')
  assert.match(r.error, /stalled.*after 2 tries/)
})

const wav = n => {
  const b = Buffer.alloc(44 + n)
  b.write('RIFF', 0, 'ascii')
  b.write('WAVE', 8, 'ascii')
  return b
}

test('tour audio: keeps only WAV clips under good names, and says which it has', () => {
  ta._test.use(tmp())
  const k = 'ab'.repeat(8)
  assert.throws(() => ta.put('../x', wav(10)), /Not a clip name/)
  assert.throws(() => ta.put(k, Buffer.from('not a wav at all, nope, not even close to one....')), /Not a WAV/)
  ta.put(k, wav(10))
  assert.deepEqual(ta.have([k, 'cd'.repeat(8), '../etc']), [k])
  assert.ok(ta.get(k))
  assert.equal(ta.get('cd'.repeat(8)), null)
  assert.equal(ta.usage().clips, 1)
  assert.equal(ta.clear().clips, 0)
})

test('tour audio: past its cap the clips used longest ago go first; long-unused clips go', () => {
  const dir = tmp()
  ta._test.use(dir)
  const keys = ['1', '2', '3'].map(c => c.repeat(16))
  const t = Date.now()
  for (const [i, k] of keys.entries()) {
    ta.put(k, wav(1000))
    const at = new Date(t - (3 - i) * 60_000)
    fs.utimesSync(path.join(dir, `${k}.wav`), at, at)
  }
  // the oldest is played again: now the middle one is the one used longest ago
  ta.get(keys[0])
  assert.equal(ta.prune({ cap: 2 * 1044 }), 1)
  assert.deepEqual(ta.have(keys), [keys[0], keys[2]])
  assert.equal(ta.prune({ now: t + 61 * 86_400_000 }), 2)
  assert.equal(ta.usage().clips, 0)
})
