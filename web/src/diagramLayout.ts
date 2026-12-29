// Diagrams laid out by Cockpit: an agent gives the structure (steps in order, a tree, groups of items) and this works
// out every block's size and place, as the Claude whiteboard's elements that drawDiagram draws. Models place boxes
// badly by hand: in the 3 Dec eval a five-step DNS diagram came back with its title on top of its first step.
// Pure (no React, no board): tested on its own (test/diagram-layout.test.js).

export type LayoutKind = 'flow' | 'cycle' | 'tree' | 'columns' | 'lanes'
type Item = { id: string; text: string; color?: string; kind?: string }
type TreeNode = Item & { children: TreeNode[] }
export type Element = Record<string, unknown> & { id: string; type: 'shape' | 'container' | 'text' | 'arrow' }

// as a shape card draws its words: 13 px, about 6.8 px a letter, 17.5 a line, 14 each side and 12 above and below
const LETTER = 6.8
const LINE = 17.5
const SIDE_PAD = 28
const END_PAD = 24
const MIN_W = 150
const MAX_W = 300
const MIN_H = 60
// how much of a block's width its words get, by outline (a diamond's middle is narrow)
const INSET: Record<string, number> = { diamond: 0.56, ellipse: 0.7, cloud: 0.7, hexagon: 0.64, parallelogram: 0.64 }
const GAP = 24 // between neighbours
const ARROW_GAP = 64 // where an arrow runs between two
const LABEL_GAP = 144 // where it carries a label
const SECTION_PAD = 28 // a section's edge to what it holds
const MAX_ACROSS = 1500 // wider than this and a flow wraps, a tree stacks its leaves

const words = (s: unknown) => String(s ?? '').trim()
const plain = (s: string) => s.replace(/\*\*|__|[*`]/g, '').replace(/^\s*([-•]|\d+[.)])\s+/, '').trim()

/** The lines a block's words take at a given width, as the card wraps them. */
function linesAt(text: string, w: number, kind: string): number {
  const across = Math.max(20, w * (INSET[kind] ?? 1) - SIDE_PAD)
  const per = Math.max(4, Math.floor(across / LETTER))
  return text.split('\n').reduce((n, l) => {
    const bullet = /^\s*([-*•]|\d+[.)])\s+/.test(l)
    const len = l.replace(/^\s*([-*•]|\d+[.)])\s+/, '').replace(/[*`]/g, '').length
    return n + Math.max(1, Math.ceil(len / (bullet ? per - 2 : per)))
  }, 0)
}

