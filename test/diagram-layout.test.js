// Diagrams Cockpit lays out from their structure (web/src/diagramLayout.ts), tested on their own: Node runs the
// TypeScript file as it is.
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { layoutDiagram } = await import('../web/src/diagramLayout.ts')

const blocks = els => els.filter(e => e.type === 'shape')
const arrows = els => els.filter(e => e.type === 'arrow')
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const noneOverlap = bs => bs.every((a, i) => bs.every((b, j) => i === j || !overlap(a, b)))
const inside = (b, s) => b.x >= s.x && b.y >= s.y && b.x + b.w <= s.x + s.w && b.y + b.h <= s.y + s.h
// as the board judges a shape's words (boardAgent's wordsOverflow): they must not run past its edges
function overflows({ text, w, h, kind }) {
  const inset = kind === 'diamond' ? 0.56 : kind === 'ellipse' || kind === 'cloud' ? 0.7 : kind === 'hexagon' || kind === 'parallelogram' ? 0.64 : 1
  const per = Math.max(4, Math.floor(Math.max(20, w * inset - 28) / 6.8))
  const lines = text.split('\n').reduce((n, l) => {
    const bullet = /^\s*([-*•]|\d+[.)])\s+/.test(l)
    const len = l.replace(/^\s*([-*•]|\d+[.)])\s+/, '').replace(/[*`]/g, '').length
    return n + Math.max(1, Math.ceil(len / (bullet ? per - 2 : per)))
  }, 0)
  const pad = kind === 'diamond' ? h * 0.36 : kind === 'database' ? 40 : kind === 'document' ? h * 0.18 + 10 : 24
  return lines * 17.5 + pad > h + 1
}
const allFit = bs => bs.every(b => !overflows(b))
const span = bs => ({ w: Math.max(...bs.map(b => b.x + b.w)) - Math.min(...bs.map(b => b.x)), h: Math.max(...bs.map(b => b.y + b.h)) - Math.min(...bs.map(b => b.y)) })

test('layout: a flow is a row of same-sized blocks joined in order, words fitting, under its title and takeaway', () => {
  const { kind, elements } = layoutDiagram({
    kind: 'process',
    title: 'What happens when you visit example.com',
    takeaway: 'Four servers, each pointing to the next',
    steps: ['**Your browser**\n- asks the resolver', { id: 'res', text: '**Resolver**\n- checks its cache first\n- then asks around' }, '**Root server**\n- points to .com', { text: '**Authoritative**\n- has the answer', color: 'green' }],
  })
  assert.equal(kind, 'flow')
  const bs = blocks(elements)
  assert.equal(bs.length, 4)
  assert.ok(noneOverlap(bs))
  assert.ok(allFit(bs), 'no words cut off')
  assert.equal(new Set(bs.map(b => `${b.w}x${b.h}`)).size, 1, 'all the same size')
  assert.equal(new Set(bs.map(b => b.y)).size, 1, 'one row')
  assert.deepEqual(arrows(elements).map(a => [a.from, a.to]), [[bs[0].id, 'res'], ['res', bs[2].id], [bs[2].id, bs[3].id]])
  const title = elements.find(e => e.id === 'title')
  const takeaway = elements.find(e => e.id === 'takeaway')
  assert.ok(title && takeaway && takeaway.y > title.y)
  assert.ok(Math.min(...bs.map(b => b.y)) >= takeaway.y + 60, 'the blocks start below the heading')
  assert.equal(bs[3].color, 'green')
})

test('layout: a long flow snakes into rows within the width, and a labelled arrow replaces the plain one', () => {
  const steps = Array.from({ length: 12 }, (_, i) => `Step ${i + 1}: do the thing`)
  const { elements } = layoutDiagram({ kind: 'flow', steps, arrows: [{ from: 'Step 3', to: 'Step 4', label: 'if approved' }] })
  const bs = blocks(elements)
  assert.ok(noneOverlap(bs))
  assert.ok(span(bs).w <= 1500 + 300, `fits across (${span(bs).w})`)
  assert.ok(new Set(bs.map(b => b.y)).size > 1, 'more than one row')
  const as = arrows(elements)
  assert.equal(as.length, 11, 'one arrow between each pair, none doubled')
  assert.equal(as.filter(a => a.label === 'if approved').length, 1)
})

test('layout: a cycle comes back round to its first step', () => {
  const { elements } = layoutDiagram({ kind: 'cycle', steps: ['Plan', 'Do', 'Check', 'Act'] })
  const bs = blocks(elements)
  assert.ok(noneOverlap(bs))
  assert.equal(arrows(elements).length, 4)
  assert.deepEqual(arrows(elements).at(-1), { id: 'a4', type: 'arrow', from: bs[3].id, to: bs[0].id })
  assert.throws(() => layoutDiagram({ kind: 'cycle', steps: ['a', 'b'] }), /3 or more/)
})

test('layout: a tree puts children under their parent, centred; a wide one stacks its leaves to stay narrow', () => {
  const org = { text: '**CEO**', children: [{ text: 'CTO', children: ['Dev', 'Ops'] }, { text: 'CFO', children: ['Accounts'] }, { text: 'COO' }] }
  const { elements } = layoutDiagram({ kind: 'org chart', root: org })
  const bs = blocks(elements)
  assert.equal(bs.length, 7)
  assert.ok(noneOverlap(bs))
  const by = t => bs.find(b => b.text.replace(/\*/g, '') === t)
  for (const [p, c] of [['CEO', 'CTO'], ['CTO', 'Dev'], ['CFO', 'Accounts']]) assert.ok(by(c).y > by(p).y + by(p).h, `${c} under ${p}`)
  const mid = b => b.x + b.w / 2
  assert.ok(Math.abs(mid(by('CEO')) - (mid(by('CTO')) + mid(by('COO'))) / 2) < 2, 'the root centred over its children')
  assert.equal(arrows(elements).length, 6)

  const wide = { text: 'Company', children: Array.from({ length: 6 }, (_, i) => ({ text: `Team ${i + 1}`, children: ['Alice Mensah', 'Kofi Boateng', 'Ama Owusu', 'Yaw Asante'] })) }
  const w = blocks(layoutDiagram({ kind: 'tree', root: wide }).elements)
  assert.equal(w.length, 31)
  assert.ok(noneOverlap(w))
  assert.ok(span(w).w <= 1600, `stacked leaves keep it narrow (${span(w).w})`)
})

test('layout: columns and lanes are sections holding their items, all inside, nothing overlapping', () => {
  const cols = layoutDiagram({ kind: 'roadmap', columns: [{ title: 'Now', items: ['Study card', 'Storage'] }, { title: 'Next', items: ['Recipes'] }, { title: 'Later', items: ['Several people on one board', 'Live page card', 'Cloud comments'] }] }).elements
  const secs = cols.filter(e => e.type === 'container')
  assert.equal(secs.length, 3)
  assert.equal(new Set(secs.map(s => s.h)).size, 1, 'columns equally tall')
  const now = secs.find(s => s.text === 'Now')
  assert.ok(blocks(cols).filter(b => ['Study card', 'Storage'].includes(b.text)).every(b => inside(b, now)))
  assert.ok(noneOverlap(secs) && noneOverlap(blocks(cols)))

  const lanes = layoutDiagram({ kind: 'architecture', lanes: [{ title: 'Browser', items: ['Board (React)'] }, { title: 'Server', items: ['API', 'Office reader', 'MCP'] }, { title: 'Disk', items: [{ text: 'Notes folder', kind: 'database' }] }], arrows: [{ from: 'Board', to: 'API', label: 'fetch' }] }).elements
  const ls = lanes.filter(e => e.type === 'container')
  assert.equal(new Set(ls.map(s => s.w)).size, 1, 'lanes equally wide')
  for (const s of ls) for (const b of blocks(lanes)) if (b.y >= s.y && b.y < s.y + s.h) assert.ok(inside(b, s))
  assert.ok(noneOverlap(ls))
  assert.ok(allFit(blocks(lanes)))
  assert.deepEqual(arrows(lanes).map(a => a.label), ['fetch'])
})

test('layout: lanes are ordered down and back up, so arrows between neighbouring lanes do not cross', () => {
  // (the first lane's order was the list's, whatever it joined below: two arrows crossed)
  const ids = l => [0, 1, 2].map(i => ({ id: `n${l}${i}`, text: `n${l}${i}` }))
  const { elements } = layoutDiagram({ kind: 'lanes', groups: [{ title: 'Top', items: ids(0) }, { title: 'Below', items: ids(1) }], arrows: [['n00', 'n12'], ['n02', 'n12'], ['n01', 'n11']] })
  const at = new Map(blocks(elements).map(b => [b.id, b.x + b.w / 2]))
  const as = arrows(elements).map(a => [at.get(a.from), at.get(a.to)])
  for (const [a, b] of as) for (const [c, d] of as) assert.ok((a - c) * (b - d) >= 0, 'no two arrows cross')
})

test('layout: what it turns back, with how to fix it', () => {
  assert.throws(() => layoutDiagram({ kind: 'venn', steps: ['a'] }), /flow .* cycle .* tree .* columns .* lanes/)
  assert.throws(() => layoutDiagram({ kind: 'flow' }), /steps/)
  assert.throws(() => layoutDiagram({ kind: 'flow', steps: ['a', 'b'], arrows: [{ from: 'a', to: 'zzz' }] }), /No block "zzz"/)
  assert.throws(() => layoutDiagram({ kind: 'flow', steps: [{ id: 'x', text: 'a' }, { id: 'x', text: 'b' }] }), /share the id "x"/)
  assert.throws(() => layoutDiagram({ kind: 'tree' }), /root/)
})

test('layout: the other shapes an agent reaches for are read too (nodes with parents, no kind, edges, columns)', () => {
  const org = layoutDiagram({ kind: 'tree', nodes: [{ id: 'dr', label: 'Doctor' }, { id: 'hn', label: 'Head nurse', parent: 'dr' }, { id: 'e', label: 'Efua', parent: 'hn' }, { id: 'ac', label: 'Accountant', parent: 'dr' }] })
  assert.equal(org.kind, 'tree')
  assert.equal(org.elements.filter(e => e.type === 'shape').length, 4)
  assert.equal(org.elements.filter(e => e.type === 'arrow').length, 3)
  assert.equal(layoutDiagram({ root: { text: 'Top', children: [{ text: 'A' }, { text: 'B' }] } }).kind, 'tree')
  assert.equal(layoutDiagram({ type: 'cycle', steps: ['a', 'b', 'c'] }).kind, 'cycle')
  const steps = layoutDiagram({ kind: 'flow', nodes: [{ id: '1', label: 'One' }, { id: '2', label: 'Two' }, { id: '3', label: 'Three' }], edges: [{ from: '3', to: '1', label: 'again' }] })
  assert.ok(steps.elements.some(e => e.type === 'arrow' && e.label === 'again'))
  assert.equal(layoutDiagram({ columns: [{ title: 'Now', items: ['a'] }, { title: 'Next', items: ['b'] }] }).kind, 'columns')
  assert.equal(layoutDiagram({ lanes: [{ title: 'Desk', items: ['a'] }] }).kind, 'lanes')
  assert.throws(() => layoutDiagram({ nodes: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }, { id: 'c', text: 'C', parent: 'a' }] }), /one block at the top.*A, B/)
})

test('layout: an architecture given as grouped nodes and edges is lanes, each block over what it joins, arrows between lanes', () => {
  const arch = {
    title: 'Food delivery', nodes: [
      { id: 'cust', label: 'Customer app', group: 'Clients' }, { id: 'rider', label: 'Rider app', group: 'Clients' },
      { id: 'gw', label: 'API gateway', group: 'Entry' },
      { id: 'orders', label: 'Orders', group: 'Services' }, { id: 'pay', label: 'Payments', group: 'Services' }, { id: 'riders', label: 'Riders', group: 'Services' },
      { id: 'pg', label: 'Postgres', group: 'Data' }, { id: 'redis', label: 'Redis', group: 'Data' }],
    edges: [{ from: 'cust', to: 'gw' }, { from: 'rider', to: 'gw' }, { from: 'gw', to: 'orders' }, { from: 'gw', to: 'pay' }, { from: 'gw', to: 'riders' },
      { from: 'orders', to: 'pg' }, { from: 'pay', to: 'pg' }, { from: 'riders', to: 'redis' }],
  }
  const { kind, elements } = layoutDiagram(arch)
  assert.equal(kind, 'lanes')
  assert.equal(elements.filter(e => e.type === 'container').length, 4)
  assert.equal(elements.filter(e => e.type === 'arrow').length, 8, 'only the arrows given: no chain of steps')
  const at = id => elements.find(e => e.id === id)
  const mid = e => e.x + e.w / 2
  assert.ok(Math.abs(mid(at('gw')) - (mid(at('cust')) + mid(at('rider'))) / 2) < 2, 'the gateway sits between the two apps')
  assert.ok(Math.abs(mid(at('redis')) - mid(at('riders'))) < 2, 'Redis under Riders')
  assert.ok(mid(at('pg')) < mid(at('redis')), 'Postgres on the Orders and Payments side')
  assert.ok(elements.filter(e => e.type === 'arrow').every(a => a.fromSide === 'bottom' && a.toSide === 'top'), 'arrows go down between lanes')
  assert.ok(noneOverlap(blocks(elements)), "no blocks overlap")
  // across: the same as columns
  assert.equal(layoutDiagram({ ...arch, direction: 'right' }).kind, 'columns')
  // a graph with no groups: rows by the arrows, no sections
  const g = layoutDiagram({ nodes: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }, { id: 'c', text: 'C' }], edges: [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }, { from: 'b', to: 'c' }] })
  assert.equal(g.elements.filter(e => e.type === 'container').length, 0)
  assert.ok(g.elements.find(e => e.id === 'c').y > g.elements.find(e => e.id === 'b').y, 'C below B below A')
})

test('layout: a block without an id never gets one another block was given (28 Dec)', () => {
  const { elements } = layoutDiagram({ kind: 'flow', steps: ['Start', { id: 'n1', text: 'Named' }, 'End'] })
  assert.equal(new Set(elements.map(e => e.id).filter(Boolean)).size, elements.filter(e => e.id).length)
})

test('layout: what Claude sent on 8 Dec now draws: a flow with [from, to] pairs, columns given as nodes', () => {
  // the orb's "how the internet works": edges as pairs failed with 'No block ""'
  const f = layoutDiagram({ type: 'flow', title: 'Open a website', nodes: [{ id: 'you', label: 'You type it', note: 'the address' }, { id: 'dns', label: 'DNS lookup', note: 'name to number' }, { id: 'srv', label: 'The server' }], edges: [['you', 'dns'], ['dns', 'srv', 'asks']] })
  assert.equal(f.kind, 'flow')
  assert.equal(arrows(f.elements).length, 2)
  assert.ok(arrows(f.elements).some(a => a.label === 'asks' || f.elements.some(e => e.type === 'text' && e.text === 'asks')), 'the label of a [from, to, label] arrow is kept')
  // the layers: columns sent as nodes with a note each failed with "Give the columns"
  const c = layoutDiagram({ type: 'columns', title: 'The layers', nodes: [{ id: 'app', label: 'Application', note: 'HTTP for web' }, { id: 'tcp', label: 'Transport', note: 'TCP resends' }, { id: 'ip', label: 'Internet', note: 'IP addresses' }], edges: [] })
  assert.equal(c.kind, 'columns')
  const sections = c.elements.filter(e => e.type === 'container')
  assert.deepEqual(sections.map(s => s.text ?? s.title ?? s.label), ['Application', 'Transport', 'Internet'])
  assert.equal(blocks(c.elements).length, 3, 'each note is a block in its column')
  // an arrow with no end says what's missing, not 'No block ""'
  assert.throws(() => layoutDiagram({ kind: 'flow', steps: ['A', 'B'], arrows: [{ start: 'A' }] }), /An arrow has no to/)
})

test('layout: a block given as { label, note } keeps its note under the bold label', () => {
  const f = layoutDiagram({ kind: 'flow', nodes: [{ id: 'a', label: 'DNS lookup', note: 'Turns a name into an IP' }, { id: 'b', label: 'The server' }] })
  const a = blocks(f.elements).find(b => b.id === 'a')
  assert.equal(a.text, '**DNS lookup**\nTurns a name into an IP')
  assert.ok(allFit(blocks(f.elements)), 'the block grows to hold the note')
  assert.equal(blocks(f.elements).find(b => b.id === 'b').text, 'The server')
})

test('layout: other things an agent gets wrong the first time are read, not refused or dropped', () => {
  const words = d => d.elements.filter(e => e.text && e.type !== 'text').map(e => e.text)
  // other names for a kind
  assert.equal(layoutDiagram({ kind: 'flowchart', steps: ['a', 'b'] }).kind, 'flow')
  assert.equal(layoutDiagram({ kind: 'timeline', steps: ['a', 'b'] }).kind, 'flow')
  assert.equal(layoutDiagram({ kind: 'mindmap', root: { text: 'r', children: ['x'] } }).kind, 'tree')
  assert.equal(layoutDiagram({ kind: 'org-chart', root: { text: 'r', children: ['x'] } }).kind, 'tree')
  assert.equal(layoutDiagram({ kind: 'swimlane', lanes: [{ title: 'L', items: ['x'] }] }).kind, 'lanes')
  // points under a block are kept
  assert.deepEqual(words(layoutDiagram({ kind: 'flow', steps: [{ title: 'A', points: ['one', '- two'] }, { text: 'B', bullets: ['three'] }] })), ['**A**\n- one\n- two', '**B**\n- three'])
  // a group's blocks under another name, and columns as an object
  assert.ok(words(layoutDiagram({ kind: 'columns', groups: [{ title: 'G', children: ['x'] }, { title: 'H', cards: ['y'] }] })).includes('y'))
  assert.ok(words(layoutDiagram({ kind: 'columns', columns: { Now: ['a'], Next: ['b'] } })).includes('Next'))
  // a tree without root, and an arrow's words as text
  assert.ok(words(layoutDiagram({ kind: 'tree', text: 'r', children: ['x'] })).includes('x'))
  assert.equal(layoutDiagram({ kind: 'flow', steps: ['a', 'b'], arrows: [{ from: 'a', to: 'b', text: 'yes' }] }).elements.find(e => e.type === 'arrow').label, 'yes')
})
