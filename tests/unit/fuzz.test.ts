import { describe, expect, it } from 'vitest'
import type { Node as PMNode } from 'prosemirror-model'
import { EditorState } from 'prosemirror-state'
import { parseMarkdown } from '../../src/renderer/editor/parse'
import { Serializer, serializeMarkdown } from '../../src/renderer/editor/serialize'

/** Small seeded generator, so a failure can be replayed. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const WORDS = ['alpha', '中文', '**bold**', '*it*', '`a|b`', '$x_1$', '<u>u</u>', '\\*', '#', '-', '1.', '>', '+', '===', '---', '|', '[^1]', '![i](a.png)', '[l](u "t")', ':', '```', '$$', '  ', '&amp;', 'https://a.b', '==h==', '[ ]', '~~~', '<div>', '[r]: x']

function markdown(r: () => number): string {
  const pick = <T>(a: readonly T[]) => a[Math.floor(r() * a.length)]
  const line = () => Array.from({ length: 1 + Math.floor(r() * 4) }, () => pick(WORDS)).join(pick([' ', ' ', '']))
  const block = (depth: number): string => {
    const nested = () => Array.from({ length: 1 + Math.floor(r() * 2) }, () => block(depth + 1)).join(pick(['\n\n', '\n']))
    const indent = (s: string, first: string) => first + s.split('\n').join('\n' + ' '.repeat(first.length))
    switch (Math.floor(r() * (depth > 2 ? 5 : 9))) {
      case 0: return `${'#'.repeat(1 + Math.floor(r() * 6))} ${line()}`
      case 1: return '```' + pick(['', 'js']) + '\n' + line() + '\n```'
      case 2: return `$$\n${pick(['x^2', 'a\n\nb'])}\n$$`
      case 3: return `| ${pick(['a', '中'])} | b |\n|:--|--:|\n| ${pick(['1', '*x*', ''])} | 2 |`
      case 5: return nested().split('\n').map((l) => '> ' + l).join('\n')
      case 6: return Array.from({ length: 1 + Math.floor(r() * 3) }, () => indent(nested(), pick(['- ', '* ']))).join('\n')
      case 7: return Array.from({ length: 1 + Math.floor(r() * 3) }, (_, i) => indent(nested(), `${i + 1}. `)).join('\n')
      case 8: return pick(['<div>\nx\n</div>', '<center>中 <b>x</b></center>', '<p align="right"><img src="a.png"></p>', '<div align="center">\n\n' + nested() + '\n\n</div>', '<img src="a.png" width="50%">', '![i](a.png)', '![i](a.png)\n' + line(), '---', '[^1]: note', '- [x] t', 'Setext\n===', '    indented'])
      default: return r() < 0.3 ? line() + '\n' + line() : line()
    }
  }
  return Array.from({ length: 1 + Math.floor(r() * 5) }, () => block(0)).join(pick(['\n\n', '\n', '\n\n\n'])) + pick(['', '\n', '\n\n'])
}

/** Not expressible: `$$` inside a formula. The two loose halves of an aligned block become one when they meet, as they do in a browser. Also skipped: a tag indented below a definition, which is text only there; and definitions and tables swallowed by the line above ("lazy" continuation) become blocks of their own once rewritten. */
const swallowed = (doc: PMNode): boolean => {
  let found = false
  doc.descendants((node) => { if (node.type.name === 'math_block' && node.textContent.includes('$$') || node.type.name === 'html_block' && /^<div align="center">$/.test(node.textContent.trim())) found = true; if (node.type.name === 'paragraph' && /^(?:<div>|\[\^?\w+\]:|\|.*\|$|\|.*\n\|[ \t]*:?-)/m.test(node.textContent)) found = true })
  return found
}

const firstDifference = (was: string, now: string) => {
  let i = 0
  while (was[i] === now[i]) i++
  return { was: was.slice(Math.max(0, i - 60), i + 60), now: now.slice(Math.max(0, i - 60), i + 60) }
}

