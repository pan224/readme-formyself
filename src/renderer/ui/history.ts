/** Earlier versions of the document: a drawer at the foot of the side bar, and the bar above the text while one of them is in view. */
import type { DocVersion } from '../../shared/types'
import { tr } from '../../shared/i18n'
import { h, icon } from './dom'

export interface HistoryHost {
  /** Shows a version in place of the document, or with null the document as it is now. */
  show(version: DocVersion | null): void
  restore(): void
  copy(): void
  /** Changes are to be marked, or not. */
  mark(): void
  /** Goes to the next change, or the one before. */
  step(by: 1 | -1): void
  /** The drawer is to be open, or closed. */
  open(open: boolean): void
}

export interface VersionList {
  versions: DocVersion[]
  /** What is in the file, if the document has been edited since. */
  file: DocVersion | null
  /** The length of the text as it is now. Null for a document without a file. */
  chars: number | null
  /** New versions are kept. */
  on: boolean
}

const HEIGHT = 'history-height'
const two = (x: number) => String(x).padStart(2, '0')
const clock = (time: number) => { const d = new Date(time); return `${d.getHours()}:${two(d.getMinutes())}` }

/** The day of a time as people call it. */
export function dayName(time: number, now = Date.now()): string {
  const [d, today] = [new Date(time), new Date(now)]
  const start = (x: Date, back = 0) => new Date(x.getFullYear(), x.getMonth(), x.getDate() - back).getTime()
  if (start(d) === start(today)) return tr('今天', 'Today')
  if (start(d) === start(today, 1)) return tr('昨天', 'Yesterday')
  const year = d.getFullYear() !== today.getFullYear()
  return tr(`${year ? `${d.getFullYear()}年` : ''}${d.getMonth() + 1}月${d.getDate()}日`, d.toLocaleDateString('en', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) }))
}
export const versionName = (v: DocVersion): string => (v.id === 'file' ? tr('上次保存的内容', 'The text last saved') : tr(`${dayName(v.time)} ${clock(v.time)} 的版本`, `Version of ${dayName(v.time)}, ${clock(v.time)}`))
const difference = (by: number) => tr(`${by > 0 ? '+' : by < 0 ? '−' : '±'}${Math.abs(by)} 字符`, `${by > 0 ? '+' : by < 0 ? '−' : '±'}${Math.abs(by)} chars`)

export class HistoryPanel {
  private list = h('div', { className: 'history-list', hidden: true })
  private head = h('button', { type: 'button', className: 'history-head', title: tr('点一下展开，也可以按住往上拉', 'Click to open it, or pull it up'), ariaExpanded: 'false' }, h('span', null, tr('历史版本', 'Version history')), icon('up'))
  private title = h('strong')
  private count = h('span', { className: 'version-count', role: 'status' })
  private steps: HTMLElement
  private box = h('input', { type: 'checkbox', checked: true, onchange: () => this.host.mark() })
  private shown: string | null = null

  constructor(private panel: HTMLElement, private bar: HTMLElement, private host: HistoryHost) {
    panel.append(this.head, this.list)
    this.pull()
    this.list.onkeydown = (e) => {
      const rows = [...this.list.querySelectorAll('button')]
      const at = rows.indexOf(document.activeElement as HTMLButtonElement)
      const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[e.key]
      if (to === undefined || at < 0) return
      e.preventDefault()
      if (to !== at && rows[to]) { rows[to].focus(); rows[to].click() }
    }
    this.steps = h('span', { className: 'version-steps' }, this.count,
      h('button', { type: 'button', title: tr('上一处改动', 'Previous change'), ariaLabel: tr('上一处改动', 'Previous change'), onclick: () => host.step(-1) }, icon('up')),
      h('button', { type: 'button', title: tr('下一处改动', 'Next change'), ariaLabel: tr('下一处改动', 'Next change'), onclick: () => host.step(1) }, icon('down')))
    bar.append(h('div', null, this.title, this.steps,
      h('label', { title: tr('红色：这一版之后删掉的。绿色：之后加上的。', 'Red: gone since this version. Green: new since then.') }, this.box, h('span', null, tr('标出改动', 'Mark changes'))),
      h('button', { type: 'button', className: 'version-copy', onclick: () => host.copy() }, tr('复制全文', 'Copy text')),
      h('button', { type: 'button', className: 'version-restore', onclick: () => host.restore() }, tr('恢复到这一版', 'Restore')),
      h('button', { type: 'button', className: 'version-back', title: tr('回到现在 (Esc)', 'Back to the present (Esc)'), ariaLabel: tr('回到现在', 'Back to the present'), onclick: () => host.show(null) }, icon('close'))))
    // A click must not take the selection from the text.
    bar.addEventListener('mousedown', (e) => e.preventDefault())
  }

