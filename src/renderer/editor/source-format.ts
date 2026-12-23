/** Formatting in source mode. It goes line by line: signs do not reach from one list item or heading to the next. */
import { EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { wordAt } from './commands'
import type { Part, Rewritten } from './restyle'

/** Signs of lists, quotes and headings at the start of a line, which stay in front. */
const PREFIX = /^\s*(?:(?:>|#{1,6}(?=\s)|[-*+](?=\s)|\d{1,9}[.)](?=\s))\s*(?:\[[ xX]\]\s+)?)*/

export function formatSource(cm: EditorView, parts: (list: Part[]) => Rewritten[], caret: (text: string, at: number, word: ReturnType<typeof wordAt>) => Rewritten): void {
  const { state } = cm
  cm.dispatch(state.changeByRange((range) => {
    const lines: (Part & { start: number })[] = []
    for (let at = range.from; at <= range.to;) {
      const { from: start, text, to } = state.doc.lineAt(at)
      lines.push({ start, text, from: Math.max(range.from - start, range.empty ? 0 : PREFIX.exec(text)![0].length), to: Math.min(range.to - start, text.length) })
      at = to + 1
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