/** A block just big enough for its words: as wide as its longest line wants (within bounds), then as tall as needed. */
export function sizeFor(text: string, kind = 'rounded'): { w: number; h: number } {
  const inset = INSET[kind] ?? 1
  const longest = Math.max(1, ...text.split('\n').map(l => l.replace(/[*`]/g, '').length))
  const w = Math.min(MAX_W / (inset < 1 ? 0.8 : 1), Math.max(MIN_W, Math.ceil((longest * LETTER + SIDE_PAD + 10) / inset)))
  return { w: Math.round(w), h: heightAt(text, Math.round(w), kind) }
}

/** How tall a block of this width must be for its words. */
function heightAt(text: string, w: number, kind: string): number {
  // the words' height plus the outline's share, as the card judges it (a diamond loses 36% of its height, a document
  // 18% and 10 px, a database 40 px), and 8 to spare
  const body = linesAt(text, w, kind) * LINE + 8
  const h = kind === 'diamond' ? body / 0.64 : kind === 'document' ? (body + 10) / 0.82 : body + (kind === 'database' ? 40 : END_PAD)
  return Math.max(MIN_H, Math.ceil(h))
}

let counter = 0
/** the ids the spec gives, which a made-up one keeps clear of */
let given = new Set<string>()
const newId = (): string => {
  const id = `n${++counter}`
  return given.has(id) ? newId() : id
}
const idsIn = (x: unknown): string[] => (Array.isArray(x) ? x.flatMap(idsIn) : x && typeof x === 'object' ? [words((x as { id?: unknown }).id), ...Object.values(x).flatMap(idsIn)].filter(Boolean) : [])
function itemOf(raw: unknown, what: string): Item {
  if (typeof raw === 'string' || typeof raw === 'number') {
    const text = words(raw)
    if (!text) throw new Error(`An empty ${what}. Give its words.`)
    return { id: newId(), text }
  }
  if (!raw || typeof raw !== 'object') throw new Error(`A ${what} is text, or { text, id?, color?, kind? }.`)
  const r = raw as Record<string, unknown>
  const head = words(r.text ?? r.title ?? r.name ?? r.label)
  if (!head) throw new Error(`A ${what} needs its words: { text }.`)
  // a label with a note (or description) under it, as agents often send a block: the label bold, the note below (it
  // used to be dropped, leaving only the label)
  const note = words(r.note ?? r.description ?? r.detail ?? r.subtitle)
  // points or bullets under it, likewise (dropped without a word, the block came out bare)
  const under = [r.points, r.bullets].find(Array.isArray)
  const rest = [...(note && !head.includes(note) ? [note] : []), ...((under as unknown[] | undefined) ?? []).map(words).filter(Boolean).map(p => `- ${p.replace(/^[-*•]\s+/, '')}`)]
  const text = rest.length ? `**${head.replace(/^\*\*|\*\*$/g, '')}**\n${rest.join('\n')}` : head
  return { id: words(r.id) || newId(), text, ...(words(r.color) ? { color: words(r.color) } : {}), ...(words(r.kind) ? { kind: words(r.kind) } : {}) }
}
const listOf = (raw: unknown, what: string): unknown[] => {
  if (!Array.isArray(raw) || !raw.length) throw new Error(`Give the ${what} as an array.`)
  return raw
}

/** Every block in a set the same size (the biggest any of them needs), as blocks that belong together should be. */
function evenSize(items: Item[]): { w: number; h: number } {
  const w = Math.max(...items.map(i => sizeFor(i.text, i.kind).w))
  // each at the shared width, the tallest
  return { w, h: Math.max(...items.map(i => heightAt(i.text, w, i.kind ?? 'rounded'))) }
}

const shape = (it: Item, x: number, y: number, w: number, h: number): Element => ({
  id: it.id,
  type: 'shape',
  kind: it.kind ?? 'rounded',
  x: Math.round(x),
  y: Math.round(y),
  w,
  h,
  color: it.color ?? 'white',
  text: it.text,
})

type Arrow = { from: string; to: string; label?: string; dash?: boolean; fromSide?: string; toSide?: string }

/** The arrows an agent gave: from and to by an item's id, or by its words (its first line). */
function arrowsOf(raw: unknown, items: Item[]): Arrow[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw new Error('arrows is an array of { from, to, label?, dash? } (or [from, to] pairs).')
  const find = (which: unknown, end: string) => {
    const q = words(which).toLowerCase()
    if (!q) throw new Error(`An arrow has no ${end}. Give each one as { from, to } or [from, to], by a block's id or its first words.`)
    const it = items.find(i => i.id.toLowerCase() === q) ?? items.find(i => plain(i.text.split('\n')[0]).toLowerCase() === plain(q)) ?? items.find(i => plain(i.text).toLowerCase().includes(plain(q)))
    if (!it) throw new Error(`No block "${words(which)}" to join an arrow to. Name one by its id or its first words.`)
    return it.id
  }
  return raw.map(a => {
    // [from, to] or [from, to, label], as agents often send them; { source, target } as graph tools name them
    const r = (Array.isArray(a) ? { from: a[0], to: a[1], label: a[2] } : a && typeof a === 'object' ? a : {}) as Record<string, unknown>
    return {
      from: find(r.from ?? r.source ?? r.start, 'from'),
      to: find(r.to ?? r.target ?? r.end, 'to'),
      ...(words(r.label ?? r.text) ? { label: words(r.label ?? r.text) } : {}),
      ...(r.dash === true ? { dash: true } : {}),
    }
  })
}

/** The title and the line to take away, above the diagram; returns where the diagram starts. */
function heading(spec: Record<string, unknown>, out: Element[]): number {
  let y = 0
  if (words(spec.title)) {
    out.push({ id: 'title', type: 'text', x: 0, y, size: 'title', text: plain(words(spec.title)) })
    y += 78
  }
  if (words(spec.takeaway)) {
    out.push({ id: 'takeaway', type: 'text', x: 0, y, size: 'large', text: plain(words(spec.takeaway)), wrap: 900 })
    y += 26 + 40 * Math.ceil((words(spec.takeaway).length * 28 * 0.55) / 900)
  }
  return y ? y + 40 : 0
}

const arrowEl = (a: Arrow, i: number): Element => ({ id: `a${i + 1}`, type: 'arrow', ...a })

function flow(spec: Record<string, unknown>, cycle: boolean): Element[] {
  const items = listOf(spec.steps ?? spec.items, 'steps (in order)').map(s => itemOf(s, 'step'))
  const extra = arrowsOf(spec.arrows, items)
  const labelled = extra.some(a => a.label)
  const out: Element[] = []
  const top = heading(spec, out)
  const { w, h } = evenSize(items)
  if (cycle) {
    if (items.length < 3) throw new Error('A cycle needs 3 or more steps (two would only go back and forth).')
    // round a circle, starting at the top, clockwise; the ring big enough that neighbours keep an arrow's gap
    const n = items.length
    const step = (2 * Math.PI) / n
    const need = Math.max(w, h) + ARROW_GAP + 20
    const r = Math.max(need / (2 * Math.sin(step / 2)), w)
    const cx = r + w / 2
    const cy = top + r * 0.75 + h / 2
    items.forEach((it, i) => {
      const a = -Math.PI / 2 + i * step
      out.push(shape(it, cx + r * Math.cos(a) - w / 2, cy + r * 0.75 * Math.sin(a) - h / 2, w, h))
    })
    const ring: Arrow[] = items.map((it, i) => ({ from: it.id, to: items[(i + 1) % n].id }))
    ;[...ring, ...extra].forEach((a, i) => out.push(arrowEl(a, i)))
    return out
  }
  // a line, left to right; too long for one row, it snakes: the next row runs back right to left, below
  const gap = labelled ? LABEL_GAP : ARROW_GAP
  const perRow = Math.max(2, Math.min(items.length, Math.floor((MAX_ACROSS + gap) / (w + gap))))
  const rowGap = ARROW_GAP + 16
  items.forEach((it, i) => {
    const row = Math.floor(i / perRow)
    const col = i % perRow
    const across = row % 2 === 0 ? col : perRow - 1 - col
    out.push(shape(it, across * (w + gap), top + row * (h + rowGap), w, h))
  })
  const seq: Arrow[] = items.slice(1).map((it, i) => {
    const turn = Math.floor(i / perRow) !== Math.floor((i + 1) / perRow)
    const goingRight = Math.floor(i / perRow) % 2 === 0
    return turn ? { from: items[i].id, to: it.id, fromSide: 'bottom', toSide: 'top' } : { from: items[i].id, to: it.id, fromSide: goingRight ? 'right' : 'left', toSide: goingRight ? 'left' : 'right' }
  })
  // an arrow the agent gave between neighbours replaces the plain one (it carries the label)
  const plainOnes = seq.filter(s => !extra.some(e => e.from === s.from && e.to === s.to))
  ;[...plainOnes, ...extra.map(e => ({ ...seq.find(s => s.from === e.from && s.to === e.to), ...e }))].forEach((a, i) => out.push(arrowEl(a, i)))
  return out
}

function treeOf(raw: unknown, depth = 0): TreeNode {
  if (depth > 6) throw new Error('A tree goes at most 6 levels deep.')
  const it = itemOf(raw, 'block in the tree')
  const kids = raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).children) ? ((raw as Record<string, unknown>).children as unknown[]) : []
  return { ...it, children: kids.map(k => treeOf(k, depth + 1)) }
}

function tree(spec: Record<string, unknown>): Element[] {
  if (!spec.root) throw new Error('Give the tree: root: { text, children: [ … ] } (each child the same shape).')
  const root = treeOf(spec.root)
  const all: TreeNode[] = []
  const walk = (n: TreeNode) => (all.push(n), n.children.forEach(walk))
  walk(root)
  const out: Element[] = []
  const top = heading(spec, out)
  const { w, h } = evenSize(all)
  const levelGap = ARROW_GAP + 16
  // leaves under a parent that has only leaves are stacked in a column below it when the tree would be too wide
  const leafParent = (n: TreeNode) => n.children.length > 1 && n.children.every(c => !c.children.length)
  const width = (n: TreeNode, stack: boolean): number =>
    !n.children.length ? w : stack && leafParent(n) ? w + 32 : Math.max(w, n.children.reduce((s, c) => s + width(c, stack), 0) + GAP * 2 * (n.children.length - 1))
  const stack = width(root, false) > MAX_ACROSS
  const arrows: Arrow[] = []
  /** Places a subtree in the span starting at left; returns where the node itself went (its x). */
  const place = (n: TreeNode, left: number, y: number): number => {
    const span = width(n, stack)
    if (stack && leafParent(n)) {
      // the parent, then its leaves in a column, set in a little, each joined from the parent's left side
      const px = left + (span - w - 32) / 2
      out.push(shape(n, px, y, w, h))
      n.children.forEach((c, i) => {
        out.push(shape(c, px + 32, y + h + GAP + i * (h + GAP), w, h))
        arrows.push({ from: n.id, to: c.id, fromSide: 'bottom', toSide: 'left' })
      })
      return px
    }
    if (!n.children.length) {
      out.push(shape(n, left + (span - w) / 2, y, w, h))
      return left + (span - w) / 2
    }
    // the children first, then the parent centred over the first and last of them
    let at = left + (span - (n.children.reduce((s, c) => s + width(c, stack), 0) + GAP * 2 * (n.children.length - 1))) / 2
    const xs: number[] = []
    for (const c of n.children) {
      xs.push(place(c, at, y + h + levelGap))
      arrows.push({ from: n.id, to: c.id, fromSide: 'bottom', toSide: 'top' })
      at += width(c, stack) + GAP * 2
    }
    const x = (xs[0] + xs[xs.length - 1]) / 2
    out.push(shape(n, x, y, w, h))
    return x
  }
  place(root, 0, top)
  ;[...arrows, ...arrowsOf(spec.arrows, all)].forEach((a, i) => out.push(arrowEl(a, i)))
  return out
}

/** Groups of items as sections: side by side (columns: stages, a roadmap, a board of lists) or stacked (lanes). */
function groups(spec: Record<string, unknown>, lanes: boolean): Element[] {
  const gs = listOf(spec.groups ?? spec.columns ?? spec.lanes, lanes ? 'lanes: [{ title, items }]' : 'columns: [{ title, items }]').map((g, i) => {
    const r = (g && typeof g === 'object' ? g : {}) as Record<string, unknown>
    const title = words(r.title ?? r.name) || `Group ${i + 1}`
    const items = ((r.items ?? r.children ?? r.cards ?? r.steps) instanceof Array ? ((r.items ?? r.children ?? r.cards ?? r.steps) as unknown[]) : []).map(x => itemOf(x, `item in "${title}"`))
    return { id: words(r.id) || `g${i + 1}`, title, items }
  })
  const all = gs.flatMap(g => g.items)
  if (!all.length) throw new Error('The groups have no items: give each { title, items: [ … ] }.')
  const out: Element[] = []
  // (a section's title stands above it: room for it under the heading)
  const top = heading(spec, out) + (spec.bare ? 0 : 30)
  const { w, h } = evenSize(all)
  const extra = arrowsOf(spec.arrows, all)
  const between = extra.some(a => a.label) ? LABEL_GAP : extra.length ? ARROW_GAP : GAP * 2
  // where each item sits along its group (x in a lane, y in a column): in order, unless arrows join the groups; then
  // each item goes over the ones it joins in the groups before it, so arrows run short and straight
  const step = lanes ? w + between : h + GAP * 2
  const groupOf = new Map(gs.flatMap((g, gi) => g.items.map(it => [it.id, gi] as const)))
  const along = new Map<string, number>()
  // a group's items placed over the ones they join in the groups on one side (before it, or after it); an item joined to
  // none there keeps its place (or, the first time, goes after the item before it in the list)
  const placeGroup = (gi: number, side: (other: number) => boolean) => {
    const g = gs[gi]
    const first = !g.items.some(it => along.has(it.id))
    const wanted = g.items.map((it, i) => {
      const near = extra.flatMap(a => (a.from === it.id ? [a.to] : a.to === it.id ? [a.from] : [])).filter(id => {
        const o = groupOf.get(id) ?? gi
        return o !== gi && side(o) && along.has(id)
      })
      return { it, i, at: near.length ? near.reduce((n, id) => n + along.get(id)!, 0) / near.length : first ? null : along.get(it.id)! as number | null }
    })
    if (wanted.every(x => x.at === null)) return g.items.forEach((it, i) => along.set(it.id, i * step))
    wanted.forEach((x, k) => {
      if (x.at === null) x.at = k ? wanted[k - 1].at! + step / 2 : Math.min(...wanted.filter(y => y.at !== null).map(y => y.at!)) - step / 2
    })
    const order = [...wanted].sort((a, b) => a.at! - b.at! || a.i - b.i)
    const placed: number[] = []
    order.forEach((x, k) => placed.push(k ? Math.max(x.at!, placed[k - 1] + step) : x.at!))
    // (pushed apart to fit, then centred back on where they wanted to be)
    const shift = (order.reduce((n, x) => n + x.at!, 0) - placed.reduce((n, v) => n + v, 0)) / order.length
    order.forEach((x, k) => along.set(x.it.id, placed[k] + shift))
    g.items.sort((a, b) => along.get(a.id)! - along.get(b.id)!)
  }
  // down the groups, then back up (the first groups ordered by what they join below, which the list order ignores),
  // then down again: fewer arrows cross
  gs.forEach((_, gi) => placeGroup(gi, o => o < gi))
  if (extra.length && gs.length > 1) {
    for (let gi = gs.length - 2; gi >= 0; gi--) placeGroup(gi, o => o > gi)
    for (let gi = 1; gi < gs.length; gi++) placeGroup(gi, o => o < gi)
  }
  const low = Math.min(...along.values())
  for (const [id, v] of along) along.set(id, Math.round(v - low))
  const span = Math.max(...along.values()) + (lanes ? w : h)
  if (lanes) {
    // each lane a wide section, its items in a row; every lane as wide as the widest
    const laneW = SECTION_PAD * 2 + span
    let y = top
    for (const g of gs) {
      const laneH = SECTION_PAD * 2 + h
      if (!spec.bare) out.push({ id: g.id, type: 'container', x: 0, y, w: laneW, h: laneH, text: g.title })
      g.items.forEach(it => out.push(shape(it, SECTION_PAD + along.get(it.id)!, y + SECTION_PAD, w, h)))
      y += laneH + (extra.length ? between : 64)
    }
  } else {
    // each column a tall section, its items one under another; every column as tall as the tallest
    const colW = SECTION_PAD * 2 + w
    const colH = SECTION_PAD * 2 + span
    gs.forEach((g, gi) => {
      const x = gi * (colW + Math.max(48, between))
      if (!spec.bare) out.push({ id: g.id, type: 'container', x, y: top, w: colW, h: colH, text: g.title })
      g.items.forEach(it => out.push(shape(it, x + SECTION_PAD, top + SECTION_PAD + along.get(it.id)!, w, h)))
    })
  }
  // arrows leave and arrive across the gap between groups (down the lanes, right across the columns)
  for (const a of extra) {
    const ga = groupOf.get(a.from)!
    const gb = groupOf.get(a.to)!
    const [fwd, back, side1, side2] = lanes ? ['bottom', 'top', 'right', 'left'] : ['right', 'left', 'bottom', 'top']
    if (ga !== gb) Object.assign(a, ga < gb ? { fromSide: fwd, toSide: back } : { fromSide: back, toSide: fwd })
    else Object.assign(a, along.get(a.from)! < along.get(a.to)! ? { fromSide: side1, toSide: side2 } : { fromSide: side2, toSide: side1 })
  }
  extra.forEach((a, i) => out.push(arrowEl(a, i)))
  return out
}

const KINDS: Record<string, LayoutKind> = { flow: 'flow', process: 'flow', steps: 'flow', line: 'flow', cycle: 'cycle', loop: 'cycle', tree: 'tree', org: 'tree', 'org chart': 'tree', orgchart: 'tree', hierarchy: 'tree', breakdown: 'tree', columns: 'columns', stages: 'columns', roadmap: 'columns', kanban: 'columns', lanes: 'lanes', swimlanes: 'lanes', layers: 'lanes', tiers: 'lanes', architecture: 'lanes', graph: 'lanes', network: 'lanes', flowchart: 'flow', 'flow chart': 'flow', timeline: 'flow', mindmap: 'tree', 'mind map': 'tree', 'org-chart': 'tree', swimlane: 'lanes', 'swim lanes': 'lanes' }

/** The structure an agent gives, laid out as whiteboard elements for drawDiagram. */
/**
 * The other shapes an agent reaches for, read as the ones above: a flat list of nodes (each naming its parent makes a
 * tree, otherwise they are steps), edges or links for arrows, columns or lanes for groups, and no kind when the
 * fields say it (root is a tree, groups are columns, steps a flow); type or layout for kind.
 */
function readAliases(raw: Record<string, unknown>): Record<string, unknown> {
  const spec = { ...raw }
  spec.kind ??= spec.type ?? spec.layout
  spec.arrows ??= spec.edges ?? spec.links ?? spec.connections
  // [from, to] pairs (or [from, to, label]), as agents often send them
  if (Array.isArray(spec.arrows)) spec.arrows = spec.arrows.map(e => (Array.isArray(e) ? { from: e[0], to: e[1], ...(e[2] != null ? { label: e[2] } : {}) } : e))
  // a tree given without its root: the top block's words and children beside the kind
  if (!spec.root && Array.isArray(spec.children) && words(spec.text ?? spec.label)) spec.root = { text: spec.text ?? spec.label, children: spec.children }
  // columns as { Now: [...], Next: [...] }
  if (!spec.groups && spec.columns && typeof spec.columns === 'object' && !Array.isArray(spec.columns))
    spec.columns = Object.entries(spec.columns).map(([title, items]) => ({ title, items }))
  if (!spec.groups) {
    if (Array.isArray(spec.columns)) spec.groups = spec.columns
    else if (Array.isArray(spec.lanes)) (spec.groups = spec.lanes), (spec.kind ||= 'lanes')
  }
  const nodes = spec.nodes ?? spec.blocks
  const field = (n: unknown, k: string) => (n && typeof n === 'object' ? words((n as Record<string, unknown>)[k]) : '')
  // columns or lanes given as nodes, each one a group: its words the title, its note (or items) what's in it
  const noArrows = !Array.isArray(spec.arrows) || !spec.arrows.length
  const grouped = (n: unknown) => ['group', 'lane', 'layer', 'column', 'tier', 'parent'].some(k => field(n, k))
  if (!spec.groups && Array.isArray(nodes) && nodes.length && noArrows && /^(columns|lanes)$/i.test(words(spec.kind)) && !nodes.some(grouped))
    spec.groups = nodes.map(n => {
      if (!n || typeof n !== 'object') return { title: words(n), items: [] }
      const r = n as Record<string, unknown>
      const title = field(r, 'title') || field(r, 'label') || field(r, 'text') || field(r, 'name') || field(r, 'id')
      const inside = Array.isArray(r.items) ? r.items : Array.isArray(r.children) ? r.children : words(r.note ?? r.description ?? r.detail) ? [words(r.note ?? r.description ?? r.detail)] : []
      return { title, items: inside }
    })
  const across = /^(right|left|lr|rl|horizontal|across|left to right)$/i.test(words(spec.direction ?? spec.rankdir))
  if (Array.isArray(nodes) && !spec.root && !spec.steps && !spec.groups && !/^(flow|cycle|tree|process|loop)$/i.test(words(spec.kind))) {
    const gname = (n: unknown) => field(n, 'group') || field(n, 'lane') || field(n, 'layer') || field(n, 'column') || field(n, 'tier')
    const edges = spec.arrows
    if (nodes.some(gname)) {
      // nodes that say their group (a layer, a lane): the groups in the order first met
      const gs: { title: string; items: unknown[] }[] = []
      for (const n of nodes) {
        const t = gname(n) || 'Other'
        ;(gs.find(g => g.title === t) ?? (gs.push({ title: t, items: [] }), gs[gs.length - 1])).items.push(n)
      }
      spec.groups = gs
      if (!KINDS[words(spec.kind).toLowerCase()] || /^(graph|network|architecture)$/i.test(words(spec.kind))) spec.kind = across ? 'columns' : 'lanes'
    } else if (Array.isArray(edges) && edges.length && !nodes.some(n => field(n, 'parent'))) {
      // a graph with no groups: each node in a row by how many arrows lead down to it, no sections round them
      const idOf = (n: unknown, i: number) => field(n, 'id') || `n${i + 1}`
      const ids = nodes.map(idOf)
      const name = (x: unknown) => {
        const q = words(x).toLowerCase()
        return ids.find(id => id.toLowerCase() === q) ?? ids[nodes.findIndex(n => [field(n, 'text'), field(n, 'label'), field(n, 'name'), field(n, 'title')].some(t => t && t.toLowerCase() === q))]
      }
      const ends = (edges as unknown[]).map(e => [name(field(e, 'from')), name(field(e, 'to'))]).filter((e): e is [string, string] => !!e[0] && !!e[1] && e[0] !== e[1])
      const rank = new Map(ids.map(id => [id, 0]))
      // (longest path from a node nothing leads to; a loop stops after as many rounds as there are nodes)
      for (let round = 0; round < ids.length; round++) {
        let moved = false
        for (const [a, b] of ends) if (rank.get(b)! < rank.get(a)! + 1 && rank.get(a)! + 1 < ids.length) (rank.set(b, rank.get(a)! + 1), (moved = true))
        if (!moved) break
      }
      const rows = Math.max(...rank.values()) + 1
      spec.groups = Array.from({ length: rows }, (_, r) => ({ title: `Row ${r + 1}`, items: nodes.filter((_, i) => rank.get(ids[i]) === r).map(n => (n && typeof n === 'object' ? { id: idOf(n, nodes.indexOf(n)), ...(n as object) } : n)) }))
      spec.bare = true
      if (!KINDS[words(spec.kind).toLowerCase()] || /^(graph|network|architecture)$/i.test(words(spec.kind))) spec.kind = across ? 'columns' : 'lanes'
    }
  }
  if (Array.isArray(nodes) && !spec.root && !spec.steps && !spec.groups) {
    const parentOf = (n: unknown) => (n && typeof n === 'object' ? words((n as Record<string, unknown>).parent) : '')
    if (nodes.some(parentOf)) {
      const byId = new Map<string, Record<string, unknown> & { children: unknown[] }>()
      nodes.forEach((n, i) => {
        const r = (n && typeof n === 'object' ? n : { text: n }) as Record<string, unknown>
        byId.set(words(r.id) || `n${i + 1}`, { ...r, children: [] })
      })
      const tops: unknown[] = []
      for (const node of byId.values()) {
        const up = byId.get(parentOf(node))
        if (up) up.children.push(node)
        else tops.push(node)
      }
      if (tops.length !== 1) throw new Error(`A tree has one block at the top (no parent): these have none: ${tops.map(t => words((t as Record<string, unknown>).text ?? (t as Record<string, unknown>).label ?? (t as Record<string, unknown>).id)).join(', ')}.`)
      spec.root = tops[0]
      spec.kind ||= 'tree'
    } else spec.steps = nodes
  }
  if (!words(spec.kind)) spec.kind = spec.root ? 'tree' : spec.groups ? 'columns' : spec.steps || spec.items ? 'flow' : ''
  return spec
}

export function layoutDiagram(input: unknown): { kind: LayoutKind; elements: Element[] } {
  // (some clients send an object argument as JSON text)
  if (typeof input === 'string' && /^\s*\{/.test(input)) {
    try {
      input = JSON.parse(input)
    } catch {
      throw new Error("The layout isn't valid JSON. Give it as an object.")
    }
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Give the layout: { kind: "flow" | "cycle" | "tree" | "columns" | "lanes", … }.')
  const spec = readAliases(input as Record<string, unknown>)
  const kind = KINDS[words(spec.kind).toLowerCase()]
  if (!kind) throw new Error(`A layout's kind is flow (steps in order), cycle (steps that come round again), tree (root with children), columns (groups side by side: stages, a roadmap) or lanes (groups stacked: who does what, layers), not "${words(spec.kind)}".`)
  counter = 0
  given = new Set(idsIn(spec))
  const elements = kind === 'flow' || kind === 'cycle' ? flow(spec, kind === 'cycle') : kind === 'tree' ? tree(spec) : groups(spec, kind === 'lanes')
  const ids = elements.filter(e => e.type !== 'arrow').map(e => e.id)
  const twice = ids.find((id, i) => ids.indexOf(id) !== i)
  if (twice) throw new Error(`Two blocks share the id "${twice}". Give each its own.`)
  return { kind, elements }
}
