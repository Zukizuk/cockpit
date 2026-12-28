// The voice pack's download: resumes after a drop, checks every file, stops on Cancel, comes off with Remove.
// And the tour audio cache: only WAVs, never past its cap.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'

// (its own Cockpit folder: the tours on every board and the voice setting are read from there)
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-vpt-'))
process.env.COCKPIT_HOME = HOME
process.env.COCKPIT_DATA = path.join(HOME, 'data')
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

test('voice pack: says an earlier pack is here (to update), and takes off what the earlier pack left once this one is ready', async () => {
  const dir = tmp()
  vp._test.use(smallPack(), dir)
  fs.mkdirSync(path.join(dir, 'engine'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'engine', 'kokoro.web.js'), 'old')
  fs.writeFileSync(path.join(dir, 'model_quantized.onnx'), 'old model')
  fs.writeFileSync(path.join(dir, 'ready.json'), JSON.stringify({ id: 'an-older-pack' }))
  assert.equal(vp.status().older, true)
  vp.download({ get: site({ 'one.bin': A, 'two.bin': B }).get, wait: 1 })
  const s = await settled()
  assert.equal(s.state, 'ready')
  assert.equal(s.older, undefined)
  assert.equal(fs.existsSync(path.join(dir, 'engine')), false, 'the old engine is gone')
  assert.equal(fs.existsSync(path.join(dir, 'model_quantized.onnx')), false, 'the old model is gone')
  assert.ok(fs.existsSync(path.join(dir, 'a/one.bin')))
  // a computer the pack has no engine for: nothing comes down
  vp._test.use({ ...smallPack(), supported: false }, tmp())
  assert.equal(vp.status().supported, false)
  assert.equal(vp.download({ get: () => assert.fail('nothing is fetched') }).state, 'none')
})

test('tour voice: Cockpit makes the sentences asked for, one sentence needed now first, then a tour asked for first, then the rest; says how far they are', async () => {
  const tv = await import('../server/lib/tour-voice.js')
  const dir = tmp()
  vp._test.use(smallPack(), path.join(dir, 'pack'))
  vp.download({ get: site({ 'one.bin': A, 'two.bin': B }).get, wait: 1 })
  assert.equal((await settled()).state, 'ready')
  ta._test.use(path.join(dir, 'clips'))
  tv._test.maker(path.resolve('test/fixtures/fake-kokoro-maker.js'))
  tv._test.idle(200)
  const order = path.join(dir, 'order.log')
  process.env.FAKE_MAKER_LOG = order
  try {
    const tourA = ['A one.', 'A two.', 'A three.', 'A four.']
    const p0 = tv.want('af_heart', tourA)
    assert.deepEqual([p0.ready, p0.total], [0, 4])
    assert.ok(p0.left > 0, 'about how long')
    tv.want('af_heart', ['B one.', 'B two.'], { first: true })
    const key = await tv.say('af_heart', 'Needed now.')
    assert.equal(key, tv.keyOf('af_heart', 'Needed now.'))
    assert.ok(ta.get(key), 'its clip is kept')
    for (let i = 0; i < 100 && tv.progress('af_heart', tourA).ready < 4; i++) await new Promise(r => setTimeout(r, 30))
    const p = tv.progress('af_heart', tourA)
    assert.deepEqual([p.ready, p.total, p.left], [4, 4, 0])
    // (the first sentence of A was being made already when the others were asked for)
    assert.deepEqual(fs.readFileSync(order, 'utf8').trim().split('\n'), ['A one.', 'Needed now.', 'B one.', 'B two.', 'A two.', 'A three.', 'A four.'])
    // made once: asking again makes nothing
    tv.want('af_heart', tourA)
    assert.equal(tv.status().queued, 0)
    assert.ok(tv.status().measured, 'how fast it makes speech is known')
    // nothing to make: the maker stops
    for (let i = 0; i < 50 && tv.status().state !== 'off'; i++) await new Promise(r => setTimeout(r, 30))
    assert.equal(tv.status().state, 'off')
    await assert.rejects(tv.say('nobody', 'Hi.'), /Not a voice/)
  } finally {
    delete process.env.FAKE_MAKER_LOG
    tv.reset()
  }
})

