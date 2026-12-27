/** Numbers of formulas: which lines of a formula get one, what it is, and where a `\label` leads. Pure, without a browser. */
import type { Node as PMNode } from 'prosemirror-model'
import { BY_CHAPTER, chaptersOf, counter, prefixAt, type Chapters } from './chapters'
import { n } from './schema'

/** A line of a formula that has a number, or could have one. */
export interface Row {
  from: number
  /** Where the number goes. */
  end: number
  labels: string[]
  /** The number that is written there, with its brackets, and where it stands in `\tag{…}`. */
  own?: string
  at?: [number, number]
  /** `\notag` */
  silent: boolean
  /** Numbered without being asked for: a line of `align` and the like. */
  counts: boolean
}
export interface Plan {
  tex: string
  rows: Row[]
  /** Formulas without an environment of LaTeX that numbers. */
  plain: boolean
  /** The `\label`s, which KaTeX does not know. */
  cut: [number, number][]
}

const NUMBERED = /^(equation|align|gather|alignat)(\*?)$/
const TOKEN = /\\(?:(label|tag\*?|begin|end)\s*\{((?:[^{}]|\{[^{}]*\})*)\}|(notag|nonumber)(?![a-zA-Z])|[a-zA-Z]+|[^])|%[^\n]*|[{}]/g

export function planOf(tex: string): Plan {
  const plan: Plan = { tex, rows: [], plain: true, cut: [] }
  const row = (counts: boolean, from = 0): Row => ({ from, end: tex.length, labels: [], silent: false, counts })
  const whole = row(false)
  /** The line that is being read, if it is one of an environment that numbers. */
  let line: Row | null = null
  let [from, depth, inner] = [0, 0, 0]
  let kind = ''
  const close = (end: number, last: boolean) => {
    // The `\\` at the end of the last line begins no other.
    if (line && !(last && !tex.slice(from, end).trim())) { line.end = end; plan.rows.push(line) }
    line = null
  }
  for (const m of tex.matchAll(TOKEN)) {
    const [all, name, arg, quiet] = m
    const at = line ?? whole
    if (all === '{') depth++
    else if (all === '}') depth--
    else if (name === 'label') { at.labels.push(arg.trim()); plan.cut.push([m.index, m.index + all.length]) } else if (name === 'tag') {
      at.own = `(${arg.trim()})`
      const start = m.index + all.length - 1 - arg.trimStart().length
      at.at = [start, start + arg.trim().length]
    }
    else if (name === 'tag*') at.own = arg.trim()
    else if (quiet) at.silent = true
    else if (name === 'begin') {
      const env = NUMBERED.exec(arg)
      if (env && !line && !depth) { plan.plain = false; kind = env[1]; from = m.index + all.length; line = row(!env[2], from); inner = 0 } else if (line) inner++
    } else if (name === 'end' && line) {
      if (inner) inner--
      else if (NUMBERED.test(arg)) close(m.index, kind !== 'equation')
    } else if (all === '\\\\' && line && !inner && !depth && kind !== 'equation') {
      const { counts } = line as Row
      close(m.index, false)
      from = m.index + 2
      line = row(counts, from)
    }
  }
  if (plan.plain) plan.rows.push(whole)
  return plan
}

const numbered = (r: Row, plan: Plan, all: boolean): boolean => r.own === undefined && !r.silent && (r.counts || r.labels.length > 0 || all && plan.plain)
/** How many numbers a formula takes. With `all`, every formula in a block of its own has one. */
export const countOf = (plan: Plan, all: boolean): number => plan.rows.filter((r) => numbered(r, plan, all)).length

