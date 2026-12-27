/** Formulas for the colours of source mode. Without this the highlighter takes `_` and `*` in TeX for emphasis. */
import type { MarkdownConfig } from '@lezer/markdown'
import { dollars } from './inline'

const DOLLAR = 36
const opens = (text: string) => /^\s*\$\$/.test(text)

export const sourceMath: MarkdownConfig = {
  defineNodes: [{ name: 'BlockMath', block: true }, { name: 'InlineMath' }],
  parseBlock: [{
    name: 'BlockMath',
    before: 'FencedCode',
    parse(cx, line) {
      if (line.next !== DOLLAR || !opens(line.text.slice(line.pos))) return false
      const from = cx.lineStart + line.pos
      let to = cx.lineStart + line.text.length
      if (!/\S.*\$\$\s*$/.test(line.text.slice(line.pos + 2))) {
        while (cx.nextLine()) {
          // The quote or list item it stands in has come to an end. (The library does not name the field in its types.)
          if ((line as unknown as { depth: number }).depth < cx.depth) { cx.addElement(cx.elt('BlockMath', from, to)); return true }
          to = cx.lineStart + line.text.length
          if (/\$\$\s*$/.test(line.text)) break
        }
      }
      cx.nextLine()
      cx.addElement(cx.elt('BlockMath', from, to))
      return true
    },
    endLeaf: (_cx, line) => line.next === DOLLAR && opens(line.text.slice(line.pos))
  }],
  parseInline: [{
    name: 'InlineMath',
    before: 'Emphasis',
    parse(cx, next, pos) {
      if (next !== DOLLAR) return -1
      const text = cx.slice(pos, cx.end)
      const count = text[1] === '$' ? 2 : 1
      const end = dollars(text, count, count)
      if (end <= count || count === 1 && (/\s/.test(text[1]) || /\s/.test(text[end - 1]) || /\d/.test(text[end + 1] ?? ''))) return -1
      return cx.addElement(cx.elt('InlineMath', pos, pos + end + count))
    }
  }]
}
