/** Formatting in source mode. It goes line by line, and in tables cell by cell: signs do not reach from one list item, heading or cell to the next. */
import { EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { wordAt } from './commands'
import { lineKinds } from './parse'
import type { Part, Rewritten } from './restyle'

/** Signs of lists, quotes, headings and notes at the start of a line, which stay in front. */
const PREFIX = /^\s*(?:(?:>|\[\^[^\]\s]+\]:|#{1,6}(?=\s)|[-*+](?=\s)|\d{1,9}[.)](?=\s))\s*(?:\[[ xX]\]\s+)?)*/

export function formatSource(cm: EditorView, parts: (list: Part[]) => Rewritten[], caret: (text: string, at: number, word: ReturnType<typeof wordAt>) => Rewritten): void {
  const { state } = cm
  const kinds = state.selection.ranges.every((r) => r.empty) ? null : lineKinds(state.doc.toString())
  cm.dispatch(state.changeByRange((range) => {
    const lines: (Part & { start: number })[] = []
    for (let at = range.from; at <= range.to;) {
      const { from: start, text, to, number } = state.doc.lineAt(at)
      at = to + 1
      const kind = range.empty ? undefined : kinds?.get(number - 1)
      // Code, HTML, rules and the like would no longer be what they are.
      if (kind === 'none') continue
      const [from, end] = [Math.max(range.from - start, range.empty ? 0 : PREFIX.exec(text)![0].length), Math.min(range.to - start, text.length)]
      if (kind !== 'row') { lines.push({ start, text, from, to: end }); continue }
      for (const m of text.slice(from, end).matchAll(/(?:[^\\|]|\\.)+/g)) {
        const cell = m[0].trim()
        const begin = from + m.index + m[0].indexOf(cell)
        if (cell) lines.push({ start: start + begin, text: cell, from: 0, to: cell.length })
      }
    }
    const used = range.empty ? lines : lines.filter((l) => l.from < l.to && l.text.slice(l.from, l.to).trim())
    if (!used.length) return { range }
    const next = range.empty ? [caret(used[0].text, used[0].from, wordAt(used[0].text, used[0].from))] : parts(used)
    const changes = next.flatMap((r, i) => r.edits.map((e) => ({ from: used[i].start + e.from, to: used[i].start + e.to, insert: e.put })))
    const before = next.slice(0, -1).reduce((sum, r, i) => sum + r.text.length - used[i].text.length, 0)
    const [from, to] = [used[0].start + next[0].from, used.at(-1)!.start + before + next.at(-1)!.to]
    return { changes, range: range.anchor <= range.head ? EditorSelection.range(from, to) : EditorSelection.range(to, from) }
  }), { userEvent: 'input.format', scrollIntoView: true })
}
