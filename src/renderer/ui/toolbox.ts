/**
 * The side bar on the right: formatting for the text at the caret, and the size of the picture there. Folded up it is a
 * strip with one column of the same buttons; the groups that do not fit in there open beside it.
 */
import { textColors } from '../../shared/colors'
import { tr } from '../../shared/i18n'
import type { FormatState } from '../editor/format'
import { h, icon } from './dom'

export interface ToolboxHost {
  run(id: string, arg?: unknown): void
  /** What holds at the caret, or null in source mode. */
  state(): FormatState | null
  /** Shortcuts by command. */
  keys: Record<string, string>
  /** Whether the document shows files that lie elsewhere. */
  canGather(): boolean
  /** Width of the picture at the caret in percent of the text, as it is on screen. */
  imageWidth(): number | null
  /** Shows a width without writing it into the text. */
  previewWidth(percent: number): void
  /** Puts the picture back as it was. */
  endPreview(): void
  setWidth(percent: number, joined: boolean): void
  /** What the picture at the caret is said to be. */
  words(): { href: string; text: string } | null
  describe(href: string, text: string): void
  /** Whether that picture is printed on the paper; null if there is nothing to choose. */
  onPaper(): boolean | null
  /** Size of the text around the caret without a size of its own, in pixels. */
  textSize(): number
  focusEditor(): void
  /** Folds it up to the strip, or opens it. */
  fold(): void
}

export type ToolboxForm = 'full' | 'strip' | null

/** Commands on whole texts that source mode has too. */
const IN_SOURCE = new Set(['strong', 'em', 'underline', 'strike', 'highlight', 'code', 'superscript', 'subscript', 'textColor', 'link', 'localImage', 'imagesGather', 'remark', 'proofread'])
const SIZES = [50, 60, 70, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300]

/** What is done with one click; other groups stay open for the next one. */
const ONCE = '.tool-styles button, .tool-colors button, .tool-insert button, .tool-alerts button, .tool-gather button'

/** `act`: what a click does, if that is not the command alone. */
interface Tool { el: HTMLButtonElement; id: string; arg?: unknown; act?: () => void; on?: (s: FormatState) => boolean; can: (s: FormatState) => boolean }

/** A group that the strip shows as one button. */
interface Drawer { handle: HTMLButtonElement; body: HTMLElement }

export class Toolbox {
  form: ToolboxForm = null
  private drawers: Drawer[] = []
  private opened: Drawer | null = null
  private fold: HTMLButtonElement
  private styleName = h('span', { ariaHidden: 'true' })
  private colourSign = h('span', { className: 'tool-ink', ariaHidden: 'true' }, 'A')
  private tools: Tool[] = []
  private frame = 0
  private slider: HTMLInputElement
  private width = h('output', { htmlFor: 'image-width' })
  private hint = h('p', { className: 'tool-hint' })
  private ownSize: HTMLButtonElement
  private size = h('output')
  private custom: HTMLInputElement
  /** Gives the colour that was mixed last once more. */
  private again: HTMLButtonElement
  private smaller: HTMLButtonElement
  private larger: HTMLButtonElement
  private dragging = false
  private pictures: HTMLElement
  private picture: HTMLElement
  private tables: HTMLElement
  private alerts: HTMLElement
  /** The words for the picture, and which one they are for while they are typed. */
  private words: HTMLInputElement
  private wordsFor: string | null = null
  private onPaper: HTMLButtonElement
  private sizeNow = 100

