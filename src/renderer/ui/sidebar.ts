/** Sidebar: file tree, article list, outline and folder search. */
import type { FileEntry, FileSummary, PopupItem, SearchHit, Settings } from '../../shared/types'
import { basename, dirname, isInside } from '../editor/paths'
import type { Heading } from '../editor/headings'
import { tr } from '../../shared/i18n'
import { debounce, h, icon, toast } from './dom'

export interface SidebarHost {
  settings(): Settings
  setSettings(p: Partial<Settings>): void
  open(path: string, opts?: { newWindow?: boolean; line?: number }): void
  current(): string | null
  /** Goes to a heading, by its index in the outline. */
  jump(index: number): void
  setFolder(path: string | null): void
  /** The open file, or a folder containing it, was renamed or moved here. */
  moved(from: string, to: string): void
  focusEditor(): void
}

export class Sidebar {
  folder: string | null = null
  private mode: 'files' | 'outline' | 'search' = 'files'
  private expanded = new Set<string>()
  private levels = new Map<string, FileEntry[]>()
  private collapsed = new Set<string>()
  private headings: Heading[] = []
  private activeHeading = -1
  private body = h('div', { className: 'sidebar-content', id: 'sidebar-content' })
  private search: { input: HTMLInputElement; flags: { caseSensitive: boolean; wholeWord: boolean; regexp: boolean }; results: HTMLElement }
  private drawId = 0
  private stale = false
  private tabs: Record<'files' | 'outline', HTMLElement>
  private foot: HTMLElement

  constructor(root: HTMLElement, private host: SidebarHost) {
    const tab = (m: 'files' | 'outline', label: string) => h('button', { className: 'sidebar-tab', onclick: () => this.show(m) }, label)
    this.tabs = { files: tab('files', tr('文件', 'Files')), outline: tab('outline', tr('大纲', 'Outline')) }
    this.foot = h('div', { className: 'sidebar-footer' })
    const flags = { caseSensitive: false, wholeWord: false, regexp: false }
    const flag = (id: keyof typeof flags, text: string, title: string) => h('button', {
      className: 'find-flag', title, onclick: (e: Event) => { flags[id] = !flags[id]; (e.currentTarget as HTMLElement).classList.toggle('on', flags[id]); void this.runSearch() }
    }, text)
    const input = h('input', { type: 'text', placeholder: tr('在文件夹中查找', 'Find in folder'), spellcheck: false, oninput: debounce(() => void this.runSearch(), 250), onkeydown: (e: KeyboardEvent) => { if (e.key === 'Escape') { this.show('files'); this.host.focusEditor() } } })
    this.search = { input, flags, results: h('div', { className: 'search-results' }) }
    this.searchBox = h('div', { className: 'search-box' }, h('div', { className: 'search-input' }, input, flag('caseSensitive', 'Aa', tr('区分大小写', 'Match Case')), flag('wholeWord', 'W', tr('全字匹配', 'Whole Word')), flag('regexp', '.*', tr('正则表达式', 'Regular Expression'))), this.search.results)
    root.append(
      h('div', { className: 'sidebar-tabs' }, this.tabs.files, this.tabs.outline,
        h('button', { className: 'sidebar-search-btn', title: tr('在文件夹中搜索 (Ctrl+Shift+F)', 'Search in folder (Ctrl+Shift+F)'), onclick: () => this.show(this.mode === 'search' ? 'files' : 'search') }, icon('search'))),
      this.body, this.foot, h('div', { className: 'sidebar-resizer', onmousedown: (e: MouseEvent) => this.resize(e, root) }))
    this.body.addEventListener('contextmenu', (e) => { if (e.target === this.body && this.mode === 'files') void this.menu(null) })
    this.body.addEventListener('dragover', (e) => { if (this.mode === 'files' && this.folder) e.preventDefault() })
    this.body.addEventListener('drop', (e) => { if (this.mode === 'files' && this.folder) void this.dropOn(e, this.folder) })
    this.mode = host.settings().sidebarMode
    const width = localStorage.getItem('sidebar-width')
    if (width) document.documentElement.style.setProperty('--sidebar-width', width)
  }
  private searchBox: HTMLElement