test("tour voice: a maker that won't start (twice) says why, and nothing more is tried until the pack changes", async () => {
  const tv = await import('../server/lib/tour-voice.js')
  const dir = tmp()
  vp._test.use(smallPack(), path.join(dir, 'pack'))
  vp.download({ get: site({ 'one.bin': A, 'two.bin': B }).get, wait: 1 })
  assert.equal((await settled()).state, 'ready')
  ta._test.use(path.join(dir, 'clips'))
  tv._test.maker(path.resolve('test/fixtures/fake-kokoro-maker.js'))
  process.env.FAKE_MAKER_FAIL = '1'
  try {
    await assert.rejects(tv.say('af_heart', 'One.'), /no engine/)
    await assert.rejects(tv.say('af_heart', 'Two.'), /no engine/)
    for (let i = 0; i < 50 && tv.status().state !== 'failed'; i++) await new Promise(r => setTimeout(r, 20))
    assert.equal(tv.status().state, 'failed')
    assert.match(tv.status().error, /won't start on this computer: no engine/)
    await assert.rejects(tv.say('af_heart', 'Three.'), /won't start/)
    assert.equal(tv.want('af_heart', ['Four.']).maker.state, 'failed')
  } finally {
    delete process.env.FAKE_MAKER_FAIL
    tv.reset()
  }
  assert.equal(tv.status().state, 'off', 'the pack changed: it may try again')
})

test('tour voice: Stop drops what waits and stops the maker (what was made stays); nothing is made by itself until asked again; Try again and a few minutes forget a failure', async () => {
  const tv = await import('../server/lib/tour-voice.js')
  const dir = tmp()
  vp._test.use(smallPack(), path.join(dir, 'pack'))
  vp.download({ get: site({ 'one.bin': A, 'two.bin': B }).get, wait: 1 })
  assert.equal((await settled()).state, 'ready')
  ta._test.use(path.join(dir, 'clips'))
  tv._test.maker(path.resolve('test/fixtures/fake-kokoro-maker.js'))
  try {
    const texts = Array.from({ length: 12 }, (_, i) => `Sentence ${i + 1}.`)
    tv.want('af_heart', texts, { first: true })
    for (let i = 0; i < 100 && tv.progress('af_heart', texts).ready < 2; i++) await new Promise(r => setTimeout(r, 20))
    const st = tv.stop()
    assert.equal(st.queued, 0, 'nothing waits')
    assert.equal(st.paused, true)
    const made = tv.progress('af_heart', texts).ready
    assert.ok(made >= 2 && made < 12, `what was made stays (${made})`)
    await new Promise(r => setTimeout(r, 300))
    assert.equal(tv.progress('af_heart', texts).ready, made, 'and nothing more is made')
    assert.equal(tv.status().state, 'off', 'the maker stopped, not failed')
    // asked again (Listen, Make its audio): it goes on
    tv.want('af_heart', texts, { first: true })
    assert.ok(!tv.status().paused)
    for (let i = 0; i < 200 && tv.progress('af_heart', texts).ready < 12; i++) await new Promise(r => setTimeout(r, 20))
    assert.equal(tv.progress('af_heart', texts).ready, 12)

    // failing twice: failed; Try again forgets it (the maker that was running stopped first)
    tv.stop()
    process.env.FAKE_MAKER_FAIL = '1'
    await assert.rejects(tv.say('af_heart', 'One more.'), /no engine/)
    await assert.rejects(tv.say('af_heart', 'And another.'), /no engine/)
    for (let i = 0; i < 50 && tv.status().state !== 'failed'; i++) await new Promise(r => setTimeout(r, 20))
    assert.equal(tv.status().state, 'failed')
    assert.notEqual(tv.retry().state, 'failed', 'Try again')
    await assert.rejects(tv.say('af_heart', 'Third.'), /no engine/)
    await assert.rejects(tv.say('af_heart', 'Fourth.'), /no engine/)
    for (let i = 0; i < 50 && tv.status().state !== 'failed'; i++) await new Promise(r => setTimeout(r, 20))
    assert.equal(tv.status().state, 'failed')
    // a few minutes later it is tried again by itself (a busy computer may have been why)
    tv._test.failedAgo(4 * 60_000)
    assert.notEqual(tv.status().state, 'failed')
  } finally {
    delete process.env.FAKE_MAKER_FAIL
    tv.reset()
  }
})

test('tour voice: every tour on every board made at once when asked, and by itself only with "Make tour audio ahead" on, in the voice the window chose', async () => {
  const tv = await import('../server/lib/tour-voice.js')
  const { saveConfig } = await import('../server/lib/config.js')
  const { saveBoard } = await import('../server/lib/board.js')
  const dir = tmp()
  vp._test.use(smallPack(), path.join(dir, 'pack'))
  vp.download({ get: site({ 'one.bin': A, 'two.bin': B }).get, wait: 1 })
  assert.equal((await settled()).state, 'ready')
  ta._test.use(path.join(dir, 'clips'))
  tv._test.maker(path.resolve('test/fixtures/fake-kokoro-maker.js'))
  tv._test.idle(200)
  const tour = (id, space, by, ...says) => ({ id, type: 'tour', ref: '', space, tour: { by, stops: says.map((say, i) => ({ cards: [`c${i}`], say })) } })
  saveBoard({
    cards: [
      tour('t1', 'one', 'Claude', 'First tour, stop one.', 'Stop two.'),
      tour('t2', 'two', 'Claude', 'Second tour here.'),
      // (a tour you made to present isn't spoken)
      tour('t3', 'two', 'you', 'Mine.'),
    ],
  })
  const ready = async n => {
    for (let i = 0; i < 100 && tv.allProgress().ready < n; i++) await new Promise(r => setTimeout(r, 30))
    return tv.allProgress()
  }
  try {
    // no voice chosen from the pack: nothing to make in
    assert.deepEqual([tv.allProgress().voice, tv.allProgress().tours], ['', 2])
    saveConfig({ tourVoice: { voice: 'af_heart' } })
    let p = tv.allProgress()
    assert.deepEqual([p.voice, p.tours, p.ready, p.sentences], ['af_heart', 2, 0, 3])
    assert.ok(p.left > 0, 'about how long')
    // off (the default): nothing is made by itself
    tv.autoMake()
    assert.equal(tv.status().queued, 0)
    tv.wantAll()
    p = await ready(2)
    assert.deepEqual([p.ready, p.sentences, p.left], [2, 0, 0])
    // a new tour, with "ahead" on: made by itself
    saveConfig({ tourVoice: { ahead: true } })
    saveBoard({ cards: [tour('t1', 'one', 'Claude', 'First tour, stop one.', 'Stop two.'), tour('t4', 'one', 'Claude', 'A new one.')] })
    assert.equal(tv.allProgress().ready, 1)
    tv.autoMake()
    p = await ready(2)
    assert.deepEqual([p.tours, p.ready], [2, 2])
    assert.throws(() => saveConfig({ tourVoice: { voice: 'Not a voice!' } }), /voice/)
  } finally {
    tv.reset()
  }
})

test('tour voice: an explanation\'s made sentences join into one WAV, pauses between sentences and longer ones between parts; not until all are made', async () => {
  const tv = await import('../server/lib/tour-voice.js')
  ta._test.use(tmp())
  const pcm = (samples, value) => {
    const data = Buffer.alloc(samples * 2)
    for (let i = 0; i < samples; i++) data.writeInt16LE(value, i * 2)
    const h = Buffer.alloc(44)
    h.write('RIFF', 0, 'ascii')
    h.writeUInt32LE(36 + data.length, 4)
    h.write('WAVE', 8, 'ascii')
    h.write('fmt ', 12, 'ascii')
    h.writeUInt32LE(16, 16)
    h.writeUInt16LE(1, 20)
    h.writeUInt16LE(1, 22)
    h.writeUInt32LE(24000, 24)
    h.writeUInt32LE(48000, 28)
    h.writeUInt16LE(2, 32)
    h.writeUInt16LE(16, 34)
    h.write('data', 36, 'ascii')
    h.writeUInt32LE(data.length, 40)
    return Buffer.concat([h, data])
  }
  const v = 'af_heart'
  ta.put(tv.keyOf(v, 'One.'), pcm(100, 1))
  ta.put(tv.keyOf(v, 'Two.'), pcm(200, 2))
  assert.throws(() => tv.joined(v, [['One.', 'Two.'], ['Three.']]), /1 of its sentences aren't made yet/)
  assert.throws(() => tv.joined('nobody', [['One.']]), /Not a voice/)
  assert.throws(() => tv.joined(v, []), /Nothing to join/)
  ta.put(tv.keyOf(v, 'Three.'), pcm(50, 3))
  const out = tv.joined(v, [['One.', 'Two.'], ['Three.']])
  assert.equal(out.toString('ascii', 0, 4), 'RIFF')
  assert.equal(out.readUInt32LE(24), 24000)
  const samples = out.readUInt32LE(40) / 2
  // 100 + 0.35 s + 200, then 0.9 s, then 50
  assert.equal(samples, 100 + 8400 + 200 + 21600 + 50)
  assert.equal(out.length, 44 + samples * 2)
  assert.equal(out.readInt16LE(44), 1)
  assert.equal(out.readInt16LE(44 + (100 + 8400) * 2), 2)
  assert.equal(out.readInt16LE(44 + (100 + 8400 + 200 + 21600) * 2), 3)
})

test('tour voice: audio made ahead stops at the tours there is room to keep, the same ones each time', async () => {
  const { fitting } = await import('../server/lib/tour-voice.js')
  const words = n => Array(n).fill('word').join(' ')
  // 26 words are about 10 seconds, 480 KB
  const tours = [[words(26)], [words(260)], [`${words(25)} end`]]
  assert.deepEqual(fitting(tours, 1_000_000), [...tours[0], ...tours[2]], 'one too long for what is left is passed over')
  assert.deepEqual(fitting(tours, 100_000_000).length, 3)
  assert.deepEqual(fitting([tours[0], tours[0]], 500_000).length, 2, 'a sentence said twice is one clip')
})