const RUNS = Number(process.env.FUZZ_RUNS ?? 4000)
/** Lets several wide runs cover different documents at the same time. */
const BASE = Number(process.env.FUZZ_SEED ?? 0)
/** What the document says: escapes, marker characters and list spacing are left out. */
const shape = (node: PMNode): unknown => {
  if (node.isTextblock) return [node.type.name, node.attrs.level, node.attrs.lang?.trim(), node.textContent.replace(/ +(?=\n)/g, '').replace(/\\([!-/:-@[-`{-~]|\n)/g, '$1').trim()]
  const { marker: _m, tight: _t, ...attrs } = node.attrs
  // Blank paragraphs inside lists and quotes have no notation.
  const last = node.childCount - 1
  const blank = (c: PMNode) => c.type.name === 'paragraph' && !c.content.size
  // In the document itself only one at the end, where it is just a place for the caret.
  const kids = node.children.filter((c, i) => !blank(c) || (node.type.name === 'doc' && i < last))
  return [node.type.name, attrs, kids.map(shape)]
}
describe('random documents', () => {
  it('come back byte for byte when nothing was edited', () => {
    for (let s = BASE; s < BASE + RUNS; s++) {
      const text = markdown(random(s))
      const { doc, origin } = parseMarkdown(text)
      if (serializeMarkdown(doc, origin).text !== text) expect({ s, out: serializeMarkdown(doc, origin).text }).toEqual({ s, out: text })
    }
  })

  it('keep their structure when written from scratch', () => {
    const bad: unknown[] = []
    for (let s = BASE; s < BASE + RUNS; s++) {
      const { doc } = parseMarkdown(markdown(random(s)))
      if (swallowed(doc)) continue
      const out = new Serializer().blocks(doc) + '\n'
      const back = parseMarkdown(out).doc
      if (JSON.stringify(shape(back)) !== JSON.stringify(shape(doc))) bad.push({ s, text: markdown(random(s)), out,  ...firstDifference(JSON.stringify(shape(doc)), JSON.stringify(shape(back))) })
    }
    if (bad.length) console.log(bad.length, 'of', RUNS, JSON.stringify(bad.sort((a, b) => JSON.stringify(a).length - JSON.stringify(b).length).slice(0, 6), null, 1))
    expect(bad.length).toBe(0)
  })

  it('leave other blocks untouched when one is edited', () => {
    for (let s = BASE; s < BASE + RUNS; s++) {
      const r = random(s)
      const text = markdown(r)
      const { doc, origin } = parseMarkdown(text)
      const state = EditorState.create({ doc })
      const at = Math.floor(r() * doc.childCount)
      let pos = 0
      for (let i = 0; i < at; i++) pos += doc.child(i).nodeSize
      if (!doc.child(at).isTextblock) continue
      const next = state.tr.insertText('Z', pos + 1).doc
      const out = serializeMarkdown(next, origin).text
      // A lone "$$" is escaped as soon as something below it changes, in case that closes it. A table that starts like a list gets its outer pipes as soon as something above it changes, and a line right below a definition of a link may be text only there.
      const looksLikeList = (b: { node: PMNode; src: string }) => b.node.type.name === 'table' && /^ {0,3}(?:[-+*]|\d+[.)])\s/.test(b.src)
      const bound = (i: number) => i > 0 && origin.blocks[i].node.type.name === 'paragraph' && origin.blocks[i - 1].node.type.name === 'link_def'
      origin.blocks.forEach((b, i) => { if (i !== at && !bound(i) && !out.includes(b.src) && !looksLikeList(b) && !(b.node.type.name !== 'math_block' && /^[ \t]*\$\$/m.test(b.src))) expect({ s, text, out, missing: b.src }).toBeNull() })
    }
  })

  it('keep their structure when blocks are removed, moved and added', () => {
    const bad: unknown[] = []
    for (let s = BASE; s < BASE + RUNS; s++) {
      const r = random(s + 1_000_000)
      const text = markdown(r)
      const { doc, origin } = parseMarkdown(text)
      const kids = [...doc.children]
      const log: string[] = []
      const free = () => { const from = kids[0]?.type.name === 'front_matter' ? 1 : 0; return from + Math.floor(r() * (kids.length - from)) }
      for (let k = 0; k < 1 + Math.floor(r() * 3) && kids.length > 1; k++) {
        const i = free()
        const kind = Math.floor(r() * 5)
        if (kind === 0) { kids.splice(i, 1); log.push('remove ' + i) }
        else if (kind === 1) { const j = free(); kids.splice(j, 0, ...kids.splice(i, 1)); log.push(`move ${i} to ${j}`) }
        else if (kind === 4) {
          // An image that gets a width is HTML from then on.
          const text = kids[i].textContent.replace(/^!\[i\]\(a\.png\)/, '<img src="a.png" alt="i > j" width="50%" />')
          if (kids[i].type.name === 'paragraph' && text !== kids[i].textContent) { kids[i] = kids[i].type.create(null, kids[i].type.schema.text(text)); log.push('size ' + i) }
        } else if (kind === 2) { const extra = parseMarkdown(markdown(r)).doc.children.filter((c) => c.type.name !== 'front_matter'); kids.splice(i + 1, 0, ...extra.slice(0, 1)); log.push('add after ' + i) }
        else if (kids[i].type.name === 'paragraph') { kids[i] = parseMarkdown('- item').doc.child(0); log.push('bullet ' + i) }
      }
      if (!kids.length || kids.some((c) => c.type.name === 'paragraph' && !c.content.size)) continue
      const next = doc.type.create(null, kids)
      if (swallowed(next)) continue
      const out = serializeMarkdown(next, origin).text
      const back = parseMarkdown(out).doc
      if (JSON.stringify(shape(back)) !== JSON.stringify(shape(next))) bad.push({ s, text, log, out, ...firstDifference(JSON.stringify(shape(next)), JSON.stringify(shape(back))) })
    }
    if (bad.length) console.log(bad.length, 'of', RUNS, JSON.stringify(bad.sort((a, b) => JSON.stringify(a).length - JSON.stringify(b).length).slice(0, 5), null, 1))
    expect(bad.length).toBe(0)
  })
})