  get marked(): boolean { return this.box.checked }

  private get isOpen(): boolean { return !this.list.hidden }
  setOpen(open: boolean): void {
    if (open === this.isOpen) return
    this.list.hidden = !open
    this.head.ariaExpanded = String(open)
    this.panel.classList.toggle('open', open)
    this.panel.style.height = open ? localStorage.getItem(HEIGHT) ?? '' : ''
  }

  /** A click opens and closes the drawer; held, its head can be pulled up as far as one likes, and down until it closes. */
  private pull(): void {
    const { head, panel } = this
    let pulled = false
    head.onclick = () => { if (!pulled) this.host.open(!this.isOpen) }
    head.onpointerdown = (e) => {
      pulled = false
      if (e.button) return
      const foot = e.clientY + panel.offsetHeight
      head.setPointerCapture(e.pointerId)
      head.onpointermove = (ev) => {
        if (!pulled && Math.abs(ev.clientY - e.clientY) < 5) return
        if (!pulled) { pulled = true; if (!this.isOpen) { this.setOpen(true); this.host.open(true) } }
        panel.style.height = `${Math.max(head.offsetHeight, foot - ev.clientY)}px`
      }
      head.onpointerup = head.onpointercancel = () => {
        head.onpointermove = head.onpointerup = head.onpointercancel = null
        if (!pulled) return
        // As high as it can be, not as high as it was pulled.
        const height = panel.offsetHeight
        if (height < head.offsetHeight + 40) this.host.open(false)
        else localStorage.setItem(HEIGHT, panel.style.height = `${height}px`)
      }
    }
  }

  set({ versions, file, chars, on }: VersionList): void {
    const held = this.list.contains(document.activeElement)
    const nodes: HTMLElement[] = []
    const note = (text: string) => { nodes.push(h('p', null, text)) }
    const all = file ? [file, ...versions] : versions
    const row = (id: string, label: string, by: string, v: DocVersion | null) => {
      const el = h('button', { type: 'button', onclick: () => this.host.show(v) }, h('span', null, label), h('small', null, by))
      el.dataset.version = id
      nodes.push(el)
    }
    if (chars === null) note(tr('文件保存以后，才会有历史版本。', 'A document has versions once it has been saved.'))
    else {
      row('now', tr('现在', 'Now'), all.length ? difference(chars - all[0].chars) : '', null)
      let day = ''
      for (const [i, v] of all.entries()) {
        const name = dayName(v.time)
        if (name !== day) nodes.push(h('h3', null, day = name))
        const before = all[i + 1]
        row(v.id, clock(v.time) + (v === file ? tr(' 上次保存', ' last saved') : ''), before ? difference(v.chars - before.chars) : tr(`${v.chars} 字符`, `${v.chars} chars`), v)
      }
      if (!on) note(tr('保留历史版本已在偏好设置中关闭，不会再有新的。', 'Keeping versions is turned off in the preferences, so there will be no new ones.'))
      else if (!versions.length) note(tr('还没有更早的版本。从现在起，每次保存都会留下改动之前的文字。', 'There are no earlier versions yet. From now on, each save keeps the text from before.'))
    }
    this.list.replaceChildren(...nodes)
    this.select()
    if (held) this.focus()
  }

  /** Marks what is in view: a version, or with null the document itself. */
  show(v: DocVersion | null): void {
    this.shown = v?.id ?? null
    this.bar.hidden = !v
    if (v) this.title.textContent = this.title.title = versionName(v)
    this.select()
  }
  /** Which change of how many one is at. */
  counted(at: number, all: number): void {
    this.steps.hidden = !this.marked
    this.steps.classList.toggle('none', !all)
    this.count.textContent = !all ? tr('没有改动', 'No changes') : `${at + 1} / ${all}`
  }

  private select(): void {
    for (const x of this.list.querySelectorAll<HTMLElement>('[data-version]')) {
      const on = x.dataset.version === (this.shown ?? 'now')
      if (on) { x.setAttribute('aria-current', 'true'); x.scrollIntoView({ block: 'nearest' }) } else x.removeAttribute('aria-current')
    }
  }
  focus(): void { (this.list.querySelector<HTMLElement>('[aria-current]') ?? this.head).focus() }
}
