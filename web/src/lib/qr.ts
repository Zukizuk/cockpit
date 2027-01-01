// A link as a QR code: the square a phone's camera reads off the screen. Made here, so no website is asked to draw it
// (the phone's link has the code that opens its boards in it). It follows the standard (ISO 18004) for the sizes a link
// needs: 1 to 10, with its middle level of repair (M: read even with about 15% of it hidden), up to 213 bytes.

/** By size: how many bytes of repair each block has, and how many blocks the bytes are split in. */
const REPAIR = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26]
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5]
const BIGGEST = REPAIR.length - 1

/** Where the small squares that keep a big code straight sit, along either side. */
function alignAt(size: number): number[] {
  if (size === 1) return []
  const many = Math.floor(size / 7) + 2
  const step = Math.ceil((size * 4 + 4) / (many * 2 - 2)) * 2
  const at = [6]
  for (let p = size * 4 + 10; at.length < many; p -= step) at.splice(1, 0, p)
  return at
}

/** How many bytes a code of this size has in all, its repair included. */
function bytesIn(size: number): number {
  let bits = (16 * size + 128) * size + 64
  const many = alignAt(size).length
  if (many) bits -= (25 * many - 10) * many - 55
  if (size >= 7) bits -= 36
  return bits >> 3
}
const roomIn = (size: number) => bytesIn(size) - REPAIR[size] * BLOCKS[size]

// ---- the repair: what's left over when the bytes are divided by a fixed polynomial (Reed-Solomon, in GF(256)) ----------

function times(a: number, b: number): number {
  let out = 0
  for (let i = 7; i >= 0; i--) out = (out << 1) ^ ((out >> 7) * 0x11d) ^ (((b >> i) & 1) * a)
  return out
}
function divisorOf(many: number): number[] {
  const out = [...Array(many - 1).fill(0), 1]
  let root = 1
  for (let i = 0; i < many; i++) {
    for (let j = 0; j < many; j++) out[j] = times(out[j], root) ^ (out[j + 1] ?? 0)
    root = times(root, 2)
  }
  return out
}
function repairOf(data: number[], divisor: number[]): number[] {
  const out = divisor.map(() => 0)
  for (const b of data) {
    const by = b ^ out.shift()!
    out.push(0)
    divisor.forEach((d, i) => (out[i] ^= times(d, by)))
  }
  return out
}

/** The text as the code's bytes: what kind it is, how long, the text, filled up; then in blocks, each with its repair,
 *  laid one byte from each block in turn (so a smudge takes a little of each, not all of one). */
function wordsOf(text: string, size: number): number[] {
  const said = [...new TextEncoder().encode(text)]
  const bits: number[] = []
  const add = (v: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1)
  }
  add(4, 4) // (bytes, rather than only digits or capitals)
  add(said.length, size < 10 ? 8 : 16)
  for (const b of said) add(b, 8)
  const room = roomIn(size)
  add(0, Math.min(4, room * 8 - bits.length))
  add(0, (8 - (bits.length % 8)) % 8)
  const data: number[] = []
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((v, b) => (v << 1) | b, 0))
  for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad)

  const all = bytesIn(size)
  const many = BLOCKS[size]
  const short = many - (all % many) // (the blocks that are one byte shorter come first)
  const divisor = divisorOf(REPAIR[size])
  const blocks: { data: number[]; repair: number[] }[] = []
  for (let i = 0, at = 0; i < many; i++) {
    const n = Math.floor(all / many) - REPAIR[size] + (i < short ? 0 : 1)
    const part = data.slice(at, at + n)
    at += n
    blocks.push({ data: part, repair: repairOf(part, divisor) })
  }
  const out: number[] = []
  for (let i = 0; i < blocks[many - 1].data.length; i++) for (const b of blocks) if (i < b.data.length) out.push(b.data[i])
  for (let i = 0; i < REPAIR[size]; i++) for (const b of blocks) out.push(b.repair[i])
  return out
}

// ---- the square --------------------------------------------------------------------------------------------------------

/** The eight patterns one of which is laid over the code, so it has no big blots and nothing that looks like a corner. */
const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  x => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

