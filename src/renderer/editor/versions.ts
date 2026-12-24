/**
 * An earlier version of a document beside what became of it. Both are joined in one document: the blocks of the earlier
 * one, and between them those that came later. So everything looks as usual, and only marks say what is what. In a
 * block that was changed, the words that went are marked, and those that came are shown where they stand now.
 */
import { Fragment, type Node as PMNode } from 'prosemirror-model'
import { Plugin } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { common } from './diff'
import { parseInline, type InlineNode, type InlineOptions } from './inline'
import { hasInline, isSourceBlock, n } from './schema'

export type Mark =
  | { kind: 'gone' | 'new' | 'changed'; block: true; from: number; to: number }
  | { kind: 'gone'; block: false; from: number; to: number }
  | { kind: 'new'; block: false; from: number; to: number; text: string }

/** Nodes in a row, with marks that count from the start of the first. */
interface Merged { nodes: PMNode[]; marks: Mark[]; size: number }
type Options = Omit<InlineOptions, 'refs' | 'notes'>

/** Texts with less in common than this are not the same one, changed. Of lists and tables only some rows may be. */
const ALIKE = 0.45
const ALIKE_INSIDE = 0.2
/** More pairs than this are not compared with one another. */
const PAIRS = 6000

// Texts -------------------------------------------------------------------------------------------

interface Token { from: number; to: number; text: string; /** A sign that is hidden, such as `**`. */ sign: boolean }

const SPLIT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])[\p{L}\p{M}\p{N}_])+|\s+|./gsu
/** What has words inside. Anything else, such as a formula, changes as a whole. */
const OPEN = new Set(['strong', 'em', 'del', 'mark', 'sub', 'sup', 'link', 'html'])

function tokens(text: string, o: Options): Token[] {
  const out: Token[] = []
  const put = (from: number, to: number, sign: boolean) => { if (to > from) out.push({ from, to, text: text.slice(from, to), sign }) }
  const plain = (from: number, to: number) => { for (const m of text.slice(from, to).matchAll(SPLIT)) put(from + m.index, from + m.index + m[0].length, false) }
  const run = (nodes: InlineNode[], from: number, to: number) => {
    let pos = from
    for (const x of nodes) {
      plain(pos, x.from)
      if (OPEN.has(x.type)) {
        put(x.from, x.openEnd, true)
        run(x.children, x.openEnd, x.closeStart)
        put(x.closeStart, x.to, true)
      } else put(x.from, x.to, x.type === 'comment')
      pos = x.to
    }
    plain(pos, to)
  }
  run(parseInline(text, { ...o, refs: new Map() }), 0, text.length)
  return out
}

/** How two texts differ: `a` from … to went, and `text` came in its place. Null for no difference that shows. */
export function wordChanges(before: string, after: string, o: Options): { from: number; to: number; text: string }[] {
  const [a, b] = [tokens(before, o), tokens(after, o)]
  const key = (t: Token) => (t.sign ? '\0' : '') + t.text
  const stays = common(a.map(key), b.map(key))
  /** A stretch that differs, as indexes of tokens. */
  let edits: { a0: number; a1: number; b0: number; b1: number }[] = []
  let [i, j] = [0, 0]
  for (const [x, y] of [...stays, [a.length, b.length]]) {
    if (x > i || y > j) edits.push({ a0: i, a1: x, b0: j, b1: y })
    ;[i, j] = [x + 1, y + 1]
  }
  // A few letters that happen to be the same between two larger changes only make them harder to read.
  const length = (list: Token[], from: number, to: number) => list.slice(from, to).reduce((sum, t) => sum + (t.sign ? 0 : t.text.trim().length), 0)
  for (let k = 1; k < edits.length;) {
    const [p, q] = [edits[k - 1], edits[k]]
    const same = length(a, p.a1, q.a0)
    const size = (e: typeof p) => Math.max(length(a, e.a0, e.a1), length(b, e.b0, e.b1))
    if (same <= 3 && same <= size(p) && same <= size(q)) { edits.splice(k - 1, 2, { a0: p.a0, a1: q.a1, b0: p.b0, b1: q.b1 }); k = Math.max(1, k - 1) } else k++
  }
  edits = edits.filter((e) => [...a.slice(e.a0, e.a1), ...b.slice(e.b0, e.b1)].some((t) => !t.sign))
  return edits.map((e) => ({
    from: a[e.a0]?.from ?? before.length, to: e.a1 > e.a0 ? a[e.a1 - 1].to : a[e.a0]?.from ?? before.length,
    text: b.slice(e.b0, e.b1).filter((t) => !t.sign).map((t) => t.text).join('')
  }))
}

// Blocks ------------------------------------------------------------------------------------------