/** The formula with its numbers, the first of which is `start`, in the way `write` puts one. Without `start` it has none. */
export function withNumbers(plan: Plan, start: number | null, all: boolean, write = (number: string) => `\n\\tag{${number}}`): string {
  const edits: [number, number, string][] = plan.cut.map(([a, b]) => [a, b, ''])
  if (start !== null) for (const r of plan.rows) if (numbered(r, plan, all)) edits.push([r.end, r.end, write(String(start++))])
  let out = plan.tex
  for (const [a, b, s] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + s + out.slice(b)
  return out
}

/** The first line of a formula, for a list of them, where one line is enough. */
export function firstLine({ tex, rows, plain }: Plan): string {
  const line = plain ? tex : tex.slice(rows[0]?.from ?? 0, rows[0]?.end)
  // The columns of `alignat` are an argument that stands before the first line.
  const bare = line.replace(/\\label\s*\{[^{}]*\}|\\tag\*?\s*\{(?:[^{}]|\{[^{}]*\})*\}|\\(?:notag|nonumber)(?![a-zA-Z])/g, '').replace(/^\s*\{\d+\}/, plain ? '$&' : '')
  return (plain || bare.includes('\\begin') ? bare : bare.replace(/(?<!\\)&/g, '')).trim()
}
/** One line of a formula that has several, with the number it shows there. */
export function onlyLine({ plan, row, shown }: Line): string {
  const [first] = plan.rows
  if (plan.rows.length < 2) return plan.tex
  const tex = plan.tex.slice(row.from, row.end).replace(/\\label\s*\{[^{}]*\}|\\tag\*?\s*\{(?:[^{}]|\{[^{}]*\})*\}|\\(?:notag|nonumber)(?![a-zA-Z])/g, '')
  return `\\begin{aligned}${row === first ? tex.replace(/^\s*\{\d+\}/, '') : tex}\\end{aligned}` + (shown && `\\tag*{${shown}}`)
}
/** The numbers beside a formula, as (1), or (2)–(4) for several. */
export function numbersOf({ plan, start, prefix }: Equation, all: boolean): string {
  let next = start
  const shown = plan.rows.map((r) => r.own ?? (numbered(r, plan, all) ? `(${prefix}${next++})` : '')).filter(Boolean)
  return shown.length > 1 ? `${shown[0]}–${shown.at(-1)}` : shown[0] ?? ''
}

/** Where a label leads. `shown` has brackets, as `\eqref` writes it, `bare` has none. */
export interface Target { shown: string; bare: string; pos: number; node: PMNode }
export interface Equation { pos: number; node: PMNode; plan: Plan; start: number; /** Before each number, where chapters count: `3-`. */ prefix: string }
export interface Equations {
  /** Every formula has a number, not only those that a label or their environment gives one. */
  all: boolean
  /** With the first number of each, in the order of the document. */
  list: Equation[]
  labels: Map<string, Target>
  /** If the numbers are those of chapters. */
  chapters?: Chapters | null
  /** All that is seen of them. */
  key: string
}
export const NO_EQUATIONS: Equations = { all: false, list: [], labels: new Map(), key: '' }

/** A line of a formula, with the number that is seen beside it or ''. */
export interface Line { pos: number; node: PMNode; plan: Plan; row: Row; index: number; shown: string; counted: boolean; /** The number that it has or would have by counting. */ next: string; /** By which it is referred to. */ label?: string }
export function linesOf({ list, all, labels }: Equations): Line[] {
  return list.flatMap(({ pos, node, plan, start, prefix }) => {
    let next = start
    return plan.rows.map((row, index): Line => {
      const counted = numbered(row, plan, all)
      const own = `${prefix}${next}`
      if (counted) next++
      return { pos, node, plan, row, index, counted, next: own, shown: row.own ?? (counted ? `(${own})` : ''), label: row.labels.find((l) => labels.get(l)?.pos === pos) }
    })
  })
}
export const withoutBrackets = (shown: string): string => /^\((.*)\)$/s.exec(shown)?.[1] ?? shown

/** The numbers written with `\tag{…}`. If they count 1, 2, 3, … and nothing else does, they are kept that way (`link-keeper.ts`), so that the text reads the same in every program. */
export interface Tags { list: { pos: number; number: string; /** What it is by counting. */ due: string; from: number; to: number }[]; /** Nothing but numbers of the kind that is counted here. */ plain: boolean; inOrder: boolean }
/** `mixed`: they have just been counted in the other way, by chapter or through the whole text. */
export function tagsOf(equations: Equations, mixed = false): Tags {
  const { chapters } = equations
  const due = counter(chapters)
  const lines = linesOf(equations)
  const list = lines.flatMap(({ pos, row }) => (row.at && /\d/.test(row.own!) ? [{ pos, number: withoutBrackets(row.own!), due: due(pos), from: pos + 1 + row.at[0], to: pos + 1 + row.at[1] }] : []))
  const plain = !lines.some((x) => x.counted) && list.every((x) => /^[1-9]\d*$/.test(x.number) || (mixed || !!chapters) && BY_CHAPTER.test(x.number))
  return { list, plain, inOrder: plain && list.every((x) => x.number === x.due) }
}
/** The number for a formula that has none: the next one, or, where the author counts in another way, the one after that before it. */
export function numberFor(equations: Equations, pos: number): string {
  const { list, inOrder } = tagsOf(equations)
  const before = list.filter((x) => x.pos < pos)
  const { chapters } = equations
  const prefix = prefixAt(chapters, pos)
  if (inOrder) return prefix + (before.filter((x) => prefixAt(chapters, x.pos) === prefix).length + 1)
  const taken = new Set(list.map((x) => x.number))
  let number = before.at(-1)?.number ?? list[0]?.number ?? '0'
  do number = number.replace(/\d+(?=\D*$)/, (x) => String(Number(x) + 1)); while (taken.has(number))
  return number
}

const known = new WeakMap<PMNode, { at: number; node: PMNode; plan: Plan }[]>()
/** The formulas in a top-level block. */
function within(block: PMNode): { at: number; node: PMNode; plan: Plan }[] {
  let found = known.get(block)
  if (!found) {
    found = []
    const look = (node: PMNode, at: number) => { if (node.type === n.math_block) found!.push({ at, node, plan: planOf(node.textContent) }) }
    look(block, 0)
    block.descendants((node, pos) => { look(node, pos + 1); return !node.isTextblock })
    known.set(block, found)
  }
  return found
}

export function collectEquations(doc: PMNode, all: boolean): Equations {
  const chapters = chaptersOf(doc)
  const out: Equations = { all, list: [], labels: new Map(), chapters, key: '' }
  const counts = new Map<string, number>()
  doc.forEach((block, offset) => {
    if (block.isTextblock && block.type !== n.math_block) return
    for (const { at, node, plan } of within(block)) {
      const pos = offset + at
      const prefix = prefixAt(chapters, pos)
      const start = counts.get(prefix) ?? 1
      let next = start
      for (const r of plan.rows) {
        const shown = r.own ?? (numbered(r, plan, all) ? `(${prefix}${next++})` : null)
        if (shown === null) continue
        const bare = /^\((.*)\)$/s.exec(shown)?.[1] ?? shown
        for (const label of r.labels) if (!out.labels.has(label)) { out.labels.set(label, { shown, bare, pos, node }); out.key += `${label}=${shown};` }
      }
      counts.set(prefix, next)
      out.list.push({ pos, node, plan, start, prefix })
      out.key += `${prefix}${start},`
    }
  })
  return out.list.length ? out : NO_EQUATIONS
}

/** A formula as KaTeX draws it, or with its numbers put another way. Also what is written now, before the document has it. */
export const texOf = (eqs: Equations, at: Equation | undefined, tex: string, write = (number: string) => `\n\\tag{${number}}`): string =>
  withNumbers(at?.node.textContent === tex ? at.plan : planOf(tex), at?.start ?? null, eqs.all, (x) => write((at?.prefix ?? '') + x))
/** The formula at a place in the document. */
export function equationAt({ list }: Equations, pos: number | undefined): Equation | undefined {
  if (pos === undefined) return undefined
  let [a, b] = [0, list.length]
  while (a < b) { const mid = (a + b) >> 1; if (list[mid].pos < pos) a = mid + 1; else b = mid }
  return list[a]?.pos === pos ? list[a] : undefined
}

const REFS = /\\(eq)?ref\s*\{([^{}]*)\}/g
/** For the formulas of a text rendered elsewhere, one after the other: which of the document each of them is. */
export function finder({ list }: Equations): (tex: string) => Equation | undefined {
  const all = new Map<string, Equation[]>()
  for (const x of list) { const t = x.node.textContent; const same = all.get(t); if (same) same.push(x); else all.set(t, [x]) }
  return (tex) => { const same = all.get(tex); return same && same.length > 1 ? same.shift() : same?.[0] }
}

/** What is no number of its own in a formula within the text: labels go, and references become numbers. */
export function withRefs(tex: string, labels: ReadonlyMap<string, Target>): string {
  if (!tex.includes('\\')) return tex
  return withNumbers(planOf(tex), null, false).replace(REFS, (_m, eq, label) => {
    const to = labels.get(label.trim())
    return `\\text{${(to ? eq ? to.shown : to.bare : '??').replace(/[\\{}$&#^_%~]/g, ' ')}}`
  })
}
export const mentionsRef = (tex: string): boolean => tex.search(REFS) >= 0

/** The id of a formula in an exported page, by its label. */
export const equationId = (label: string): string => 'eq-' + label.replace(/[^\p{L}\p{N}_]+/gu, '-')