  private resize(e: MouseEvent, root: HTMLElement): void {
    e.preventDefault()
    const move = (ev: MouseEvent) => document.documentElement.style.setProperty('--sidebar-width', `${Math.max(180, Math.min(520, ev.clientX - root.getBoundingClientRect().left))}px`)
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      localStorage.setItem('sidebar-width', document.documentElement.style.getPropertyValue('--sidebar-width'))
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  show(mode: 'files' | 'outline' | 'search'): void {
    this.mode = mode
    if (mode !== 'search') this.host.setSettings({ sidebarMode: mode, sidebarVisible: true })
    else this.host.setSettings({ sidebarVisible: true })
    void this.draw()
    if (mode === 'search') { this.search.input.focus(); this.search.input.select() }
  }

  setFolder(path: string | null): void {
    if (path === this.folder) return
    this.folder = path
    this.levels.clear()
    this.expanded.clear()
    window.mojian.watchFolder(path)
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
    setTimeout(() => this.body.querySelector('.active')?.scrollIntoView({ block: 'center' }), 200)
  }
  async refresh(): Promise<void> { this.levels.clear(); if (this.mode === 'files') await this.draw() }

  setHeadings(h: Heading[]): void { this.headings = h; if (this.mode === 'outline') this.drawOutline() }
  setActiveHeading(i: number): void {
    if (i === this.activeHeading) return
    this.activeHeading = i
    if (this.mode !== 'outline') return
    this.body.querySelector('.outline-item.active')?.classList.remove('active')
    const el = this.body.querySelector(`.outline-item[data-i="${i}"]`)
    el?.classList.add('active')
    el?.scrollIntoView({ block: 'nearest' })
  }

  async draw(): Promise<void> {
    const s = this.host.settings()
    this.tabs.files.classList.toggle('active', this.mode === 'files')
    this.tabs.outline.classList.toggle('active', this.mode === 'outline')
    this.foot.hidden = this.mode !== 'files' || !this.folder
    if (!s.sidebarVisible) return
    if (this.mode === 'search') { this.body.replaceChildren(this.searchBox); return }
    if (this.mode === 'outline') { this.drawOutline(); return }
    if (!this.folder) {
      this.body.replaceChildren(h('div', { className: 'sidebar-empty' }, h('p', null, tr('没有打开的文件夹', 'No folder open')),
        h('button', { onclick: async () => { const p = await window.mojian.chooseFolder(); if (p) this.host.setFolder(p) } }, tr('打开文件夹…', 'Open Folder…'))))
      return
    }
    // Redrawing would remove the field a name is being typed into; the drawing follows when that is done.
    if (this.body.querySelector('.file-rename')) { this.stale = true; return }
    const id = ++this.drawId
    const content = s.fileView === 'tree' ? await this.tree(this.folder, 0) : await this.list(this.folder)
    if (id !== this.drawId || this.body.querySelector('.file-rename')) return
    const top = this.body.scrollTop
    this.body.replaceChildren(...content)
    this.body.scrollTop = top
    this.drawFoot(s)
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
    const name = a.name.localeCompare(b.name, undefined, { numeric: s.fileSort !== 'name', sensitivity: 'base' })
    const v = s.fileSort === 'modified' ? a.mtime - b.mtime : s.fileSort === 'created' ? a.ctime - b.ctime : name
    return (s.fileSortDesc ? -1 : 1) * (v || name)
  }

  private async level(dir: string): Promise<FileEntry[]> {
    let l = this.levels.get(dir)
    if (!l) this.levels.set(dir, l = await window.mojian.readFolder(dir))
    const group = this.host.settings().groupByFolder
    return [...l].sort((a, b) => (group ? Number(b.isDir) - Number(a.isDir) : 0) || this.compare(a, b))
  }

  private async tree(dir: string, depth: number): Promise<HTMLElement[]> {
    const out: HTMLElement[] = []
    const current = this.host.current()?.toLowerCase()
    for (const e of await this.level(dir)) {
      const open = e.isDir && this.expanded.has(e.path)
      const row = h('div', {
        className: `file-node${e.isDir ? ' is-dir' : ''}${open ? ' open' : ''}${e.path.toLowerCase() === current ? ' active' : ''}`,
        style: `padding-left:${10 + depth * 14}px`, title: e.path, draggable: true, data: { path: e.path },
        onclick: (ev: MouseEvent) => { if (e.isDir) this.toggle(e.path); else this.host.open(e.path, { newWindow: ev.ctrlKey }) },
        oncontextmenu: (ev: Event) => { ev.preventDefault(); void this.menu(e) },
        ondragstart: (ev: DragEvent) => { ev.dataTransfer!.setData('application/x-mojian-path', e.path); ev.dataTransfer!.setData('text/plain', e.path) }
      }, e.isDir ? h('span', { className: 'file-caret' }, icon('chevron')) : h('span', { className: 'file-caret' }), icon(e.isDir ? 'folder' : 'file'), h('span', { className: 'file-name' }, e.isDir ? e.name : e.name.replace(/\.(md|markdown)$/i, '')))
      if (e.isDir) {
        row.addEventListener('dragover', (ev) => { ev.preventDefault(); ev.stopPropagation(); row.classList.add('drop') })
        row.addEventListener('dragleave', () => row.classList.remove('drop'))
        row.addEventListener('drop', (ev) => { ev.stopPropagation(); row.classList.remove('drop'); void this.dropOn(ev, e.path) })
      }
      out.push(row)
      if (open) out.push(...await this.tree(e.path, depth + 1))
    }
    if (!out.length && depth === 0) out.push(h('div', { className: 'sidebar-empty' }, h('p', null, tr('此文件夹中没有 Markdown 文件', 'No Markdown files in this folder'))))
    return out
  }

  private toggle(path: string): void {
    if (!this.expanded.delete(path)) this.expanded.add(path)
    void this.draw()
  }

  private async list(root: string): Promise<HTMLElement[]> {
    const files = (await window.mojian.listFiles(root)).sort((a, b) => this.compare(a, b))
    const current = this.host.current()?.toLowerCase()
    const item = (f: FileSummary) => h('div', {
      className: 'article' + (f.path.toLowerCase() === current ? ' active' : ''), title: f.path,
      onclick: (e: MouseEvent) => this.host.open(f.path, { newWindow: e.ctrlKey }),
      oncontextmenu: (e: Event) => { e.preventDefault(); void this.menu({ ...f, isDir: false }) }
    }, h('div', { className: 'article-top' }, h('span', { className: 'article-dir' }, f.dir.slice(root.length + 1) || basename(root)), h('span', { className: 'article-time' }, new Date(f.mtime).toLocaleDateString())),
    h('div', { className: 'article-title' }, f.name.replace(/\.(md|markdown)$/i, '')), h('div', { className: 'article-text' }, f.excerpt))
    if (!this.host.settings().groupByFolder) return files.map(item)
    const out: HTMLElement[] = []
    for (const [dir, group] of Map.groupBy(files, (f) => f.dir)) out.push(h('div', { className: 'article-group' }, dir.slice(root.length + 1) || basename(root)), ...group.map(item))
    return out
  }

  private drawOutline(): void {
    if (!this.headings.length) {
      this.body.replaceChildren(h('div', { className: 'sidebar-empty' }, h('p', null, tr('文档中没有标题', 'No headings'))))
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
    this.body.replaceChildren(...rows)
  }

  // Search --------------------------------------------------------------------------------------

  private async runSearch(): Promise<void> {
    const query = this.search.input.value
    const { results } = this.search
    if (!this.folder || !query) { results.replaceChildren(); return }
    const id = ++this.drawId
    const hits = await window.mojian.searchFolder(this.folder, { query, ...this.search.flags })
    if (id !== this.drawId) return
    const groups = Map.groupBy(hits, (x: SearchHit) => x.path)
    results.replaceChildren(
      h('div', { className: 'search-summary' }, hits.length ? tr(`${groups.size} 个文件中有 ${hits.length} 个结果`, `${hits.length} results in ${groups.size} files`) : tr('无结果', 'No results')),
      ...[...groups].map(([path, list]) => h('details', { open: true },
        h('summary', { title: path }, basename(path), h('span', { className: 'search-num' }, String(list.length))),
        ...list.map((x) => h('div', { className: 'search-hit', onclick: (e: MouseEvent) => this.host.open(path, { line: x.line, newWindow: e.ctrlKey }) },
          x.text.slice(0, x.start), h('mark', null, x.text.slice(x.start, x.end)), x.text.slice(x.end))))))
  }

  // File operations -------------------------------------------------------------------------------

  private async op(op: Parameters<typeof window.mojian.fileOp>[0], path: string, arg?: string): Promise<string | null> {
    const r = await window.mojian.fileOp(op, path, arg)
    if (!r.ok && r.message) toast(r.message)
    if (r.ok && r.path && (op === 'rename' || op === 'move')) this.host.moved(path, r.path)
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

  private async rename(e: { path: string; name: string }): Promise<void> {
    const row = this.body.querySelector<HTMLElement>(`[data-path="${CSS.escape(e.path)}"]`)
    const name = await this.edit(row, e.name, row?.style.paddingLeft ?? '10px')
    if (name && name !== e.name) await this.op('rename', e.path, name)
  }

  private async dropOn(e: DragEvent, dir: string): Promise<void> {
    e.preventDefault()
    const own = e.dataTransfer?.getData('application/x-mojian-path')
    if (own) { if (dirname(own) !== dir) await this.op('move', own, dir); return }
    for (const item of [...e.dataTransfer?.items ?? []]) {
      const folder = item.webkitGetAsEntry()?.isDirectory
      const file = item.getAsFile()
      const path = file && window.mojian.pathForFile(file)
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
      { id: 'copyPath', label: tr('复制文件路径', 'Copy File Path') }, { id: 'reveal', label: tr('打开文件位置', 'Reveal in Explorer') }, { id: 'refresh', label: tr('刷新', 'Refresh') }
    ]
    const path = e?.path ?? this.folder!
    switch (await window.mojian.popupMenu(items)) {
      case 'open': if (e!.isDir) this.toggle(path); else this.host.open(path); break
      case 'window': this.host.open(path, { newWindow: true }); break
      case 'newFile': await this.create('newFile', dir); break
      case 'newFolder': await this.create('newFolder', dir); break
      case 'search': this.show('search'); break
      case 'rename': await this.rename(e!); break
      case 'duplicate': await this.op('duplicate', path); break
      case 'trash':
        if (await window.mojian.confirm(tr(`确定要删除“${e!.name}”吗？`, `Delete "${e!.name}"?`), tr('它将被移到回收站。', 'It will be moved to the Recycle Bin.'), [tr('删除', 'Delete'), tr('取消', 'Cancel')]) === 0) await this.op('trash', path)
        break
      case 'copyPath': window.mojian.writeClipboard({ text: path }); break
      case 'reveal': window.mojian.reveal(path); break
      case 'refresh': await this.refresh(); break
    }
  }

  private async sortMenu(): Promise<void> {
    const s = this.host.settings()
    const sort = (id: Settings['fileSort'], label: string): PopupItem => ({ id: 'sort:' + id, label, checked: s.fileSort === id })
    const id = await window.mojian.popupMenu([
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
    const { folders } = await window.mojian.recent()
    const id = await window.mojian.popupMenu([
      { id: 'choose', label: tr('打开文件夹…', 'Open Folder…') }, { id: 'refresh', label: tr('刷新', 'Refresh') }, { id: 'reveal', label: tr('打开文件位置', 'Reveal in Explorer') }, { separator: true },
      ...folders.map((f) => ({ id: 'go:' + f, label: f.replaceAll('&', '&&'), checked: f === this.folder }))
    ])
    if (id === 'choose') { const p = await window.mojian.chooseFolder(); if (p) this.host.setFolder(p) }
    else if (id === 'refresh') void this.refresh()
    else if (id === 'reveal') window.mojian.reveal(this.folder!)
    else if (id?.startsWith('go:')) this.host.setFolder(id.slice(3))
  }
}