const pairsOf = (s: string): Map<string, number> => {
  const all = new Map<string, number>()
  for (let i = 0; i < s.length - 1; i++) { const p = s.slice(i, i + 2); all.set(p, (all.get(p) ?? 0) + 1) }
  return all
}
/** How much two texts have in common, from 0 to 1, by their pairs of letters. */
function likeness(a: Map<string, number>, b: Map<string, number>, letters: number): number {
  let both = 0
  for (const [p, count] of a) both += Math.min(count, b.get(p) ?? 0)
  return letters > 0 ? (2 * both) / letters : 0
}

const single = (node: PMNode, marks: Mark[] = []): Merged => ({ nodes: [node], marks, size: node.nodeSize })
const whole = (node: PMNode, kind: 'gone' | 'new' | 'changed'): Mark => ({ kind, block: true, from: 0, to: node.nodeSize })

function join(parts: Merged[]): Merged {
  const out: Merged = { nodes: [], marks: [], size: 0 }
  for (const p of parts) {
    out.nodes.push(...p.nodes)
    for (const m of p.marks) out.marks.push({ ...m, from: m.from + out.size, to: m.to + out.size })
    out.size += p.size
  }
  return out
}
/** The node with other content. */
function around(node: PMNode, inner: Merged, marks: Mark[]): Merged | null {
  const content = Fragment.from(inner.nodes)
  if (!node.type.validContent(content)) return null
  return single(node.copy(content), [...marks.map((m) => ({ ...m, to: inner.size + 2 })), ...inner.marks.map((m) => ({ ...m, from: m.from + 1, to: m.to + 1 }))])
}

export class Merger {
  private keys = new WeakMap<PMNode, string>()
  constructor(private options: Options) {}

  private key(node: PMNode): string {
    let key = this.keys.get(node)
    if (key === undefined) this.keys.set(node, key = JSON.stringify(node.toJSON()))
    return key
  }

  /** One node that became another, or null if they are too different to be shown as one. */
  private pair(a: PMNode, b: PMNode): Merged | null {
    if (this.key(a) === this.key(b)) return single(a)
    if (a.type !== b.type || isSourceBlock(a) || a.isLeaf || a.type === n.link_def) return null
    const attrs = JSON.stringify(a.attrs) === JSON.stringify(b.attrs)
    if (hasInline(a)) {
      const changes = wordChanges(a.textContent, b.textContent, this.options)
      const marks: Mark[] = changes.flatMap(({ from, to, text }): Mark[] => [
        ...(to > from ? [{ kind: 'gone' as const, block: false as const, from: from + 1, to: to + 1 }] : []),
        ...(text ? [{ kind: 'new' as const, block: false as const, from: to + 1, to: to + 1, text }] : [])
      ])
      // Another level, or words that are bold now.
      return single(a, marks.length && attrs ? marks : [whole(a, 'changed'), ...marks])
    }
    const changed: Mark[] = attrs ? [] : [whole(a, 'changed')]
    if (a.type === n.table) {
      if (a.child(0).childCount !== b.child(0).childCount) return null
      const head = this.pair(a.child(0), b.child(0))
      return head && around(a, join([head, this.list(a.children.slice(1), b.children.slice(1))]), [])
    }
    if (a.type === n.table_row) {
      if (a.childCount !== b.childCount) return null
      const cells = a.children.map((c, i) => this.pair(c, b.child(i)))
      return cells.every((c) => c !== null) ? around(a, join(cells), []) : null
    }
    if (a.type === n.table_cell || a.type === n.table_header) {
      const text = this.pair(a.child(0), b.child(0))
      return text && around(a, text, changed)
    }
    return around(a, this.list(a.children, b.children), changed)
  }

  list(a: readonly PMNode[], b: readonly PMNode[]): Merged {
    const parts: Merged[] = []
    let [i, j] = [0, 0]
    for (const [x, y] of [...common(a.map((c) => this.key(c)), b.map((c) => this.key(c))), [a.length, b.length]]) {
      if (x > i || y > j) parts.push(...this.gap(a.slice(i, x), b.slice(j, y)))
      if (x < a.length) parts.push(single(a[x]))
      ;[i, j] = [x + 1, y + 1]
    }
    return join(parts)
  }

  /** Blocks that all differ: finds those that belong together, in the same order. */
  private gap(a: readonly PMNode[], b: readonly PMNode[]): Merged[] {
    const out: Merged[] = []
    const gone = (from: number, to: number) => { for (const x of a.slice(from, to)) out.push(single(x, [whole(x, 'gone')])) }
    const come = (from: number, to: number) => { for (const x of b.slice(from, to)) out.push(single(x, [whole(x, 'new')])) }
    let [i, j] = [0, 0]
    for (const [x, y] of this.alike(a, b)) {
      const both = this.pair(a[x], b[y])
      if (!both) continue
      gone(i, x)
      come(j, y)
      out.push(both)
      ;[i, j] = [x + 1, y + 1]
    }
    gone(i, a.length)
    come(j, b.length)
    return out
  }