  constructor(private el: HTMLElement, private host: ToolboxHost) {
    el.setAttribute('aria-label', tr('工具箱', 'Toolbox'))
    // The text keeps its selection and the caret while buttons are clicked.
    el.addEventListener('mousedown', (e) => { if (!(e.target as HTMLElement).closest('input')) e.preventDefault() })
    el.addEventListener('keydown', (e) => this.onKey(e))
    el.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest(ONCE)) this.shut() })
    el.addEventListener('focusin', (e) => { if (this.opened && !this.isOpened(e.target)) this.shut() })
    window.addEventListener('pointerdown', (e) => { if (this.opened && !this.isOpened(e.target)) this.shut() }, true)
    window.addEventListener('keydown', (e) => {
      if (!this.opened || el.contains(e.target as Node) || ['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return
      this.shut()
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation() }
    }, true)
    window.addEventListener('resize', () => this.shut())

    const text = (s: FormatState) => s.text
    const single = (s: FormatState) => s.single
    const letter = (id: string, label: string, sign: string) => this.tool(id, label, h('span', { className: `tool-${id}`, ariaHidden: 'true' }, sign), { on: (s) => s.on.has(id), can: text })
    const pic = (id: string, label: string, o: Partial<Tool> = {}, name = id) => this.tool(id, label, icon(name), { on: (s) => s.on.has(id), can: text, ...o })
    const align = (value: string, label: string) => pic('align', label, { arg: value, on: (s) => s.align === value }, `align-${value}`)
    const wide = (id: string, label: string, name = id, o: Partial<Tool> = {}) => this.tool(id, label, [icon(name), h('span', null, label)], { can: () => true, ...o })
    // In other source a code block has no place; in one of its own kind the button turns it back into text.
    const source = (id: string) => ({ on: (s: FormatState) => s.block === id, can: (s: FormatState) => s.block === id || s.block !== null && !/^(?:code|math)Block$/.test(s.block) })

    this.custom = h('input', { type: 'color', value: '#d0402b', title: tr('其他颜色', 'Another colour'), ariaLabel: tr('其他颜色', 'Another colour') })
    // The click that closes the palette also moves the selection, and only then `change` comes. The field has lost the focus before that.
    let picked: string | null = null
    const apply = () => {
      if (!picked) return
      localStorage.setItem(LAST_COLOUR, picked)
      host.run('textColor', picked)
      picked = null
    }
    this.custom.oninput = () => { picked = this.custom.value }
    this.custom.onblur = apply
    this.custom.onchange = () => { apply(); this.shut(); host.focusEditor() }
    this.again = this.tool('textColor', tr('上次调的颜色', 'The last colour you mixed'), h('span', { className: 'tool-color', ariaHidden: 'true' }), { arg: '', act: () => host.run('textColor', this.again.dataset.arg), on: (s) => plainColour(s.color) === this.again.dataset.arg, can: text })
    const none = this.tool('textColor', tr('默认颜色', 'Default colour'), h('span', { className: 'tool-nocolor', ariaHidden: 'true' }), { arg: null, on: (s) => !s.color, can: text })
    const colors = textColors().map(({ value, label }) => {
      const dot = h('span', { className: 'tool-color', ariaHidden: 'true' })
      dot.style.background = value
      return this.tool('textColor', label, dot, { arg: value, on: (s) => plainColour(s.color) === value, can: text })
    })

    this.slider = h('input', { type: 'range', id: 'image-width', min: 5, max: 100, step: 1 })
    // Focus goes back to the text after dragging, but stays while the arrow keys are used.
    let cancelled = false
    const finish = () => { this.dragging = cancelled = false; host.endPreview(); this.readWidth(); host.focusEditor() }
    this.slider.onpointerdown = () => { this.dragging = true; cancelled = false }
    // Let go where it was taken, it reports no change.
    window.addEventListener('pointerup', () => { if (this.dragging) setTimeout(() => { if (this.dragging) finish() }) })
    this.slider.onpointercancel = finish
    this.slider.onfocus = () => this.readWidth()
    this.slider.oninput = () => { if (cancelled) { this.readWidth(); return } this.showWidth(Number(this.slider.value)); host.previewWidth(Number(this.slider.value)) }
    this.slider.onchange = () => {
      if (cancelled) return
      host.setWidth(Number(this.slider.value), !this.dragging)
      if (this.dragging) { this.dragging = false; host.focusEditor() } else this.slider.focus()
    }
    this.slider.onkeydown = (e) => { if (e.key === 'Escape' && this.dragging) { e.stopPropagation(); cancelled = true; host.endPreview(); this.readWidth() } }
    this.ownSize = h('button', { type: 'button', onclick: () => host.run('imageWidth', 0) }, tr('原始大小', 'Original size'))
    this.words = h('input', { type: 'text', id: 'image-words', spellcheck: false, autocomplete: 'off', placeholder: tr('写在图片下方', 'Shown below it') })
    this.words.oninput = () => { this.wordsFor ??= host.words()?.href ?? null }
    this.words.onchange = () => this.finishWords()
    // Before the click moves the caret to another picture.
    window.addEventListener('pointerdown', (e) => { if (e.target !== this.words) this.finishWords() }, true)
    this.onPaper = h('button', { type: 'button', data: { id: 'imageOnPaper' }, title: tr('白底的图去掉白底，和页面融在一起', 'A white ground gives way to the paper of the page'), onclick: () => host.run('imageOnPaper') }, tr('融入纸面', 'On paper'))
    this.pictures = h('div', { className: 'tool-picture' }, h('div', { className: 'tool-words' }, h('label', { htmlFor: 'image-words' }, tr('说明', 'Caption')), this.words), h('div', { className: 'tool-slider' }, h('label', { htmlFor: 'image-width' }, tr('宽度', 'Width')), this.slider, this.width),
      h('div', { className: 'tool-links' }, this.ownSize, this.onPaper, h('button', { type: 'button', onclick: () => host.run('imageReveal') }, tr('打开位置', 'Show file'))))
    const inTable = (id: string, label: string) => this.tool(id, label, label, { can: (s) => s.inTable })
    this.tables = this.drawer(tr('表格', 'Table'), icon('table'), this.group(tr('表格', 'Table'), 'tool-pairs',
      inTable('tableRowAbove', tr('上方加行', 'Row above')), inTable('tableRowBelow', tr('下方加行', 'Row below')), inTable('tableColBefore', tr('左侧加列', 'Column before')), inTable('tableColAfter', tr('右侧加列', 'Column after')),
      inTable('tableDeleteRow', tr('删除行', 'Delete row')), inTable('tableDeleteCol', tr('删除列', 'Delete column'))))

    this.alerts = this.drawer(tr('提示框的种类', 'Kind of box'), icon('alert'), this.group(tr('提示框', 'Box'), 'tool-grid tool-alerts', ...ALERTS().map(([kind, label]) => {
      const name = h('span', null, label)
      name.style.setProperty('--kind', `var(--alert-${kind})`)
      // The command makes a plain quote of a box of the same kind.
      return this.tool('alert', label, name, { arg: kind, act: () => { if (host.state()?.alert !== kind) host.run('alert', kind) }, on: (s) => s.alert === kind, can: (s) => s.alert !== null })
    })))

    // About the whole document, whatever is at the caret.
    const gather = this.tool('imagesGather', tr('全部移到本文档的文件夹', 'Move all to its own folder'), tr('全部移到本文档的文件夹', 'Move all to its own folder'), { can: () => host.canGather() })
    gather.title = tr('把文中放在别处的图片和波形文件，都收进以文档命名的文件夹。先问过才动', 'Brings the images and waveforms of this document that lie elsewhere into the folder called after it. Asks first')

    const step = (by: -1 | 1, label: string, sign: string) => h('button', { type: 'button', ariaLabel: label, title: label, onclick: () => this.stepSize(by) }, sign)
    this.smaller = step(-1, tr('减小字号', 'Smaller text'), '−')
    this.larger = step(1, tr('增大字号', 'Larger text'), '+')
    this.fold = h('button', { type: 'button', className: 'tool-fold', onclick: () => host.fold() })
    el.append(
      h('header', null, h('h2', null, tr('工具箱', 'Toolbox')), this.fold),
      h('div', { className: 'tool-scroll', onscroll: () => this.shut() },
        this.drawer(tr('段落样式', 'Style'), this.styleName, this.group(tr('段落样式', 'Style'), 'tool-styles', ...['paragraph', 'heading1', 'heading2', 'heading3', 'heading4', 'heading5', 'heading6'].map((id, i) =>
          this.tool(id, i ? tr(`${'一二三四五六'[i - 1]}级标题`, `Heading ${i}`) : tr('正文', 'Body text'), i ? `H${i}` : tr('正文', 'Body'), { on: (s) => s.block === id, can: (s) => s.text && !s.inTable })))),
        this.group(tr('文字', 'Text'), 'tool-grid',
          letter('strong', tr('加粗', 'Bold'), 'B'), letter('em', tr('斜体', 'Italic'), 'I'), letter('underline', tr('下划线', 'Underline'), 'U'), letter('strike', tr('删除线', 'Strikethrough'), 'S'), letter('highlight', tr('高亮', 'Highlight'), tr('亮', 'ab')),
          this.tool('superscript', tr('上标', 'Superscript'), h('span', { ariaHidden: 'true' }, 'x', h('sup', null, '2')), { on: (s) => s.on.has('superscript'), can: text }),
          this.tool('subscript', tr('下标', 'Subscript'), h('span', { ariaHidden: 'true' }, 'x', h('sub', null, '2')), { on: (s) => s.on.has('subscript'), can: text }),
          pic('code', tr('代码', 'Code'), {}, 'source'), pic('inlineMath', tr('公式', 'Formula'), {}, 'formula'), pic('clearFormat', tr('清除样式', 'Clear formatting'), { on: undefined }, 'clear')),
        this.drawer(tr('颜色与字号', 'Colour and size'), this.colourSign,
          this.group(tr('颜色', 'Colour'), 'tool-colors', none, ...colors, this.again, h('label', { className: 'tool-custom' }, this.custom)),
          h('div', { className: 'tool-size', role: 'group', ariaLabel: tr('字号', 'Text size') }, h('span', null, tr('字号', 'Size')), this.smaller, this.size, this.larger)),
        this.group(tr('段落', 'Paragraph'), 'tool-grid',
          align('left', tr('靠左', 'Align left')), align('center', tr('居中', 'Centre')), align('right', tr('靠右', 'Align right')), pic('outdent', tr('减少缩进', 'Outdent'), { on: undefined, can: inList }), pic('indent', tr('增加缩进', 'Indent'), { on: undefined, can: inList }),
          pic('bulletList', tr('无序列表', 'Bulleted list'), { can: outsideTable }), pic('orderedList', tr('有序列表', 'Numbered list'), { can: outsideTable }), pic('taskList', tr('任务列表', 'Task list'), { can: outsideTable }), 
          pic('quote', tr('引用', 'Quote'), { can: outsideTable, on: (s) => s.on.has('quote') && !s.alert, act: () => { const kind = host.state()?.alert; if (kind) host.run('alert', kind); else host.run('quote') } }),
          pic('alert', tr('提示框', 'Box'), { arg: undefined, can: outsideTable, on: (s) => s.alert !== null, act: () => (host.state()?.alert ? host.run('quote') : host.run('alert', 'note')) })),
        this.alerts,
        this.group(tr('审阅', 'Review'), 'tool-pairs', wide('remark', tr('批注', 'Note'), 'remark', { can: text }), wide('proofread', tr('校对', 'Proofread'), 'proof')),
        this.picture = this.drawer(tr('图片', 'Picture'), icon('image'), h('section', { className: 'tool-group' }, h('h3', null, tr('图片', 'Picture')), this.hint, this.pictures, h('div', { className: 'tool-links tool-gather' }, gather))),
        this.drawer(tr('插入', 'Insert'), icon('plus'), this.group(tr('插入', 'Insert'), 'tool-pairs tool-insert',
          wide('link', tr('链接', 'Link'), 'link', { can: single }), wide('localImage', tr('图片', 'Picture'), 'image'), wide('table', tr('表格', 'Table')), wide('codeBlock', tr('代码块', 'Code block'), 'codeBlock', source('codeBlock')), wide('mathBlock', tr('公式块', 'Formula'), 'formula', source('mathBlock')), wide('diagram', tr('时序图', 'Timing'), 'wave', { arg: 'wave' }), wide('importVcd', tr('导入波形', 'Waveforms'), 'vcd'), wide('footnote', tr('脚注', 'Footnote'), 'footnote', { can: single }), wide('docLink', tr('文档链接', 'Document'), 'docLink', { can: single }), wide('formulaRef', tr('引用公式', 'Formula no.'), 'formulaRef', { can: single }), wide('hr', tr('分割线', 'Divider')), wide('toc', tr('目录', 'Contents')))),
        this.tables))
    // They come and go with the caret; at the end of the strip they push nothing aside.
    for (const late of [this.alerts, this.tables]) late.classList.add('late')
    this.show(null)
  }

  /** Shows all of it, the strip or nothing. */
  show(form: ToolboxForm): void {
    this.shut()
    this.form = form
    this.el.hidden = !form
    this.el.classList.toggle('strip', form === 'strip')
    const label = form === 'strip' ? tr('展开工具箱', 'Open the toolbox') : tr('收成一列', 'Fold up to a strip')
    this.fold.title = label
    this.fold.ariaLabel = label
    this.fold.replaceChildren(icon(form === 'strip' ? 'unfold' : 'fold'))
    this.update()
  }

  /** While nothing can be changed, nothing here can be pressed. */
  rest(on: boolean): void {
    this.shut()
    this.el.querySelector<HTMLElement>('.tool-scroll')!.inert = on
  }

  /** Puts a group behind a button, which only the strip shows. */
  private drawer(label: string, sign: HTMLElement, ...content: HTMLElement[]): HTMLElement {
    const body = h('div', { className: 'tool-body' }, ...content)
    const handle = h('button', { type: 'button', className: 'tool-handle', title: label, ariaLabel: label, ariaHasPopup: 'true', ariaExpanded: 'false' }, sign)
    const drawer = { handle, body }
    // A click by key leads into the group; one with the mouse leaves the caret where it is.
    handle.onclick = (e) => { if (this.opened === drawer) this.shut(); else { this.open(drawer); if (!e.detail) body.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled)')?.focus() } }
    this.drawers.push(drawer)
    return h('div', { className: 'tool-drawer' }, handle, body)
  }
  private isOpened(target: EventTarget | null): boolean { return !!this.opened && (this.opened.body.contains(target as Node) || this.opened.handle.contains(target as Node)) }
  private open(drawer: Drawer): void {
    this.shut()
    this.opened = drawer
    const { handle, body } = drawer
    handle.ariaExpanded = 'true'
    body.classList.add('open')
    body.style.right = `${window.innerWidth - this.el.getBoundingClientRect().left + 6}px`
    body.style.top = `${Math.max(6, Math.min(handle.getBoundingClientRect().top, window.innerHeight - body.offsetHeight - 6))}px`
  }
  private shut(): void {
    if (!this.opened) return
    const { handle, body } = this.opened
    this.opened = null
    // A colour that was mixed is applied when its field loses the focus, which must be while the selection is still there.
    if (document.activeElement === this.custom) this.custom.blur()
    handle.ariaExpanded = 'false'
    body.classList.remove('open')
  }

  private key(id: string): string { const k = this.host.keys[id]; return k ? ` (${k})` : '' }

  private tool(id: string, label: string, content: Node | string | (Node | string)[], o: Partial<Tool>): HTMLButtonElement {
    const el = h('button', { type: 'button', ariaLabel: label, title: label + this.key(id), data: { id, ...(typeof o.arg === 'string' ? { arg: o.arg } : {}) }, onclick: o.act ?? (() => this.host.run(id, o.arg)) }, ...[content].flat())
    this.tools.push({ el, id, arg: o.arg, on: o.on, can: o.can! })
    return el
  }

  private group(title: string, className: string, ...children: HTMLElement[]): HTMLElement {
    const id = `tools-${this.tools.length}`
    return h('section', { className: 'tool-group' }, h('h3', { id }, title), h('div', { className, role: 'toolbar', 'aria-labelledby': id }, ...children))
  }

  /** In a group the arrow keys lead from button to button; Tab leads to the next group. */
  private onKey(e: KeyboardEvent): void {
    if (e.target === this.words) {
      if (e.isComposing || e.key !== 'Enter' && e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Enter') this.finishWords()
      else { this.wordsFor = null; this.readWords() }
      this.host.focusEditor()
      return
    }
    if (e.key === 'Escape') { e.stopPropagation(); this.shut(); this.host.focusEditor(); return }
    // No letter means anything here, so it is meant for the text.
    if ((e.key.length === 1 && e.key !== ' ' || e.key === 'Process') && !e.ctrlKey && !e.metaKey && !e.altKey) { this.shut(); this.host.focusEditor(); return }
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    const group = (e.target as HTMLElement).closest('[role=toolbar]')
    if (!by || !group || !(e.target as HTMLElement).matches('button')) return
    e.preventDefault()
    const all = [...group.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')].filter((b) => b.checkVisibility())
    const next = all[(all.indexOf(e.target as HTMLButtonElement) + by + all.length) % all.length]
    for (const b of all) b.tabIndex = b === next ? 0 : -1
    next.focus()
  }

  private nextSize(by: -1 | 1): number | undefined { return by > 0 ? SIZES.find((x) => x > this.sizeNow) : SIZES.findLast((x) => x < this.sizeNow) }
  private stepSize(by: -1 | 1): void {
    const next = this.nextSize(by)
    if (next) this.host.run('textSize', next === 100 ? null : `${next}%`)
  }

  private readWidth(): void {
    const width = this.host.imageWidth()
    // For a moment after a change the picture is not there yet; a slider that is switched off would lose the focus.
    if (width === null && document.activeElement === this.slider) return
    this.slider.disabled = width === null
    if (width !== null) { this.slider.value = String(width); this.showWidth(width) } else this.width.textContent = ''
  }

  /** Puts what was typed about the picture into the text. */
  finishWords(): void {
    if (this.wordsFor === null) return
    const href = this.wordsFor
    this.wordsFor = null
    this.host.describe(href, this.words.value.trim())
  }
  private readWords(): void {
    if (this.wordsFor !== null) return
    const text = this.host.words()?.text ?? ''
    if (this.words.value !== text) this.words.value = text
  }

  private showWidth(percent: number): void { this.width.textContent = `${percent}%` }

  /** A size from the text in percent of the text around it. */
  private percentOf(size: string | null): number {
    const [, number, unit] = /^([\d.]+)(%|em|px|pt)$/.exec(size?.trim() ?? '') ?? []
    return number ? Math.round(Number(number) * (unit === '%' ? 1 : unit === 'em' ? 100 : 100 * (unit === 'pt' ? 4 / 3 : 1) / this.host.textSize())) : 100
  }

  /** Shows what holds at the caret, once for all changes of a frame. */
  updateSoon(): void { if (!this.el.hidden) this.frame ||= requestAnimationFrame(() => { this.frame = 0; this.update() }) }

  update(): void {
    if (this.el.hidden) return
    const s = this.host.state()
    const last = localStorage.getItem(LAST_COLOUR)
    this.again.hidden = !last
    if (last && this.again.dataset.arg !== last) { this.again.dataset.arg = last; (this.again.firstChild as HTMLElement).style.background = last }
    for (const t of this.tools) {
      const off = s ? !t.can(s) : !IN_SOURCE.has(t.id)
      if (t.el.disabled !== off) t.el.disabled = off
      if (!t.on) continue
      const on = String(!!s && !off && t.on(s))
      if (t.el.ariaPressed !== on) t.el.ariaPressed = on
    }
    for (const g of this.el.querySelectorAll('[role=toolbar]')) {
      const all = [...g.querySelectorAll<HTMLButtonElement>('button')]
      const stop = all.find((b) => b.tabIndex === 0 && !b.disabled && b === document.activeElement) ?? all.find((b) => !b.disabled)
      for (const b of all) { const at = b === stop ? 0 : -1; if (b.tabIndex !== at) b.tabIndex = at }
    }
    this.custom.disabled = !!s && !s.text
    const own = s?.color ? plainColour(s.color) : null
    const mixed = !!own && !textColors().some((c) => c.value === own)
    if (mixed && document.activeElement !== this.custom) this.custom.value = own
    this.custom.parentElement!.classList.toggle('on', mixed && own !== this.again.dataset.arg)
    this.sizeNow = this.percentOf(s?.size ?? null)
    setText(this.size, !s?.size ? tr('默认', 'Default') : /%$/.test(s.size) ? `${this.sizeNow}%` : s.size)
    this.smaller.disabled = !s?.text || !this.nextSize(-1)
    this.larger.disabled = !s?.text || !this.nextSize(1)

    const picture = !!s?.image
    // The caret has left the picture that this was open for.
    if (!picture && !this.pictures.hidden && this.opened && this.picture.contains(this.opened.body)) this.shut()
    this.pictures.hidden = !picture
    this.hint.hidden = picture
    setText(this.hint, s ? tr('点一下图片，这里就能调整它。', 'Click a picture to change it here.') : tr('源代码模式下不能在这里调图片。', 'Pictures cannot be changed here in source mode.'))
    if (picture && !this.dragging) this.readWidth()
    if (picture) {
      this.readWords()
      const on = this.host.onPaper()
      this.onPaper.disabled = on === null
      this.onPaper.ariaPressed = String(!!on)
    }
    this.ownSize.disabled = !s?.image?.sized
    this.tables.hidden = !s?.inTable
    this.alerts.hidden = !s?.alert
    setText(this.styleName, /^heading/.test(s?.block ?? '') ? `H${s!.block!.slice(7)}` : tr('正文', 'Body'))
    const ink = own ?? ''
    if (this.colourSign.dataset.ink !== ink) { this.colourSign.dataset.ink = ink; this.colourSign.style.borderColor = ink }
    if (this.form !== 'strip') return
    for (const d of this.drawers) {
      const off = !d.body.querySelector('button:not(:disabled), input:not(:disabled)')
      if (d.handle.disabled !== off) d.handle.disabled = off
    }
    // What is no longer about the text at the caret goes.
    if (this.opened && (this.opened.handle.disabled || !this.opened.handle.checkVisibility())) this.shut()
  }
}

/** Putting the same text there again would cost a new layout. */
const setText = (el: HTMLElement, text: string) => { if (el.textContent !== text) el.textContent = text }

const ALERTS = (): [string, string][] => [['note', tr('备注', 'Note')], ['tip', tr('提示', 'Tip')], ['important', tr('重要', 'Important')], ['warning', tr('警告', 'Warning')], ['caution', tr('注意', 'Caution')]]
const inList = (s: FormatState) => ['bulletList', 'orderedList', 'taskList'].some((id) => s.on.has(id))
const outsideTable = (s: FormatState) => s.text && !s.inTable

const LAST_COLOUR = 'last-colour'
let brush: CanvasRenderingContext2D | null = null
/** A colour from the text as `#rrggbb`: `blue`, `#00f` and `rgb(0, 0, 255)` are one. */
function plainColour(color: string | null): string | null {
  if (!color) return null
  brush ??= document.createElement('canvas').getContext('2d')!
  brush.fillStyle = '#010203'
  brush.fillStyle = color
  const read = String(brush.fillStyle)
  return /^#[0-9a-f]{6}$/.test(read) && read !== '#010203' ? read : null
}
