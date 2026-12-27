/**
 * In a long table the columns keep their widths while letters are typed one after the other. A browser finds the widths from all the
 * cells there are, so a cell that is the longest of its column moved every column at each letter: with 2000 rows that took a tenth of a
 * second. When the writer pauses, the table is laid out as always. The cell itself is a box of its own meanwhile, as tall as it was, so that
 * the rows need not be gone through either; when a line is added to it, it is measured anew.
 */
import { Plugin } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { n } from './schema'

/** Tables with more rows than this. In shorter ones nobody waits for the columns, and they had better follow at once. */
const ROWS = 200
/** How long nothing must have been typed, in milliseconds. */
const PAUSE = 600

interface Held { table: HTMLTableElement; first: HTMLElement[]; cell: HTMLElement | null }

export function steadyColumns(): Plugin {
  return new Plugin({
    view: (view: EditorView) => {
      let held: Held | null = null
      let timer = 0
      /** The editor must not take these for changes of the text. */
      const quietly = (change: () => void) => (view as unknown as { domObserver: { stopped(f: () => void): void } }).domObserver.stopped(change)
      const clear = (el: HTMLElement, ...names: string[]) => { for (const x of names) el.style.removeProperty(x); if (!el.getAttribute('style')) el.removeAttribute('style') }
      const free = (cell: HTMLElement | null) => { if (cell) clear(cell, 'contain', 'height') }
      const release = () => {
        clearTimeout(timer)
        const was = held
        held = null
        if (was) quietly(() => { free(was.cell); clear(was.table, 'table-layout'); for (const x of was.first) clear(x, 'width') })
      }
      const later = () => { clearTimeout(timer); timer = window.setTimeout(() => { if (view.composing) later(); else release() }, PAUSE) }
      return {
        update(_view, before) {
          const { doc, selection: { $head } } = view.state
          if (doc === before.doc) return
          let depth = $head.depth
          while (depth > 0 && $head.node(depth).type !== n.table) depth--
          const figure = depth > 0 && $head.node(depth).childCount > ROWS ? view.nodeDOM($head.before(depth)) : null
          const table = figure instanceof HTMLElement ? figure.querySelector('table') : null
          const cell = table && view.nodeDOM($head.before())
          if (!table || !(cell instanceof HTMLElement)) { release(); return }
          const first = [...table.rows[0].cells]
          if (held && (held.table !== table || held.first.length !== first.length || held.first.some((x, i) => x !== first[i]))) release()
          if (!held) {
            const widths = first.map((x) => getComputedStyle(x).width)
            held = { table, first, cell: null }
            quietly(() => { first.forEach((x, i) => { x.style.width = widths[i] }); table.style.tableLayout = 'fixed' })
          } else if (held.cell !== cell || cell.scrollHeight > cell.clientHeight + 1) {
            const now = held
            quietly(() => {
              free(now.cell)
              const { height } = getComputedStyle(cell)
              cell.style.height = height
              cell.style.contain = 'layout size'
            })
            held.cell = cell
          }
          later()
        },
        destroy: release
      }
    }
  })
}