  /** The share of cells that are the same in two rows. The first one often says what the row is about. */
  private sameCells(a: PMNode, b: PMNode): number {
    if (a.childCount !== b.childCount) return 0
    const same = a.children.map((c, i) => Number(this.key(c) === this.key(b.child(i))))
    return (same.reduce((x, y) => x + y, 0) + same[0]) / (same.length + 1)
  }

  /** The pairs with the most in common altogether. */
  private alike(a: readonly PMNode[], b: readonly PMNode[]): [number, number][] {
    if (!a.length || !b.length || a.length * b.length > PAIRS) return []
    const texts = (list: readonly PMNode[]) => list.map((x) => { const s = x.textContent; return { type: x.type, letters: Math.max(0, s.length - 1), pairs: pairsOf(s) } })
    const [ta, tb] = [texts(a), texts(b)]
    const w = b.length + 1
    const like = new Float64Array((a.length + 1) * w)
    const best = new Float64Array((a.length + 1) * w)
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        const [x, y] = [ta[i], tb[j]]
        // A few letters say little; if there is nothing else that it could be, it is this one.
        const l = x.type !== y.type || isSourceBlock(a[i]) ? 0 : x.type === n.table_row ? this.sameCells(a[i], b[j]) : a.length === 1 && b.length === 1 && x.letters + y.letters < 16 ? 1 : likeness(x.pairs, y.pairs, x.letters + y.letters)
        like[i * w + j] = l >= (a[i].isTextblock ? ALIKE : ALIKE_INSIDE) ? l : 0
        best[i * w + j] = Math.max(best[(i + 1) * w + j], best[i * w + j + 1], like[i * w + j] ? like[i * w + j] + best[(i + 1) * w + j + 1] : 0)
      }
    }
    const out: [number, number][] = []
    for (let i = 0, j = 0; i < a.length && j < b.length;) {
      const l = like[i * w + j]
      if (l && best[i * w + j] === l + best[(i + 1) * w + j + 1]) out.push([i++, j++])
      else if (best[i * w + j] === best[(i + 1) * w + j]) i++
      else j++
    }
    return out
  }
}

/** The earlier document with everything that came later, and marks for what went and what came. */
export function mergeVersions(before: PMNode, after: PMNode, options: Options): { doc: PMNode; marks: Mark[] } {
  const { nodes, marks } = new Merger(options).list(before.children, after.children)
  const doc = before.type.create(null, nodes)
  // Front matter can only stand at the top, so of two the second one is left out.
  if (!before.type.validContent(doc.content)) {
    const first = nodes.findIndex((x, i) => i > 0 && x.type === n.front_matter)
    if (first < 0) return { doc: before, marks: [] }
    const at = nodes.slice(0, first).reduce((sum, x) => sum + x.nodeSize, 0)
    const size = nodes[first].nodeSize
    const rest = marks.filter((m) => m.to <= at || m.from >= at + size).map((m) => (m.from >= at + size ? { ...m, from: m.from - size, to: m.to - size } : m))
    return { doc: before.type.create(null, nodes.filter((_, i) => i !== first)), marks: rest }
  }
  return { doc, marks }
}

/** Where something changed: the position of the first of the blocks that lie side by side. */
export function changedPlaces(doc: PMNode, marks: Mark[]): number[] {
  const out: number[] = []
  let end = -Infinity
  for (const m of [...marks].sort((a, b) => a.from - b.from)) {
    const at = doc.resolve(m.from)
    const [from, to] = m.block ? [m.from, m.to] : [at.before(), at.after()]
    // From one cell of a table to the next one, or from item to item, there are only the ends of what they are in.
    if (from - end > 4) out.push(from)
    end = Math.max(end, to)
  }
  return out
}

export function changeMarks(doc: PMNode, marks: Mark[], render: (text: string) => string): Plugin {
  const set = DecorationSet.create(doc, marks.map((m) => {
    if (m.block) return Decoration.node(m.from, m.to, { class: `md-was-${m.kind}` })
    if (m.kind === 'gone') return Decoration.inline(m.from, m.to, { class: 'md-text-gone' })
    return Decoration.widget(m.from, () => {
      const el = document.createElement('ins')
      el.className = 'md-text-new'
      el.innerHTML = render(m.text)
      return el
    }, { side: 1, key: 'new ' + m.text, ignoreSelection: true })
  }))
  return new Plugin({ props: { decorations: () => set } })
}
