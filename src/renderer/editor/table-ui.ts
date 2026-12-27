/** Floating table toolbar plus drag handles for the current row and column. */
import { Plugin } from 'prosemirror-state'
import { CellSelection, moveTableColumn, TableMap } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import { ancestor, table } from './commands'
import { n } from './schema'
import { tr } from '../../shared/i18n'

const icon = (d: string) => `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4">${d}</svg>`
const ICONS = {
  grid: icon('<path d="M2 2.5h12v11H2zM2 6h12M2 9.7h12M6 2.5v11M10 2.5v11"/>'),
  left: icon('<path d="M2 3.5h12M2 6.5h7M2 9.5h12M2 12.5h7"/>'),
  center: icon('<path d="M2 3.5h12M4.5 6.5h7M2 9.5h12M4.5 12.5h7"/>'),
  right: icon('<path d="M2 3.5h12M7 6.5h7M2 9.5h12M7 12.5h7"/>'),
  more: icon('<circle cx="8" cy="3.5" r=".7"/><circle cx="8" cy="8" r=".7"/><circle cx="8" cy="12.5" r=".7"/>'),
  trash: icon('<path d="M3 4.5h10M6.5 4.5v-2h3v2M4.5 4.5l.6 9h5.8l.6-9M6.7 7v4M9.3 7v4"/>')
}

class TableTools {
  private bar = document.createElement('div')
  private col = document.createElement('div')
  private row = document.createElement('div')
  private drop = document.createElement('div')
  private grid: HTMLElement | null = null
  private gone = new AbortController()