/** How hard a code is to read, as the standard counts it: long runs, blots, lookalike corners, more dark than light. */
function hardness(dark: boolean[][]): number {
  const n = dark.length
  let out = 0
  for (const at of [(i: number, j: number) => dark[i][j], (i: number, j: number) => dark[j][i]]) {
    for (let i = 0; i < n; i++) {
      let line = ''
      for (let j = 0; j < n; j++) line += at(i, j) ? '1' : '0'
      for (const [run] of line.matchAll(/0{5,}|1{5,}/g)) out += run.length - 2
      for (const corner of ['10111010000', '00001011101']) for (let j = line.indexOf(corner); j >= 0; j = line.indexOf(corner, j + 1)) out += 40
    }
  }
  let many = 0
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      if (dark[y][x]) many++
      if (x && y && dark[y][x] === dark[y - 1][x] && dark[y][x] === dark[y][x - 1] && dark[y][x] === dark[y - 1][x - 1]) out += 3
    }
  return out + Math.floor(Math.abs((many * 100) / (n * n) - 50) / 5) * 10
}

/** The code for a text: its rows, each little square dark or not. `mask` picks the pattern laid over it (the easiest to read). */
export function qrOf(text: string, mask?: number): boolean[][] {
  const long = new TextEncoder().encode(text).length
  let size = 1
  while (size <= BIGGEST && long > Math.floor((roomIn(size) * 8 - 4 - (size < 10 ? 8 : 16)) / 8)) size++
  if (size > BIGGEST) throw new Error('Too long for a QR code')

  const n = size * 4 + 17
  const dark = Array.from({ length: n }, () => Array<boolean>(n).fill(false))
  const fixed = Array.from({ length: n }, () => Array<boolean>(n).fill(false)) // (what isn't the text's: never masked)
  const set = (x: number, y: number, on: boolean) => {
    dark[y][x] = on
    fixed[y][x] = true
  }
  // the dotted lines, the three corners with the light around them, and the small squares between
  for (let i = 0; i < n; i++) {
    set(6, i, i % 2 === 0)
    set(i, 6, i % 2 === 0)
  }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]])
    for (let y = cy - 4; y <= cy + 4; y++)
      for (let x = cx - 4; x <= cx + 4; x++) {
        const ring = Math.max(Math.abs(x - cx), Math.abs(y - cy))
        if (x >= 0 && y >= 0 && x < n && y < n) set(x, y, ring !== 2 && ring !== 4)
      }
  const at = alignAt(size)
  for (const cx of at)
    for (const cy of at) {
      if ((cx === 6 && (cy === 6 || cy === n - 7)) || (cx === n - 7 && cy === 6)) continue
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1)
    }
  // which mask it has and how much repair (M: 0), twice; a big one says its size too
  const sayMask = (m: number) => {
    let rest = m
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >> 9) * 0x537)
    const bits = ((m << 10) | rest) ^ 0x5412
    const on = (i: number) => ((bits >> i) & 1) === 1
    for (let i = 0; i < 6; i++) set(8, i, on(i))
    set(8, 7, on(6))
    set(8, 8, on(7))
    set(7, 8, on(8))
    for (let i = 9; i < 15; i++) set(14 - i, 8, on(i))
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, on(i))
    for (let i = 8; i < 15; i++) set(8, n - 15 + i, on(i))
    set(8, n - 8, true)
  }
  sayMask(0)
  if (size >= 7) {
    let rest = size
    for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >> 11) * 0x1f25)
    const bits = (size << 12) | rest
    for (let i = 0; i < 18; i++) {
      const on = ((bits >> i) & 1) === 1
      const a = n - 11 + (i % 3)
      const b = Math.floor(i / 3)
      set(a, b, on)
      set(b, a, on)
    }
  }
  // the text's own squares: two columns at a time from the right, up and down in turn
  const words = wordsOf(text, size)
  let i = 0
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let k = 0; k < n; k++)
      for (const x of [right, right - 1]) {
        const y = ((right + 1) & 2) === 0 ? n - 1 - k : k
        if (fixed[y][x] || i >= words.length * 8) continue
        dark[y][x] = ((words[i >> 3] >> (7 - (i & 7))) & 1) === 1
        i++
      }
  }
  const masked = (m: number) => {
    sayMask(m)
    return dark.map((row, y) => row.map((d, x) => (fixed[y][x] ? d : d !== MASKS[m](x, y))))
  }
  if (mask !== undefined) return masked(mask)
  return MASKS.map((_, m) => masked(m)).reduce((best, q) => (hardness(q) < hardness(best) ? q : best))
}

/** The same as one SVG path, a unit to each little square (drawn inside a light edge of four, which a camera needs). */
export function qrPath(text: string): { path: string; side: number } {
  const rows = qrOf(text)
  let path = ''
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue
      let w = 1
      while (row[x + w]) w++
      path += `M${x + 4} ${y + 4}h${w}v1h-${w}z`
      x += w
    }
  })
  return { path, side: rows.length + 8 }
}
