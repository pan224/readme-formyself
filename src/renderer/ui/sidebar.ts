/** Sidebar: file tree, article list, outline and folder search. */
import type { FileEntry, FileSummary, LinkHit, LinkTarget, PopupItem, SearchHit, Settings } from '../../shared/types'
import { basename, dirname, isInside } from '../editor/paths'
import type { DocLink } from '../editor/doc-links'
import type { Heading } from '../editor/headings'
import { renderMath } from '../editor/render'
import { byChapter, kindName, type Thing, type ThingKind } from '../editor/things'
import { tr } from '../../shared/i18n'
import { chaptersOf, headingFor, readable } from '../../shared/outline'
import { debounce, h, icon, toast } from './dom'
import { enterRows, keepingRow, walkRows } from './rows'

export interface SidebarHost {
  settings(): Settings
  setSettings(p: Partial<Settings>): void
  /** With `temp`, by a mere click: the next one takes its place. */
  open(path: string, opts?: { newWindow?: boolean; line?: number; link?: { source: string; at: number }; temp?: boolean }): void
  current(): string | null
  /** Goes to a heading, by its index in the outline. */
  jump(index: number): void
  /** The pictures, tables, formulas and open tasks of the document. */
  things(): Thing[]
  /** Goes to one of them, by its index. */
  showThing(index: number): void
  /** The links that may lead to other documents. */
  links(): DocLink[]
  /** Goes to one of them, by its index. */
  showLink(index: number): void
  /** Opens what an address in the document leads to. */
  follow(address: string): void
  /** The list of the proofreading, and whether it is in view now. */
  proof: { el: HTMLElement; setOpen(open: boolean): void; focus(): void }
  /** Where the page gets a picture from. */
  src(address: string): string
  /** The user chose this folder. */
  setFolder(path: string): void
  /** Does something with files while no document is being saved. */
  still<T>(work: () => Promise<T>): Promise<T>
  /** The open file, or a folder containing it, was renamed or moved here. */
  moved(from: string, to: string): void
  /** Shows the earlier versions of a file. */
  history(path: string): void
  /** Links that lead to what has moved can follow it. */
  mendLinks(from: string, to: string): void
  /** The user has deleted this file or folder. */
  trashed(path: string): void
  focusEditor(): void
}

const NATURAL = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const BY_NAME = new Intl.Collator(undefined, { sensitivity: 'base' })

/** What the outline can list instead of headings. */
type Kind = 'heading' | ThingKind
const KINDS: [Kind, string, string][] = [
  ['heading', tr('标题', 'Headings'), tr('标题', 'Headings')],
  ['figure', tr('图', 'Figures'), tr('图片和图表', 'Pictures and diagrams')],
  ['table', tr('表', 'Tables'), tr('表格', 'Tables')],
  ['formula', tr('公式', 'Math'), tr('公式', 'Formulas')],
  ['task', tr('待办', 'To do'), tr('没有打勾的待办', 'Tasks that are not done')]
]

export class Sidebar {
  folder: string | null = null
  private mode: 'files' | 'outline' | 'search' | 'proof' = 'files'
  private expanded = new Set<string>()
  /** The same for the folders shown before: the tabs of a window may lie in different ones. */
  private expandedIn = new Map<string, Set<string>>()
  /** What was read from the disk, kept until something changes there. */
  private levels = new Map<string, { read: Promise<FileEntry[]>; order: string; sorted: FileEntry[] }>()
  /** Files were written since the levels were read: the times in them are of before. */
  private oldTimes = false
  private files: Promise<FileSummary[]> | null = null
  /** Rows made before, by path. Making thousands anew takes longer than looking them up. */
  private rows = new Map<string, { key: string; el: HTMLElement }>()
  /** What the panel shows, and for the views it does not show, what it will show again at once. */
  private shown: { view: string; nodes: HTMLElement[] } = { view: '', nodes: [] }
  private left = new Map<string, { nodes: HTMLElement[]; top: number }>()
  private reading: Promise<void> | null = null
  private readAgain: Promise<void> | null = null
  private collapsed = new Set<string>()
  private headings: Heading[] = []
  private activeHeading = -1
  private things: Thing[] = []
  private kind: Kind = 'heading'
  private kinds = h('div', { className: 'outline-kinds', hidden: true })
  /** Formulas are drawn when their row comes into view. */
  private drawing = new IntersectionObserver((all) => { for (const x of all) if (x.isIntersecting) { this.drawing.unobserve(x.target); this.drawFormula(x.target as HTMLElement) } }, { rootMargin: '200px' })
  private body = h('div', { className: 'sidebar-content', id: 'sidebar-content' })
  private search: { input: HTMLInputElement; flags: { caseSensitive: boolean; wholeWord: boolean; regexp: boolean }; results: HTMLElement }
  private drawId = 0
  /** Path of the open file as of this drawing, and the same in lower case. */
  private open = ['', '']
  private searchId = 0
  /** Below the outline: the places that link to this document, or those in it that link to others. */
  private links = h('details', { className: 'sidebar-links', hidden: true })
  private linksId = 0
  private linksOf: string | null = null
  private linksIn: LinkHit[] = []
  private linksOut: (DocLink & { index: number; to: LinkTarget; chapters: string[] })[] = []
  private side: 'in' | 'out' = localStorage.getItem('sidebar-links-side') === 'out' ? 'out' : 'in'
  /** Where the addresses in the document lead, as far as that has been asked. */
  private targets = new Map<string, LinkTarget | null>()
  private targetsOf: string | null = null
  private stale = false
  private tabs: Record<'files' | 'outline' | 'proof', HTMLElement>
  private foot: HTMLElement