  constructor(private view: EditorView, private container: HTMLElement, onMore: () => void) {
    this.bar.className = 'md-table-tools'
    this.col.className = 'md-table-handle md-table-handle-col'
    this.row.className = 'md-table-handle md-table-handle-row'
    this.drop.className = 'md-table-drop'
    this.col.title = tr('拖动以移动列，单击选中', 'Drag to move the column, click to select')
    this.row.title = tr('拖动以移动行，单击选中', 'Drag to move the row, click to select')
    const btn = (id: keyof typeof ICONS, title: string, run: () => void) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.dataset.id = id
      b.title = title
      b.innerHTML = ICONS[id]
      b.addEventListener('mousedown', (e) => { e.preventDefault(); run() })
      this.bar.append(b)
    }
    const cmd = (c: typeof table.rowAbove) => () => { c(view.state, view.dispatch, view); view.focus() }
    btn('grid', tr('调整表格', 'Resize Table'), () => this.toggleGrid())
    btn('left', tr('左对齐', 'Align Left'), cmd(table.align('left')))
    btn('center', tr('居中对齐', 'Align Center'), cmd(table.align('center')))
    btn('right', tr('右对齐', 'Align Right'), cmd(table.align('right')))
    const gap = document.createElement('span')
    gap.className = 'md-table-tools-gap'
    this.bar.append(gap)
    btn('more', tr('更多操作', 'More Actions'), onMore)
    btn('trash', tr('删除表格', 'Delete Table'), cmd(table.delete))
    this.col.addEventListener('mousedown', (e) => this.drag(e, 'col'))
    this.row.addEventListener('mousedown', (e) => this.drag(e, 'row'))
    container.append(this.bar, this.col, this.row, this.drop)
    // A wide table scrolls in its frame.
    container.addEventListener('scroll', (e) => { if (e.target !== container) this.update() }, { capture: true, signal: this.gone.signal })
    this.update()
  }

  private current() {
    const { state } = this.view
    const t = ancestor(state.selection.$from, (x) => x.type === n.table)
    if (!t) return null
    const map = TableMap.get(t.node)
    const cell = ancestor(state.selection.$from, (x) => x.type === n.table_cell || x.type === n.table_header)
    const cellPos = state.selection instanceof CellSelection ? state.selection.$headCell.pos : cell?.pos
    if (cellPos === undefined) return null
    const rect = map.findCell(cellPos - t.pos - 1)
    const fig = this.view.nodeDOM(t.pos) as HTMLElement | null
    const el = fig?.querySelector('table')
    return fig && el ? { ...t, map, row: rect.top, col: rect.left, el: el as HTMLTableElement, frame: fig } : null
  }

  update(): void {
    // A long document that was left stays as it is, but out of the window.
    const c = this.view.editable && this.view.dom.isConnected ? this.current() : null
    for (const el of [this.bar, this.col, this.row]) el.hidden = !c
    if (!c) { this.closeGrid(); return }
    const base = this.container.getBoundingClientRect()
    const at = (r: DOMRect) => ({ x: r.left - base.left + this.container.scrollLeft, y: r.top - base.top + this.container.scrollTop })
    const box = c.el.getBoundingClientRect()
    const frame = c.frame.getBoundingClientRect()
    const p = at(frame)
    p.y = at(box).y
    // Above the title, which stands close to the table.
    const title = c.frame.classList.contains('md-titled') ? c.frame.previousElementSibling?.getBoundingClientRect() : null
    this.bar.style.cssText = `left:${p.x}px;top:${Math.min(p.y, title ? at(title).y : p.y) - 34}px;width:${Math.max(Math.min(box.width, frame.width), 190)}px`
    const align = c.node.nodeAt(c.map.map[c.col])!.attrs.align
    for (const b of this.bar.querySelectorAll<HTMLElement>('button')) b.classList.toggle('active', b.dataset.id === align)
    const cell = c.el.rows[c.row]?.cells[c.col]?.getBoundingClientRect()
    if (!cell) return
    const q = at(cell)
    const [left, right] = [Math.max(cell.left, frame.left), Math.min(cell.right, frame.right)]
    this.col.hidden = right - left < 8
    this.col.style.cssText = `left:${q.x + left - cell.left}px;top:${p.y - 7}px;width:${right - left}px`
    this.row.style.cssText = `left:${p.x - 9}px;top:${q.y}px;height:${cell.height}px`
  }

  private drag(e: MouseEvent, axis: 'row' | 'col'): void {
    e.preventDefault()
    const c = this.current()
    if (!c) return
    const { state } = this.view
    const from = axis === 'row' ? c.row : c.col
    const cellAt = (r: number, k: number) => state.doc.resolve(c.pos + 1 + c.map.map[r * c.map.width + k])
    this.view.dispatch(state.tr.setSelection(axis === 'row'
      ? new CellSelection(cellAt(from, 0), cellAt(from, c.map.width - 1))
      : new CellSelection(cellAt(0, from), cellAt(c.map.height - 1, from))))
    this.view.focus()
    const rects = axis === 'row' ? [...c.el.rows].map((r) => r.getBoundingClientRect()) : [...c.el.rows[0].cells].map((x) => x.getBoundingClientRect())
    let to = from
    const startX = e.clientX
    const startY = e.clientY
    const move = (ev: MouseEvent) => {
      if (Math.abs(ev.clientX - startX) + Math.abs(ev.clientY - startY) < 5) return
      const v = axis === 'row' ? ev.clientY : ev.clientX
      to = rects.findIndex((r) => v < (axis === 'row' ? r.bottom : r.right))
      if (to < 0) to = rects.length - 1
      const base = this.container.getBoundingClientRect()
      const box = c.el.getBoundingClientRect()
      const r = rects[to]
      this.drop.hidden = to === from
      const x = box.left - base.left + this.container.scrollLeft
      const y = box.top - base.top + this.container.scrollTop
      this.drop.style.cssText = axis === 'row'
        ? `left:${x}px;width:${box.width}px;height:2px;top:${(to > from ? r.bottom : r.top) - base.top + this.container.scrollTop - 1}px`
        : `top:${y}px;height:${box.height}px;width:2px;left:${(to > from ? r.right : r.left) - base.left + this.container.scrollLeft - 1}px`
    }
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      this.drop.hidden = true
      if (to === from) return
      const pos = c.pos + 1
      if (axis === 'col') moveTableColumn({ from, to, pos })(this.view.state, this.view.dispatch)
      else table.moveRow(from, to, pos)(this.view.state, this.view.dispatch, this.view)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  private toggleGrid(): void {
    if (this.grid) { this.closeGrid(); return }
    const c = this.current()
    if (!c) return
    const g = this.grid = document.createElement('div')
    g.className = 'md-grid-board'
    const cells = document.createElement('div')
    cells.className = 'md-grid-cells'
    const rows = document.createElement('input')
    const cols = document.createElement('input')
    for (const i of [rows, cols]) { i.type = 'number'; i.min = '1'; i.max = '200' }
    const show = (r: number, k: number) => {
      rows.value = String(r)
      cols.value = String(k)
      for (const el of cells.children as Iterable<HTMLElement>) el.classList.toggle('on', +el.dataset.r! <= r && +el.dataset.c! <= k)
    }
    const apply = () => {
      const r = Math.max(1, Math.min(Math.max(200, c.map.height), +rows.value || c.map.height))
      const k = Math.max(1, Math.min(Math.max(50, c.map.width), +cols.value || c.map.width))
      this.closeGrid()
      table.resize(r, k)(this.view.state, this.view.dispatch, this.view)
      this.view.focus()
    }
    for (let r = 1; r <= 10; r++) {
      for (let k = 1; k <= 8; k++) {
        const el = document.createElement('i')
        el.dataset.r = String(r)
        el.dataset.c = String(k)
        el.addEventListener('mouseenter', () => show(r, k))
        el.addEventListener('mousedown', (e) => { e.preventDefault(); show(r, k); apply() })
        cells.append(el)
      }
    }
    cells.addEventListener('mouseleave', () => show(c.map.height, c.map.width))
    const line = document.createElement('div')
    line.append(rows, ' × ', cols)
    for (const i of [rows, cols]) i.addEventListener('keydown', (e) => { if (e.key === 'Enter') apply(); else if (e.key === 'Escape') { this.closeGrid(); this.view.focus() } })
    g.append(cells, line)
    show(c.map.height, c.map.width)
    this.bar.append(g)
  }
  private closeGrid(): void { this.grid?.remove(); this.grid = null }

  destroy(): void { this.gone.abort(); for (const el of [this.bar, this.col, this.row, this.drop]) el.remove() }
}

export function tableTools(container: HTMLElement, onMore: () => void): Plugin {
  return new Plugin({
    view(view) {
      const tools = new TableTools(view, container, onMore)
      const observer = new ResizeObserver(() => tools.update())
      observer.observe(container)
      observer.observe(view.dom)
      return { update: () => tools.update(), destroy: () => { observer.disconnect(); tools.destroy() } }
    }
  })
}