  constructor(root: HTMLElement, private host: SidebarHost) {
    const tab = (m: 'files' | 'outline' | 'proof', label: string) => h('button', { className: 'sidebar-tab', onclick: () => this.show(m) }, label)
    this.tabs = { files: tab('files', tr('文件', 'Files')), outline: tab('outline', tr('大纲', 'Outline')), proof: tab('proof', tr('校对', 'Proof')) }
    this.foot = h('div', { className: 'sidebar-footer' })
    const flags = { caseSensitive: false, wholeWord: false, regexp: false }
    const flag = (id: keyof typeof flags, text: string, title: string) => h('button', {
      className: 'find-flag', title, onclick: (e: Event) => { flags[id] = !flags[id]; (e.currentTarget as HTMLElement).classList.toggle('on', flags[id]); void this.runSearch() }
    }, text)
    const input = h('input', { type: 'text', placeholder: tr('在文件夹中查找', 'Find in folder'), spellcheck: false, oninput: debounce(() => void this.runSearch(), 250), onkeydown: (e: KeyboardEvent) => { if (e.key === 'Escape') { this.show('files'); this.host.focusEditor() } } })
    this.search = { input, flags, results: h('div', { className: 'search-results' }) }
    this.searchBox = h('div', { className: 'search-box' }, h('div', { className: 'search-input' }, input, flag('caseSensitive', 'Aa', tr('区分大小写', 'Match Case')), flag('wholeWord', 'W', tr('全字匹配', 'Whole Word')), flag('regexp', '.*', tr('正则表达式', 'Regular Expression'))), this.search.results)
    root.append(
      h('div', { className: 'sidebar-tabs' }, this.tabs.files, this.tabs.outline, this.tabs.proof,
        h('button', { className: 'sidebar-search-btn', title: tr('在文件夹中搜索 (Ctrl+Shift+F)', 'Search in folder (Ctrl+Shift+F)'), onclick: () => this.show(this.mode === 'search' ? 'files' : 'search') }, icon('search'))),
      this.kinds, this.body, this.links, this.foot, h('div', { className: 'sidebar-resizer', onmousedown: (e: MouseEvent) => this.resize(e, root) }))
    this.body.addEventListener('contextmenu', (e) => { if (e.target === this.body && this.mode === 'files') void this.menu(null) })
    this.body.addEventListener('dragover', (e) => { if (this.mode === 'files' && this.folder) e.preventDefault() })
    this.body.addEventListener('drop', (e) => { if (this.mode === 'files' && this.folder) void this.dropOn(e, this.folder) })
    walkRows(this.body, () => this.host.focusEditor(), (row) => {
      if (row.classList.contains('is-dir')) { this.toggle(row.dataset.path!); return true }
      const caret = row.querySelector<HTMLElement>('.file-caret:has(.icon)')
      caret?.click()
      return !!caret
    })
    walkRows(this.links, () => this.host.focusEditor(), () => false)
    this.links.open = localStorage.getItem('sidebar-links') !== 'closed'
    this.links.addEventListener('toggle', () => localStorage.setItem('sidebar-links', this.links.open ? 'open' : 'closed'))
    this.mode = host.settings().sidebarMode
    const width = localStorage.getItem('sidebar-width')
    if (width) root.style.width = width
  }
  private searchBox: HTMLElement

  private resize(e: MouseEvent, root: HTMLElement): void {
    e.preventDefault()
    const move = (ev: MouseEvent) => { root.style.width = `${Math.max(180, Math.min(520, ev.clientX - root.getBoundingClientRect().left))}px` }
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      if (root.style.width) localStorage.setItem('sidebar-width', root.style.width)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  show(mode: 'files' | 'outline' | 'search' | 'proof'): void {
    // Who asks for what is there already wants to go into it.
    const { sidebarVisible, fileView } = this.host.settings()
    const again = sidebarVisible && mode === this.mode && this.shown.view === (mode === 'files' ? fileView : mode === 'outline' ? this.outlineView : mode) && !this.body.parentElement!.contains(document.activeElement)
    if (again && mode === 'proof') { this.host.proof.focus(); return }
    if (again && mode !== 'search' && enterRows(this.body)) return
    this.mode = mode
    if (mode === 'files' || mode === 'outline') this.host.setSettings({ sidebarMode: mode, sidebarVisible: true })
    else this.host.setSettings({ sidebarVisible: true })
    void this.draw()
    if (mode === 'search') { this.search.input.focus(); this.search.input.select() }
  }

  setFolder(path: string | null): void {
    if (path === this.folder) return
    if (this.folder) this.expandedIn.set(this.folder, this.expanded)
    this.expanded = (path && this.expandedIn.get(path)) || new Set()
    this.folder = path
    this.forget()
    this.rows.clear()
    this.left.clear()
    window.cinnabar.watchFolder(path)
    if (path) this.expandTo(this.host.current())
    void this.draw()
  }

  private expandTo(path: string | null): void {
    if (!path || !this.folder || !isInside(path, this.folder)) return
    for (let d = dirname(path); d.length > this.folder.length; d = dirname(d)) this.expanded.add(d)
  }
  reveal(path: string): void {
    if (!this.folder || !isInside(path, this.folder)) this.setFolder(dirname(path))
    this.expandTo(path)
    this.host.setSettings({ fileView: 'tree' })
    this.show('files')
    void this.draw().then(() => this.body.querySelector('.active')?.scrollIntoView({ block: 'center' }))
  }
  private forget(): void { this.levels.clear(); this.files = null; this.oldTimes = false }
  /** Files in the folder were written, but none came or went. The tree shows only names, so it stays as it is. */
  written(): void {
    const { fileView, fileSort } = this.host.settings()
    this.targets = new Map()
    this.linksSoon()
    if (this.reading || this.mode !== 'files' || fileView !== 'tree' || fileSort === 'modified') { void this.refresh(); return }
    this.files = null
    this.oldTimes = true
  }
  /** Reads the folder again. While that is going on, further calls together wait for one more reading. */
  refresh(): Promise<void> {
    if (this.reading) return this.readAgain ??= this.reading.then(() => { this.readAgain = null; return this.refresh() })
    this.forget()
    this.targets = new Map()
    this.linksSoon()
    if (this.mode !== 'files') return Promise.resolve()
    return this.reading = this.draw().finally(() => { this.reading = null })
  }

  setHeadings(h: Heading[]): void {
    const same = h.length === this.headings.length && h.every((x, i) => x.level === this.headings[i].level && x.id === this.headings[i].id && x.text === this.headings[i].text)
    this.headings = h
    if (!same) this.left.delete('outline')
    if (this.mode === 'outline' && this.host.settings().sidebarVisible) { this.drawOutline(same); void this.linksChanged() }
  }
  /** What is listed: a document need not have any of what was chosen. */
  private get listed(): Kind { return this.things.some((x) => x.kind === this.kind) ? this.kind : 'heading' }
  private get outlineView(): string { return this.listed === 'heading' ? 'outline' : this.listed }
  setActiveHeading(i: number): void {
    if (i === this.activeHeading) return
    this.activeHeading = i
    if (this.mode !== 'outline' || this.shown.view !== 'outline') return
    this.body.querySelector('.outline-item.active')?.classList.remove('active')
    const el = this.body.querySelector(`.outline-item[data-i="${i}"]`)
    el?.classList.add('active')
    el?.scrollIntoView({ block: 'nearest' })
  }

  async draw(): Promise<void> {
    const s = this.host.settings()
    this.tabs.files.classList.toggle('active', this.mode === 'files')
    this.tabs.outline.classList.toggle('active', this.mode === 'outline')
    this.tabs.proof.classList.toggle('active', this.mode === 'proof')
    // It is there while it is used.
    this.tabs.proof.hidden = this.mode !== 'proof'
    this.host.proof.setOpen(this.mode === 'proof' && s.sidebarVisible)
    this.foot.hidden = this.mode !== 'files' || !this.folder
    if (this.mode !== 'outline') this.kinds.hidden = true
    // Whatever is still being read for an earlier drawing must not replace this one.
    const id = ++this.drawId
    if (this.mode !== 'outline' || this.linksOf !== this.host.current()) this.links.hidden = true
    if (!s.sidebarVisible) return
    if (this.mode === 'search') { this.fill('search', [this.searchBox]); return }
    if (this.mode === 'proof') { this.fill('proof', [this.host.proof.el]); return }
    if (this.mode === 'outline') { this.drawOutline(); if (this.links.hidden) this.linksSoon(); return }
    if (!this.folder) {
      this.fill('none', [h('div', { className: 'sidebar-empty' }, h('p', null, tr('没有打开的文件夹', 'No folder open')),
        h('button', { onclick: async () => { const p = await window.cinnabar.chooseFolder(); if (p) this.host.setFolder(p) } }, tr('打开文件夹…', 'Open Folder…')))])
      return
    }
    // Redrawing would remove the field a name is being typed into; the drawing follows when that is done.
    if (this.body.querySelector('.file-rename')) { this.stale = true; return }
    const view = s.fileView
    this.drawFoot(s)
    // A large folder takes a while: meanwhile the panel shows what it had, or says what it is doing.
    let wait = 0
    if (this.shown.view !== view) {
      const before = this.left.get(view)
      if (before) this.fill(view, before.nodes)
      else wait = window.setTimeout(() => { if (id === this.drawId) this.fill('reading', [h('div', { className: 'sidebar-empty' }, h('p', null, tr('正在读取文件夹…', 'Reading the folder…')))]) }, 120)
    }
    if (this.oldTimes && s.fileSort === 'modified') { this.levels.clear(); this.oldTimes = false }
    const open = this.host.current() ?? ''
    this.open = [open, open.toLowerCase()]
    const content = view === 'tree' ? await this.tree(this.folder, 0) : await this.list(this.folder)
    clearTimeout(wait)
    if (id !== this.drawId || this.body.querySelector('.file-rename')) return
    this.fill(view, content)
  }

  /** Puts a view into the panel, at the place where it was left. */
  private fill(view: string, nodes: HTMLElement[]): void {
    const { body, shown } = this
    const same = shown.view === view
    if (same && nodes.length === shown.nodes.length && nodes.every((x, i) => x === shown.nodes[i])) return
    if (!same && !['', 'none', 'reading'].includes(shown.view)) this.left.set(shown.view, { nodes: shown.nodes, top: body.scrollTop })
    const top = same ? body.scrollTop : this.left.get(view)?.top ?? 0
    this.shown = { view, nodes }
    body.classList.toggle('many', nodes.length > 400)
    keepingRow(body, () => { body.replaceChildren(...nodes); body.scrollTop = top })
  }

  /** The row for a path, the same as last time unless `key`, which says what it shows, is another. */
  private row(path: string, key: string, make: () => HTMLElement): HTMLElement {
    let row = this.rows.get(path)
    if (row?.key !== key) this.rows.set(path, row = { key, el: make() })
    row!.el.classList.toggle('active', path.length === this.open[0].length && path.toLowerCase() === this.open[1])
    return row!.el
  }

  private drawFoot(s: Settings): void {
    this.foot.replaceChildren(
      h('button', { title: tr('新建文件', 'New File'), onclick: () => this.create('newFile', this.folder!) }, icon('plus')),
      h('button', { className: 'sidebar-folder-name', title: this.folder!, onclick: () => void this.folderMenu() }, basename(this.folder!) || this.folder!),
      h('button', { title: s.fileView === 'tree' ? tr('切换到文档列表', 'Switch to Articles') : tr('切换到文件树', 'Switch to File Tree'), onclick: () => { this.host.setSettings({ fileView: s.fileView === 'tree' ? 'list' : 'tree' }); void this.draw() } }, icon(s.fileView === 'tree' ? 'list' : 'tree')),
      h('button', { title: tr('更多', 'More'), onclick: () => void this.sortMenu() }, icon('more')))
  }

  private compare<T extends { name: string; mtime: number; ctime: number }>(a: T, b: T): number {
    const s = this.host.settings()
    const name = (s.fileSort === 'name' ? BY_NAME : NATURAL).compare(a.name, b.name)
    const v = s.fileSort === 'modified' ? a.mtime - b.mtime : s.fileSort === 'created' ? a.ctime - b.ctime : name
    return (s.fileSortDesc ? -1 : 1) * (v || name)
  }

  private async level(dir: string): Promise<FileEntry[]> {
    let l = this.levels.get(dir)
    if (!l) this.levels.set(dir, l = { read: window.cinnabar.readFolder(dir), order: '', sorted: [] })
    const { groupByFolder: group, fileSort, fileSortDesc } = this.host.settings()
    const order = `${group} ${fileSort} ${fileSortDesc}`
    const all = await l.read
    if (l.order !== order) { l.sorted = [...all].sort((a, b) => (group ? Number(b.isDir) - Number(a.isDir) : 0) || this.compare(a, b)); l.order = order }
    return l.sorted
  }

  private async tree(dir: string, depth: number): Promise<HTMLElement[]> {
    const out: HTMLElement[] = []
    for (const e of await this.level(dir)) {
      const open = e.isDir && this.expanded.has(e.path)
      out.push(this.row(e.path, `tree ${depth} ${open} ${e.isDir}`, () => this.treeRow(e, depth, open)))
      if (open) out.push(...await this.tree(e.path, depth + 1))
    }
    if (!out.length && depth === 0) out.push(h('div', { className: 'sidebar-empty' }, h('p', null, tr('此文件夹中没有 Markdown 文件', 'No Markdown files in this folder'))))
    return out
  }

  private treeRow(e: FileEntry, depth: number, open: boolean): HTMLElement {
    const row = h('div', {
      className: `file-node${e.isDir ? ' is-dir' : ''}${open ? ' open' : ''}`,
      style: `padding-left:${10 + depth * 14}px`, title: e.path, draggable: true, data: { path: e.path },
      onclick: (ev: MouseEvent) => { if (e.isDir) this.toggle(e.path); else this.host.open(e.path, { newWindow: ev.ctrlKey, temp: true }) },
      ondblclick: () => { if (!e.isDir) this.host.open(e.path) },
      oncontextmenu: (ev: Event) => { ev.preventDefault(); void this.menu(e) },
      ondragstart: (ev: DragEvent) => { ev.dataTransfer!.setData('application/x-cinnabar-path', e.path); ev.dataTransfer!.setData('text/plain', e.path) }
    }, e.isDir ? h('span', { className: 'file-caret' }, icon('chevron')) : h('span', { className: 'file-caret' }), icon(e.isDir ? 'folder' : 'file'), h('span', { className: 'file-name' }, e.isDir ? e.name : e.name.replace(/\.(md|markdown)$/i, '')))
    if (e.isDir) {
      row.addEventListener('dragover', (ev) => { ev.preventDefault(); ev.stopPropagation(); row.classList.add('drop') })
      row.addEventListener('dragleave', () => row.classList.remove('drop'))
      row.addEventListener('drop', (ev) => { ev.stopPropagation(); row.classList.remove('drop'); void this.dropOn(ev, e.path) })
    }
    return row
  }

  private toggle(path: string): void {
    if (!this.expanded.delete(path)) this.expanded.add(path)
    void this.draw()
  }

  private async list(root: string): Promise<HTMLElement[]> {
    const files = [...await (this.files ??= window.cinnabar.listFiles(root))].sort((a, b) => this.compare(a, b))
    const grouped = this.host.settings().groupByFolder
    const nameOf = (f: FileSummary) => f.name.replace(/\.(md|markdown)$/i, '')
    const item = (f: FileSummary) => this.row(f.path, `list ${grouped} ${f.mtime} ${f.excerpt}`, () => h('div', {
      className: 'article', title: f.path, data: { path: f.path },
      onclick: (e: MouseEvent) => this.host.open(f.path, { newWindow: e.ctrlKey, temp: true }),
      ondblclick: () => this.host.open(f.path),
      oncontextmenu: (e: Event) => { e.preventDefault(); void this.menu({ ...f, isDir: false }) }
    }, h('div', { className: 'article-top' }, h('span', { className: 'article-dir' }, grouped ? '' : f.dir.slice(root.length + 1) || basename(root)), h('span', { className: 'article-time' }, new Date(f.mtime).toLocaleDateString())),
    h('div', { className: 'article-title' }, nameOf(f)), h('div', { className: 'article-text' }, f.excerpt.startsWith(nameOf(f) + ' ') ? f.excerpt.slice(nameOf(f).length + 1) : f.excerpt)))
    if (!grouped) return files.map(item)
    const out: HTMLElement[] = []
    for (const [dir, group] of Map.groupBy(files, (f) => f.dir)) out.push(this.row(dir, 'group', () => h('div', { className: 'article-group' }, dir.slice(root.length + 1) || basename(root))), ...group.map(item))
    return out
  }

  /** `same`: the headings are those that are shown. */
  private drawOutline(same = false): void {
    this.things = this.host.things()
    this.drawKinds()
    if (this.listed !== 'heading') { this.drawThings(this.listed); return }
    if (same && this.shown.view === 'outline') return
    if (!this.headings.length) {
      this.fill('outline', [h('div', { className: 'sidebar-empty' }, h('p', null, tr('文档中没有标题', 'No headings')))])
      return
    }
    const min = Math.min(...this.headings.map((x) => x.level))
    const foldable = this.host.settings().collapsibleOutline
    let hiddenBelow = Infinity
    const rows: HTMLElement[] = []
    this.headings.forEach((x, i) => {
      if (x.level > hiddenBelow) return
      hiddenBelow = Infinity
      const parent = foldable && (this.headings[i + 1]?.level ?? 0) > x.level
      const closed = parent && this.collapsed.has(x.id)
      if (closed) hiddenBelow = x.level
      rows.push(h('div', {
        className: `outline-item outline-h${x.level}${i === this.activeHeading ? ' active' : ''}${closed ? '' : ' open'}`, style: `padding-left:${8 + (x.level - min) * 14}px`, title: x.text, data: { i: String(i) },
        onclick: () => this.host.jump(i)
      }, h('span', {
        className: 'file-caret',
        onclick: (e: Event) => { if (!parent) return; e.stopPropagation(); if (!this.collapsed.delete(x.id)) this.collapsed.add(x.id); this.drawOutline() }
      }, parent && icon('chevron')), h('span', { className: 'file-name' }, x.text || '\u00a0')))
    })
    const back = this.shown.view !== 'outline'
    this.fill('outline', rows)
    if (back) this.body.querySelector('.active')?.scrollIntoView({ block: 'nearest' })
  }

  /** The small tabs, one for each kind of which there is something. */
  private drawKinds(): void {
    this.kinds.hidden = !this.things.length
    const { listed } = this
    const show = (kind: Kind) => { this.kind = kind; this.drawOutline(); this.kinds.querySelector<HTMLElement>('.active')?.focus() }
    const key = KINDS.map(([kind]) => this.things.filter((x) => x.kind === kind).length + (kind === listed ? '*' : '')).join()
    if (this.kinds.dataset.key === key) return
    this.kinds.dataset.key = key
    this.kinds.replaceChildren(...KINDS.flatMap(([kind, label, title]) => {
      const many = this.things.filter((x) => x.kind === kind).length
      return many || kind === 'heading' ? [h('button', { className: kind === listed ? 'active' : '', title, ariaPressed: String(kind === listed), onclick: () => show(kind) }, label, many > 0 && h('small', null, String(many)))] : []
    }))
  }

  private drawThings(kind: ThingKind): void {
    // They say little without the chapter they are from, and it gives them their names: the first figure of this one.
    let last = -1
    const rows: HTMLElement[] = []
    const before = new Map(this.shown.view === kind ? this.shown.nodes.map((x) => [x.dataset.key, x]) : [])
    const row = (id: string, make: () => HTMLElement) => { const el = before.get(id) ?? make(); el.dataset.key = id; rows.push(el) }
    for (const { thing: x, index: i, chapter, nth } of byChapter(this.things, kind, this.headings)) {
      const text = this.headings[chapter]?.text ?? ''
      if (chapter !== last) row(`chapter ${chapter} ${text}`, () => h('div', { className: 'article-group', title: text }, text || '\u00a0'))
      last = chapter
      row(`${kind} ${i} ${nth} ${x.number} ${x.text} ${x.src ?? ''} ${text}`, () => this.thingRow(x, i, nth, text))
    }
    this.fill(kind, rows)
  }
  private thingRow(x: Thing, i: number, nth: number, chapter: string): HTMLElement {
    const text = h('span', { className: 'file-name' }, x.text || (x.kind === 'task' ? tr('（空）', '(empty)') : ''))
    const called = kindName(x.kind) && `${kindName(x.kind)} ${nth}`
    // Beside it the number that it has in the text, if that is another one.
    const other = x.number.replace(/\s/g, '') === called.replace(/\s/g, '') ? '' : x.kind === 'formula' || !x.number ? x.number : tr(`文中${x.number}`, `${x.number} in the text`)
    const name = h('span', { className: 'thing-name' }, h('span', null, called), other && h('span', { className: 'thing-number' }, other))
    const row = (...parts: Parameters<typeof h>[2][]) => h('div', { className: `outline-item thing thing-${x.kind}`, title: [[chapter, called].filter(Boolean).join(' '), x.text, other].filter(Boolean).join('　'), data: { i: String(i) }, onclick: () => this.host.showThing(i) }, ...parts)
    if (x.kind === 'figure') {
      const small = x.src !== undefined && h('img', { loading: 'lazy', src: this.host.src(x.src), alt: '', ondragstart: (e: Event) => e.preventDefault(), onerror: () => small && small.replaceWith(icon('image')) })
      return row(h('span', { className: 'thing-picture' }, small || icon('diagram')), h('span', { className: 'thing-text' }, name, text))
    }
    if (x.kind === 'task') return row(h('span', { className: 'thing-box' }), text)
    if (x.kind === 'table') return row(icon('table'), h('span', { className: 'thing-text' }, name, text))
    const el = row(h('span', { className: 'thing-text' }, name, h('span', { className: 'thing-math' }, text)))
    el.dataset.tex = x.tex
    this.drawing.observe(el)
    return el
  }
  private drawFormula(row: HTMLElement): void {
    const place = row.querySelector<HTMLElement>('.thing-math')!
    const html = renderMath(row.dataset.tex!, false, true)
    // One that cannot be drawn is shown as it is written.
    if (html.includes('md-math-error')) return
    place.innerHTML = html
    const { offsetHeight } = place.firstElementChild as HTMLElement
    if (offsetHeight > 52) place.style.fontSize = `${Math.max(.6, 52 / offsetHeight)}em`
  }

  private linksSoon = debounce(() => void this.drawLinks(), 250, 2000)
  private async drawLinks(): Promise<void> {
    const id = ++this.linksId
    const path = this.host.current()
    if (!path || this.mode !== 'outline' || !this.host.settings().sidebarVisible) return
    const [hits] = await Promise.all([window.cinnabar.linksTo(path, this.folder && isInside(path, this.folder) ? this.folder : dirname(path)), this.readTargets(path)])
    if (id !== this.linksId || path !== this.host.current() || this.mode !== 'outline') return
    this.linksIn = hits
    this.linksOf = path
    this.showLinks()
  }
  /** The text is another one. Before the links from outside are known nothing is shown, or the list would jump. */
  private async linksChanged(): Promise<void> {
    const path = this.host.current()
    if (path && path === this.linksOf && await this.readTargets(path) && path === this.linksOf && path === this.host.current() && this.mode === 'outline') this.showLinks()
  }
  /** Reads the links in the document. Where an address leads is asked only once, until something in the folder changes. Says whether that is known now. */
  private async readTargets(path: string): Promise<boolean> {
    if (path !== this.targetsOf) { this.targets = new Map(); this.targetsOf = path }
    const { targets } = this
    const missing = [...new Set(this.host.links().map((x) => x.address))].filter((x) => !targets.has(x))
    if (missing.length) {
      const found = await window.cinnabar.linkTargets(path, missing)
      missing.forEach((x, i) => targets.set(x, found[i]))
    }
    return targets === this.targets
  }

  private showLinks(): void {
    const { headings, linksIn, targets } = this
    this.linksOut = this.host.links().flatMap((x, index) => {
      const to = targets.get(x.address)
      return to ? [{ ...x, index, to, chapters: chaptersOf(headings, headings.findLastIndex((y) => y.pos < x.pos)) }] : []
    })
    const { linksOut } = this
    this.links.hidden = !linksIn.length && !linksOut.length
    // It follows the text, so mostly nothing is new.
    const side = !linksOut.length ? 'in' : !linksIn.length ? 'out' : this.side
    const key = JSON.stringify([side, linksIn.length, linksOut.length, side === 'in' ? [linksIn, headings.map((x) => x.text)] : linksOut.map(({ pos: _pos, offset: _offset, ...x }) => x)])
    if (key === this.links.dataset.key) return
    this.links.dataset.key = key
    const tab = (which: 'in' | 'out', label: string, count: number, files: number) => count > 0 && h('button', {
      type: 'button', className: which === side ? 'active' : '', ariaPressed: String(which === side),
      title: which === 'in' ? tr(`${files} 篇文档里有 ${count} 处链接到本文`, `${count} in ${files} documents lead to this one`) : tr(`本文有 ${count} 处链接到 ${files} 篇文档`, `${count} in this document lead to ${files} others`),
      onclick: (e: Event) => {
        e.preventDefault()
        this.links.open = which !== side || !this.links.open
        if (which === side) return
        this.side = which
        localStorage.setItem('sidebar-links-side', which)
        this.showLinks()
        this.links.querySelector<HTMLElement>('summary .active')?.focus()
      }
    }, label, h('small', null, String(count)))
    const from = this.byDocument(linksIn, (x) => x.path)
    const to = this.byDocument(linksOut, (x) => x.to.path)
    this.links.replaceChildren(
      h('summary', null, tab('in', tr('链接到本文', 'Links here'), linksIn.length, from.length), tab('out', tr('本文的链接', 'Links from here'), linksOut.length, to.length)),
      ...side === 'in' ? from.flatMap(([path, list]) => [
        this.linkDoc(path, false, { title: path, onclick: (e: MouseEvent) => this.openLink(list[0], e.ctrlKey), ondblclick: () => this.host.open(path) }),
        ...list.map((x, i) => this.linkIn(x, list[i - 1]))
      ]) : to.flatMap(([path, list]) => {
        const lost = list[0].to.there === false
        return [
          this.linkDoc(path, lost, { title: `${path}\n${lost ? tr('没有这个文件', 'There is no such file') : tr('单击打开', 'Click to open')}`, onclick: (e: MouseEvent) => { if (list[0].to.there) this.host.open(path, { newWindow: e.ctrlKey, temp: true }); else this.host.follow(list[0].address) }, ondblclick: () => { if (list[0].to.there) this.host.open(path) } }),
          ...list.map((x, i) => this.linkOut(x, list[i - 1]))
        ]
      }))
  }
  private byDocument<T>(list: T[], of: (x: T) => string): [string, T[]][] {
    return [...Map.groupBy(list, (x) => of(x).toLowerCase()).values()].map((x): [string, T[]] => [of(x[0]), x]).sort(([a], [b]) => NATURAL.compare(basename(a), basename(b)))
  }
  private linkDoc(path: string, lost: boolean, props: Record<string, unknown>): HTMLElement {
    return h('div', { className: 'link-from', ...props }, icon('file'), h('span', { className: 'file-name' }, basename(path).replace(/\.[^.]+$/, '')), lost && h('span', { className: 'link-lost' }, tr('找不到', 'not found')))
  }
  /** A place with a link: below which heading, in which words, and to which part of the other document. */
  private linkRow(x: SearchHit | DocLink, chapters: string[], before: string[] | undefined, part: string | false, props: Record<string, unknown>): HTMLElement {
    return h('div', { className: 'search-hit link-hit', ...props },
      chapters.join() !== before?.join() && h('div', { className: 'link-chapter' }, chapters.length > 1 && h('span', null, chapters.at(-2)!), chapters.length > 1 && '\u00a0›\u00a0', h('span', null, chapters.at(-1) ?? tr('开头', 'Beginning'))),
      h('div', { className: 'link-text' }, ...this.marked(x)), part && h('div', { className: 'link-part' }, part))
  }
  private linkIn(x: LinkHit, before?: LinkHit): HTMLElement {
    const to = x.heading && (headingFor(this.headings, x.heading)?.text ?? '#' + readable(x.heading))
    return this.linkRow(x, x.chapters, before?.chapters, to && tr(`指向本文“${to}”`, `To “${to}” in this document`), {
      title: [basename(x.path), x.chapters.join(' › '), tr(`第 ${x.line + 1} 行`, `Line ${x.line + 1}`)].filter(Boolean).join('\n'),
      onclick: (e: MouseEvent) => this.openLink(x, e.ctrlKey), ondblclick: () => this.host.open(x.path)
    })
  }
  private linkOut(x: typeof this.linksOut[number], before?: typeof this.linksOut[number]): HTMLElement {
    const { part, partLost } = x.to
    const row = this.linkRow(x, x.chapters, before?.chapters, part && (partLost ? tr(`那篇里没有“${part}”`, `It has no “${part}”`) : tr(`指向“${part}”`, `To “${part}”`)), {
      title: [x.chapters.join(' › '), tr('单击跳到本文的这一处，Ctrl + 单击打开链接', 'Click to go to this place, Ctrl+Click to open the link')].filter(Boolean).join('\n'),
      onclick: (e: MouseEvent) => { if (e.ctrlKey) this.host.follow(x.address); else this.host.showLink(x.index) }
    })
    if (partLost) row.querySelector('.link-part')!.classList.add('link-lost')
    return row
  }
  private openLink({ path, line, source, at }: LinkHit, newWindow: boolean): void { this.host.open(path, { line, link: { source, at }, newWindow, temp: true }) }
  private marked = (x: SearchHit | DocLink) => [x.text.slice(0, x.start), h('mark', null, x.text.slice(x.start, x.end)), x.text.slice(x.end)]
  /** A line of a document that the search has found. */
  private hit(x: SearchHit): HTMLElement {
    return h('div', { className: 'search-hit', onclick: (e: MouseEvent) => this.host.open(x.path, { line: x.line, newWindow: e.ctrlKey, temp: true }), ondblclick: () => this.host.open(x.path) }, ...this.marked(x))
  }

  // Search --------------------------------------------------------------------------------------

  private async runSearch(): Promise<void> {
    const query = this.search.input.value
    const { results } = this.search
    const id = ++this.searchId
    if (!this.folder || !query) results.replaceChildren()
    if (!this.folder) return
    // Nothing to look for ends the search that is going on.
    const { hits, searched, more } = await window.cinnabar.searchFolder(this.folder, { query, ...this.search.flags })
    if (id !== this.searchId || !query) return
    const groups = Map.groupBy(hits, (x: SearchHit) => x.path)
    results.replaceChildren(
      h('div', { className: 'search-summary' }, hits.length ? tr(`${groups.size} 个文件中有 ${hits.length} 个结果`, `${hits.length} result${hits.length > 1 ? 's' : ''} in ${groups.size} file${groups.size > 1 ? 's' : ''}`) : tr('无结果', 'No results')),
      ...(more ? [h('div', { className: 'search-summary' }, tr(`这里不是全部：搜索了 ${searched} 个文件后就停了。`, `This is not all: the search stopped after ${searched} files.`))] : []),
      ...[...groups].map(([path, list]) => h('details', { open: true },
        h('summary', { title: path }, h('span', { className: 'search-name' }, basename(path)), h('span', { className: 'search-num' }, String(list.length))),
        ...list.map((x) => this.hit(x)))))
  }

  // File operations -------------------------------------------------------------------------------

  private async op(op: Parameters<typeof window.cinnabar.fileOp>[0], path: string, arg?: string): Promise<string | null> {
    const r = await this.host.still(async () => {
      const r = await window.cinnabar.fileOp(op, path, arg)
      if (r.ok && r.path && (op === 'rename' || op === 'move')) this.host.moved(path, r.path)
      return r
    })
    if (!r.ok && r.message) toast(r.message)
    if (r.ok && op === 'trash') this.host.trashed(path)
    if (r.ok && r.path && (op === 'rename' || op === 'move')) this.host.mendLinks(path, r.path)
    await this.refresh()
    return r.ok ? r.path ?? path : null
  }

  /** Replaces a row with a text field and resolves with the entered name. */
  private edit(row: HTMLElement | null, value: string, depthPad: string): Promise<string | null> {
    return new Promise((done) => {
      const input = h('input', { className: 'file-rename', value, style: `margin-left:${depthPad}`, spellcheck: false })
      let finished = false
      const finish = (v: string | null) => { if (finished) return; finished = true; input.remove(); if (row) row.hidden = false; if (this.stale) { this.stale = false; void this.draw() } done(v) }
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) finish(input.value.trim() || null); else if (e.key === 'Escape') finish(null) })
      input.addEventListener('blur', () => finish(input.value.trim() && input.value !== value ? input.value.trim() : null))
      if (row) { row.after(input); if (value) row.hidden = true } else this.body.prepend(input)
      input.focus()
      input.setSelectionRange(0, value.replace(/\.[^.]+$/, '').length)
    })
  }

  async create(op: 'newFile' | 'newFolder', dir: string): Promise<void> {
    if (this.host.settings().fileView === 'list') this.host.setSettings({ fileView: 'tree' })
    if (dir !== this.folder) this.expanded.add(dir)
    await this.draw()
    const row = this.body.querySelector<HTMLElement>(`[data-path="${CSS.escape(dir)}"]`)
    const name = await this.edit(row, '', row ? `${parseInt(row.style.paddingLeft) + 14}px` : '10px')
    if (!name) return
    const path = await this.op(op, dir, op === 'newFile' && !/\.[a-z]+$/i.test(name) ? name + '.md' : name)
    if (path && op === 'newFile') this.host.open(path)
  }

  private async rename(e: { path: string; name: string; isDir: boolean }): Promise<void> {
    const row = this.body.querySelector<HTMLElement>(`[data-path="${CSS.escape(e.path)}"]`)
    const name = await this.edit(row, e.name, row?.style.paddingLeft ?? '10px')
    if (!name || name === e.name) return
    // Without its extension a document would no longer be shown here.
    const lost = !e.isDir && !/\.[a-z]\w*$/i.test(name)
    await this.op('rename', e.path, lost ? name + /\.[^.]+$/.exec(e.name)?.[0] : name)
  }

  private async dropOn(e: DragEvent, dir: string): Promise<void> {
    e.preventDefault()
    const own = e.dataTransfer?.getData('application/x-cinnabar-path')
    if (own) { if (dirname(own) !== dir) await this.op('move', own, dir); return }
    for (const item of [...e.dataTransfer?.items ?? []]) {
      const folder = item.webkitGetAsEntry()?.isDirectory
      const file = item.getAsFile()
      const path = file && window.cinnabar.pathForFile(file)
      if (!path) continue
      if (folder) this.host.setFolder(path)
      else if (/\.(md|markdown|mdown|mkd|mdx|rmd|qmd|txt)$/i.test(path)) this.host.open(path)
      else toast(tr('只能打开 Markdown 和文本文件：', 'Only Markdown and text files can be opened: ') + basename(path))
    }
  }

  private async menu(e: { path: string; name: string; isDir: boolean } | null): Promise<void> {
    const dir = e ? (e.isDir ? e.path : dirname(e.path)) : this.folder
    if (!dir) return
    const items: PopupItem[] = [
      ...(e ? [{ id: 'open', label: tr('打开', 'Open') }, { id: 'window', label: tr('在新窗口中打开', 'Open in New Window') }, { separator: true }] : []),
      { id: 'newFile', label: tr('新建文件', 'New File') }, { id: 'newFolder', label: tr('新建文件夹', 'New Folder') }, { separator: true },
      { id: 'search', label: tr('搜索', 'Search') }, { separator: true },
      ...(e ? [{ id: 'rename', label: tr('重命名', 'Rename') }, { id: 'duplicate', label: tr('创建副本', 'Duplicate') }, { id: 'trash', label: tr('删除', 'Delete') }, { separator: true }] : []),
      ...(e && !e.isDir ? [{ id: 'history', label: tr('历史版本', 'Version History') }] : []), { id: 'copyPath', label: tr('复制文件路径', 'Copy File Path') }, { id: 'reveal', label: tr('打开文件位置', 'Reveal in Explorer') }, { id: 'refresh', label: tr('刷新', 'Refresh') }
    ]
    const path = e?.path ?? this.folder!
    switch (await window.cinnabar.popupMenu(items)) {
      case 'open': if (e!.isDir) this.toggle(path); else this.host.open(path); break
      case 'window': this.host.open(path, { newWindow: true }); break
      case 'newFile': await this.create('newFile', dir); break
      case 'newFolder': await this.create('newFolder', dir); break
      case 'search': this.show('search'); break
      case 'rename': await this.rename(e!); break
      case 'duplicate': await this.op('duplicate', path); break
      case 'trash':
        if (await window.cinnabar.confirm(tr(`确定要删除“${e!.name}”吗？`, `Delete "${e!.name}"?`), tr('它将被移到回收站。', 'It will be moved to the Recycle Bin.'), [tr('删除', 'Delete'), tr('取消', 'Cancel')]) === 0) await this.op('trash', path)
        break
      case 'history': this.host.history(path); break
      case 'copyPath': window.cinnabar.writeClipboard({ text: path }); break
      case 'reveal': window.cinnabar.reveal(path); break
      case 'refresh': await this.refresh(); break
    }
  }

  private async sortMenu(): Promise<void> {
    const s = this.host.settings()
    const sort = (id: Settings['fileSort'], label: string): PopupItem => ({ id: 'sort:' + id, label, checked: s.fileSort === id })
    const id = await window.cinnabar.popupMenu([
      { id: 'group', label: tr('按文件夹分组', 'Group by Folder'), checked: s.groupByFolder }, { separator: true },
      sort('natural', tr('自然排序', 'Natural Order')), sort('name', tr('按名称', 'By Name')), sort('modified', tr('按修改时间', 'By Modified Date')), sort('created', tr('按创建时间', 'By Created Date')), { separator: true },
      { id: 'asc', label: tr('升序', 'Ascending'), checked: !s.fileSortDesc }, { id: 'desc', label: tr('降序', 'Descending'), checked: s.fileSortDesc }
    ])
    if (!id) return
    if (id === 'group') this.host.setSettings({ groupByFolder: !s.groupByFolder })
    else if (id === 'asc' || id === 'desc') this.host.setSettings({ fileSortDesc: id === 'desc' })
    else this.host.setSettings({ fileSort: id.slice(5) as Settings['fileSort'] })
    void this.draw()
  }

  private async folderMenu(): Promise<void> {
    const { folders } = await window.cinnabar.recent()
    const id = await window.cinnabar.popupMenu([
      { id: 'choose', label: tr('打开文件夹…', 'Open Folder…') }, { id: 'refresh', label: tr('刷新', 'Refresh') }, { id: 'reveal', label: tr('打开文件位置', 'Reveal in Explorer') }, { separator: true },
      ...folders.map((f) => ({ id: 'go:' + f, label: f.replaceAll('&', '&&'), checked: f === this.folder }))
    ])
    if (id === 'choose') { const p = await window.cinnabar.chooseFolder(); if (p) this.host.setFolder(p) }
    else if (id === 'refresh') void this.refresh()
    else if (id === 'reveal') window.cinnabar.reveal(this.folder!)
    else if (id?.startsWith('go:')) this.host.setFolder(id.slice(3))
  }
}
