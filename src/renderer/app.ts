/** Application shell of one document window: file lifecycle, commands, and UI wiring. */
import { redo as cmRedo, undo as cmUndo } from '@codemirror/commands'
import { redo, undo } from 'prosemirror-history'
import { TextSelection, type Command } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import type { DocFile, DocVersion, Draft, ExportFormat, ImageMove, InitialState, LineEnding, OpenDoc, PopupItem, Settings } from '../shared/types'
import { IMAGE_WIDTHS, textColors } from '../shared/colors'
import { addressKey, mapAddresses } from '../shared/addresses'
import { countChars } from '../shared/count'
import { tr } from '../shared/i18n'
import { readable } from '../shared/outline'
import * as cmd from './editor/commands'
import { pickedKey } from './editor/live-key'
import { deletePicked } from './editor/picked'
import { pasteMarkdown, selectionMarkdown, selectionPlain } from './editor/clipboard'
import { Editor, type InView, type Place, type Sheet } from './editor/editor'
import { formatAt, setAlign, setTextStyle } from './editor/format'
import { equationsOf } from './editor/equation-numbers'
import { docToHtml, forOtherPrograms, renderInline } from './editor/html'
import { nodesAt, parseInline, type InlineNode, type InlineType } from './editor/inline'
import { codeOfDrawing, refreshTocs, relayScrolling } from './editor/nodeviews'
import { lineKinds, parseMarkdown, setAlertsEnabled } from './editor/parse'
import { escapeHtml } from './editor/entities'
import { insertAsk, insertRemark, NEW_REMARK } from './editor/margin'
import { collectRefs } from './editor/live'
import { countUp } from './editor/loose-ends'
import { basename, dirname, isInside, linkAddress, relativePath, resolveSrc, stem, samePath } from './editor/paths'
import { restyle, restyleAt, toggleAt, toggleParts, type Sign, type StyleProp } from './editor/restyle'
import { isSourceBlock, n, schema } from './editor/schema'
import { formatSource } from './editor/source-format'
import type { Align } from './editor/tags'
import quickStart from './guide.md?raw'
import reference from './reference.md?raw'
import { $, ask, debounce, fade, h, icon, themeLink, toast, toastMore } from './ui/dom'
import { buildForPandoc, buildHtml, widthOf } from './ui/exporter'
import { FindBar } from './ui/find'
import { HistoryPanel, versionName } from './ui/history'
import { ImageActions, type Pictures } from './ui/images'
import { MenuBar, reportFrame } from './ui/menubar'
import { forgetPlaces, keepPlaceOf, movePlaces, placeOf } from './ui/places'
import { LooseEnds } from './ui/loose-ends'
import { ProofPanel } from './ui/proof'
import { linkPeek } from './ui/link-peek'
import { quickOpen } from './ui/quickopen'
import { LARGER, Reader } from './ui/reader'
import { eventKey, keyTable } from './ui/shortcuts'
import { Sidebar } from './ui/sidebar'
import { docStats } from './ui/stats'
import type { Numbered } from './editor/mentions'
import { docSuggest, emojiSuggest, formulaSuggest, type DocsHost } from './ui/suggest'
import { TabBar } from './ui/tabs'
import { type Takeable, takeable, takeFigure } from './ui/take'
import { Toolbox, type ToolboxForm } from './ui/toolbox'
import { UpdateView } from './ui/update'
import { chooseSkills, skillsBehind } from './ui/skills'
import { importVcd } from './ui/vcd'
import { type Measured, type Offer, watchWaves, type WaveCursor } from './ui/wave-cursor'
import { addTo, setField } from './editor/wave-edit'
import { spanFor, zoomFor } from './editor/wave-read'
import { readWave } from './editor/wave-source'
import { namesOf, timeline } from './editor/wave-time'
import { openThemePanel, type ThemePanel } from './ui/themes'

interface SaveOptions { as?: boolean; quiet?: boolean; force?: boolean; /** Completes the save just made. */ amends?: boolean; /** Brings its images into the folder of the document. */ gather?: boolean }
type Handler = (arg?: unknown) => boolean | void | Promise<unknown>
type OpenFile = Omit<DocFile, 'content' | 'path'> & { path: string | null }
/** A document that has not been shown yet. `text` is for one that has no file. */
type Fresh = Omit<OpenDoc, 'id'> & { text?: string }
/** A place in a document. The heading comes first, because its line may be another one by now. */
interface Spot { heading?: string; line?: number; /** The link in that line. */ link?: { source: string; at: number } }

/** One of the documents of the window. */
interface Tab {
  /** The main process calls it by this, and its draft has this name. */
  id: string
  file: OpenFile
  /** The file was deleted by somebody else. Only the user may bring it back. */
  gone: boolean
  /** The text of the document when its file went, if it stood in the file like that. */
  lost: string | null
  /** Opened by a mere click in the side bar: the next one takes its place, unless it has been edited. */
  temp: boolean
  /** As far as was known when it was in view. */
  unsaved: boolean
  /** The tab with the highest number was in view last. */
  used: number
  fresh: Fresh | null
  /** How it was left. Null for the one in view, unless an earlier version of it is in view, see `App.version`. */
  left: { sheet: Sheet; pictures: Pictures } | null
  /** What happened while it was out of view, in that order. */
  later: (News | Moved)[]
  /** The folder in the side bar when it was left. */
  folder: string | null
  /** It was in source mode when reading began, and goes back there. */
  fromSource: boolean
  /** Where its file was before it was moved, also while it was out of view. */
  movedFrom: string | null
  /** The name of one of the texts in the help menu. */
  guide?: string
}
/** Its file was changed by another program; null if it is gone. */
interface News { file: DocFile | null }
/** Something its text leads to was moved, or was seen from another place: `doc` is the one it had then, `saved` what stands in its file since. */
interface Moved { moves?: ImageMove[]; addresses?: Record<string, string>; doc: string; saved: DocFile | null }
/** The last news of its file. Undefined if there are none. */
const newsOf = ({ later }: Tab): DocFile | null | undefined => later.findLast((x): x is News => 'file' in x)?.file
const about = ({ content: _text, ...file }: DocFile): OpenFile => file
const basis = ({ path: _path, ...of }: OpenFile): Draft['of'] => of
const IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif|apng|tiff?)$/i
const MARKDOWN_FILE = /\.(md|markdown|mdown|mkd|mdx|rmd|qmd|txt)$/i

export class App {
  private settings: Settings
  private tabs: Tab[]
  /** The one in view. */
  private tab: Tab
  private tabBar: TabBar
  private clock = 0
  private editor: Editor
  private sidebar: Sidebar
  private find: FindBar
  private toolbox: Toolbox
  /** Asked for in this window, which may be too narrow for it to be there by itself. */
  private toolboxWanted = false
  private images: ImageActions
  private keys: Map<string, string>
  /** A command's shortcut in brackets, for a tooltip. */
  private key: (id: string) => string
  private menuBar: MenuBar | null = null
  private themePanel: ThemePanel | null = null
  private proof: ProofPanel
  private ends: LooseEnds
  private history: HistoryPanel
  private historyOpen = false
  /** The earlier version in view, in place of the document, which waits in `tab.left` meanwhile. */
  private version: { entry: DocVersion; text: string; changes: number[]; at: number } | null = null
  private wanted = 0
  private themeDark = false
  private themeReady = false
  private width = ''
  private update: UpdateView
  private focusMode = false
  private reader: Reader
  private waves: WaveCursor
  private saving: Promise<boolean> | null = null
  private closing = false
  private linkList: DocsHost
  /** Texts that need not be saved, as the user said when all windows were asked. */
  private givenUp = new Map<Tab, string>()
  private status = { words: h('button', { className: 'status-item status-words', onclick: () => this.wordCount() }), source: h('button', { className: 'status-item status-source', onclick: () => this.run('sourceMode') }, icon('source')), reader: h('button', { className: 'status-item', onclick: () => this.run('readingMode') }, icon('reader')), theme: h('button', { className: 'status-item', onclick: () => this.run('themePanel') }, icon('theme')), toolbox: h('button', { className: 'status-item', onclick: () => this.run('toggleToolbox') }, icon('toolbox')) }

  constructor(init: InitialState) {
    this.settings = init.settings
    this.update = new UpdateView(init.update, () => this.editor.focus())
    this.keys = keyTable(init.keys)
    this.key = (id) => (init.keys[id] ? ` (${init.keys[id]})` : '')
    $('titlebar').hidden = !init.ownTitleBar
    if (init.ownTitleBar) this.menuBar = new MenuBar($('titlebar'), (e) => this.keys.has(eventKey(e)))
    this.tabs = init.docs.map((d) => this.makeTab(d, d.id))
    this.tab = this.tabs[init.shown]
    this.placeTabs()
    this.tabBar = new TabBar($('tabs'), {
      show: (id) => void this.withTab(id, (tab) => this.showNow(tab)),
      close: (id) => void this.withTab(id, (tab) => this.closeNow(tab)),
      keep: (id) => { const tab = this.tabs.find((t) => t.id === id); if (tab) this.keep(tab) },
      menu: (id) => void this.tabMenu(id),
      order: (ids) => { this.tabs.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)); this.drawTabs() }
    })

    const inCode = ({ state }: EditorView) => { const at = cmd.inlineContext(state, this.editor); return !!at && nodesAt(at.tree, at.from, at.from).some((x) => ['code', 'math', 'comment'].includes(x.type)) }
    this.linkList = {
      files: async () => { const root = this.docsRoot(); return root ? window.cinnabar.fileNames(root) : [] },
      current: () => this.file.path,
      link: (path) => this.linkTo(path),
      references: () => this.editor.references(),
      only: null,
      folder: (path) => { const root = this.docsRoot(); const dir = dirname(path); return root && isInside(dir, root) ? dir.slice(root.length).replace(/^[\\/]/, '') : '' },
      inCode
    }
    this.editor = new Editor($('content'), $('source'), {
      settings: () => this.settings,
      docPath: () => this.file.path,
      docKey: () => docKey(this.tab),
      docId: () => this.tab.id,
      dark: () => this.themeDark,
      onChange: (doc) => this.onChange(doc),
      onHeadings: (x) => { this.sidebar?.setHeadings(x); this.proofSoon() },
      openLink: (href) => this.openLink(href),
      pasteImages: (files) => void this.hold(this.images.insertFiles(files)),
      dropFiles: (files, pos) => this.dropFiles(files, pos),
      dropText: (e, pos) => this.dropSidebarPath(e, pos),
      tableMenu: () => void this.tableMenu(),
      onNumbers: (count, loose) => this.tellNumbers(count, loose),
      plugins: () => [emojiSuggest(() => this.settings.emojiAutocomplete, inCode), formulaSuggest((view) => equationsOf(view.state)), docSuggest(this.linkList)]
    })
    this.images = new ImageActions(this.editor, () => this.file.path, () => this.settings, {
      folder: () => this.sidebar.folder,
      moved: (from, to) => this.mend(from, to, this.file.path)
    })
    this.find = new FindBar($('main'), this.editor, () => (this.editor.source ? [] : this.images.ownPlaces()), this.key)
    const drawer = h('section', { id: 'history', ariaLabel: tr('历史版本', 'Version history') })
    this.history = new HistoryPanel(drawer, $('version-bar'), {
      show: (entry) => void this.showVersion(entry),
      restore: () => void this.inTurn(() => this.restore()),
      copy: () => { if (this.version) { window.cinnabar.writeClipboard({ text: this.version.text }); toast(tr('已复制这一版的全文', 'Copied the whole text of this version')) } },
      mark: () => void this.inTurn(async () => { if (this.version) this.peek(this.editor.place, this.editor.inView) }),
      step: (by) => this.stepChange(by),
      open: (open) => void this.inTurn(() => this.openHistory(open))
    })
    this.ends = new LooseEnds(this.editor, () => this.file.path, () => this.proofSoon())
    this.proof = new ProofPanel({
      ends: (anew) => { if (anew) this.ends.forget(); return this.ends.list() },
      doc: () => this.tab.id,
      issues: (choice) => (this.tab.left ? null : this.editor.issues(choice)),
      mark: (issues, now) => this.editor.markIssues(issues, now),
      show: (x) => this.editor.showPlace(x.from),
      apply: (x) => this.editor.change(x.edits),
      applyAll: (rule, choice, ignored) => this.editor.putRight(rule, choice, ignored),
      leave: () => this.editor.focus()
    })
    this.sidebar = new Sidebar($('sidebar'), {
      proof: this.proof,
      settings: () => this.settings,
      setSettings: (p) => this.patch(p),
      key: (id) => this.key(id),
      open: (path, o = {}) => void this.openPath(path, o),
      current: () => this.file.path,
      jump: (i) => this.editor.jumpToHeading(i),
      things: () => this.editor.things(),
      showThing: (i) => this.editor.showThing(i),
      links: () => this.editor.docLinks(),
      showLink: (i) => this.editor.showDocLink(i),
      follow: (address) => this.openLink(address),
      src: (address) => this.editor.src(address),
      // By way of the main process, which remembers the folder for the next start.
      setFolder: (p) => window.cinnabar.openPath(p, false),
      // What is moved next has to find the links of the time before in their places.
      still: (work) => this.following.then(() => this.finish()).then(() => this.still(work)),
      moved: (from, to) => {
        movePlaces(from, to)
        for (const tab of this.tabs) {
          const { path } = tab.file
          if (path && (samePath(path, from) || isInside(path, from))) this.setPath(tab, to + path.slice(from.length))
        }
      },
      mendLinks: (from, to) => this.mend(from, to),
      trashed: (path) => void this.inTurn(async () => {
        for (const tab of this.tabs.filter((t) => t.file.path && (samePath(t.file.path, path) || isInside(t.file.path, path)))) {
          // Unsaved text is nowhere else.
          if (this.isUnsaved(tab)) { await this.tellNews(tab, null); continue }
          if (this.tabs.length > 1) await this.closeNow(tab)
          else await this.add({ file: null }, { instead: tab })
        }
      }),
      history: (path) => void this.openPath(path).then(() => this.inTurn(() => this.openHistory(true, path))),
      focusEditor: () => this.editor.focus()
    })
    // Above the folder, which stays where it is when the drawer is opened.
    $('sidebar').querySelector('.sidebar-footer')!.before(drawer)
    this.toolbox = new Toolbox($('toolbox'), {
      run: (id, arg) => this.run(id, arg),
      state: () => (this.editor.source ? null : formatAt(this.editor.view.state, this.editor)),
      keys: init.keys,
      canGather: () => this.images.canGather,
      imageWidth: () => this.images.shownWidth(),
      previewWidth: (percent) => this.images.preview(percent),
      endPreview: () => this.images.endPreview(),
      setWidth: (percent, joined) => this.images.resize(percent, joined),
      words: () => this.images.words(),
      describe: (href, text) => this.images.describe(href, text),
      onPaper: () => this.images.onPaper(),
      textSize: () => { const { node } = this.editor.view.domAtPos(this.editor.view.state.selection.from); const el = node instanceof Element ? node : node.parentElement!; return parseFloat(getComputedStyle(el.closest('p, h1, h2, h3, h4, h5, h6, th, td') ?? el).fontSize) },
      focusEditor: () => this.editor.focus(),
      fold: () => this.run('foldToolbox')
    })
    this.waves = watchWaves($('content'), codeOfDrawing, () => !this.reader.on, toast, () => this.waveOffers())
    this.reader = new Reader($('main'), $('content'), {
      editor: this.editor,
      key: init.keys.readingMode ? ` (${init.keys.readingMode} / Esc)` : '',
      name: () => this.name,
      speed: () => this.settings.readingSpeed,
      theme: () => document.getElementById('theme')!.dataset.id!,
      offers: () => this.waveOffers(),
      leave: () => this.run('readingMode'),
      follow: (address) => this.openLink(address),
      here: () => ({ tab: this.tab.id, place: this.editor.place }),
      goBack: ({ tab, place }) => void this.withTab(tab, async (t) => { await this.showNow(t); if (place) this.editor.place = place; if (!place?.block && !place?.above) $('content').scrollTop = 0 })
    })
    $('statusbar').append(
      h('button', { className: 'status-item', title: tr('显示/隐藏侧边栏', 'Toggle Sidebar') + this.key('toggleSidebar'), onclick: () => this.run('toggleSidebar') }, icon('sidebar')),
      this.status.source, this.status.reader, h('span', { className: 'status-gap' }), this.status.theme, this.status.words, this.update.button, this.status.toolbox)
    this.status.toolbox.title = tr('打开/关闭工具箱', 'Show or hide the toolbox') + this.key('toggleToolbox')
    this.status.theme.title = tr('主题、宽度与字号', 'Theme, width and text size')
    this.status.source.title = tr('源代码模式', 'Source Code Mode') + this.key('sourceMode')
    this.status.reader.title = tr('阅读模式：只留文字，不会误改', 'Reading mode: nothing but the text, safe from changes') + this.key('readingMode')

    this.listen()
    this.applyLayout()
    this.loadTheme(init.theme)
    if (init.folder) this.sidebar.setFolder(init.folder)
    this.drawTabs()
    this.begin(this.tab)
    this.syncState()
    if (init.showFolder) this.sidebar.show('files')
    else void this.sidebar.draw()
    this.editor.focus()
    // Read by the end-to-end tests.
    Object.assign(window, { __app: this })
  }

  private get file(): OpenFile { return this.tab.file }
  private set file(f: OpenFile) { this.tab.file = f }
  get name(): string { return nameOf(this.tab) }
  get dirty(): boolean { return this.tab.left ? this.isUnsaved(this.tab) : this.editor.dirty }

  // Settings and layout ---------------------------------------------------------------------------

  private patch(p: Partial<Settings>): void {
    if (Object.entries(p).every(([k, v]) => this.settings[k as keyof Settings] === v)) return
    // Apply at once; the main process stores it and echoes it to every window.
    Object.assign(this.settings, p)
    this.applyLayout()
    void window.cinnabar.setSettings(p)
  }

  /** Width of the window without the side bar. */
  private get room(): number { return window.innerWidth - (this.settings.sidebarVisible ? $('sidebar').offsetWidth : 0) }
  private get toolboxForm(): ToolboxForm {
    const { toolboxShown, toolboxOpen } = this.settings
    if (!toolboxShown) return null
    if (toolboxOpen && (this.toolboxWanted || this.room >= ROOM_WITH_TOOLBOX)) return 'full'
    return this.toolboxWanted || this.room >= ROOM_WITH_STRIP ? 'strip' : null
  }
  /** `wanted`: whoever asks for it gets it, however narrow the window is. */
  private setToolbox(wanted: boolean, p: Partial<Settings>): void {
    this.toolboxWanted = wanted
    const held = $('toolbox').contains(document.activeElement)
    this.patch(p)
    this.showToolbox()
    if (held && !wanted) this.editor.focus()
  }
  private showToolbox(): void {
    const form = this.toolboxForm
    // Beside the text there would be nothing left of it, so the toolbox lies over it.
    $('toolbox').classList.toggle('over', form === 'full' && this.room < ROOM_BESIDE_TOOLBOX)
    if (this.toolbox.form === form) return
    this.editor.keepPlace(() => { this.toolbox.show(form); document.body.classList.toggle('has-toolbox', !!form) })
    this.status.toolbox.classList.toggle('on', !!form)
    if (this.themeReady) reportFrame(this.themeDark)
    this.pushMenu()
  }

  private applyLayout(): void {
    const s = this.settings
    const sideBar = () => { $('sidebar').hidden = !s.sidebarVisible; document.body.classList.toggle('has-sidebar', s.sidebarVisible) }
    if ($('sidebar').hidden === s.sidebarVisible) this.editor.keepPlace(sideBar)
    else sideBar()
    $('statusbar').hidden = !s.showStatusBar
    document.body.classList.toggle('no-waves', !s.wavedrom)
    // The corner buttons keep their size at every zoom level, so the title bar must too.
    $('titlebar').style.zoom = $('reader-bar').style.zoom = String(1 / s.zoom)
    if (this.themeReady) reportFrame(this.themeDark)
    const size = `${this.reader.on ? Math.round(s.fontSize * LARGER) : s.fontSize}px`
    const own = widthOf(s.textWidth)
    const width = own || this.readerWidth()
    const root = document.documentElement.style
    if (root.fontSize !== size || this.width !== width) {
      this.width = width
      const change = () => {
        root.fontSize = size
        // Not as a variable further up: everything in the document would inherit it, and each step of the slider restyle it all.
        this.editor.view.dom.style.setProperty('max-width', width, 'important')
        $('source').style.setProperty('--text-width', width)
        document.body.classList.toggle('own-width', !!own)
      }
      this.editor.keepPlace(change)
    }
    setAlertsEnabled(s.alerts)
    this.showToolbox()
    this.pushMenu()
  }

  /** While reading, as many letters stand in a line as the theme gives it, although they are larger. */
  private readerWidth(): string {
    if (!this.reader.on) return ''
    const { dom } = this.editor.view
    const { style } = dom
    const own = style.getPropertyValue('max-width')
    style.removeProperty('max-width')
    const px = parseFloat(getComputedStyle(dom).maxWidth)
    if (own) style.setProperty('max-width', own, 'important')
    return px && !getComputedStyle(dom).maxWidth.endsWith('%') ? `${Math.round(px * LARGER)}px` : ''
  }

  /** How the figures of the document in view are counted, and what the menu has been told. */
  private get numbering(): '-' | '.' | null { return (this.editor?.countedBy?.at(-2) ?? null) as '-' | '.' | null }
  private countedBy: '-' | '.' | null = null
  private pushMenu(): void {
    const s = this.settings
    window.cinnabar.setMenuState({
      sourceMode: !!this.editor?.source, readingMode: this.reader.on, focusMode: this.focusMode, typewriterMode: !!this.editor?.typewriter,
      sidebarVisible: s.sidebarVisible, toolboxShown: !!this.toolbox?.form, sidebarMode: s.sidebarMode, fileView: s.fileView, showStatusBar: s.showStatusBar, lineEnding: this.file.lineEnding, numbering: this.countedBy = this.numbering
    })
  }

  private loadTheme(id: string): void {
    // While one theme is still loading there are two; the last is the one asked for.
    const old = [...document.querySelectorAll<HTMLLinkElement>('#theme')]
    if (old.at(-1)?.dataset.id === id) {
      // main.ts has already loaded it.
      if (!this.themeReady && old.at(-1)!.sheet) this.themeShown()
      return
    }
    // Not in force before the old one goes: with each change of style sheets everything is styled again.
    const { link, loaded } = themeLink(id, 'not all')
    void loaded.then((ok) => {
      if (!ok) { if (id !== 'github') this.loadTheme('github'); return }
      if (!link.isConnected) return
      fade(() => {
        const [before, first] = [this.themeDark, !this.themeReady]
        this.editor.keepPlace(() => { link.media = 'all'; for (const x of old) x.remove() })
        this.themeShown()
        return !first && this.themeDark !== before
      })
    })
  }
  private themeShown(): void {
    const dark = paperIsDark()
    document.body.classList.toggle('dark', dark)
    document.documentElement.classList.toggle('dark-paper', dark)
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
    this.themeReady = true
    reportFrame(dark)
    if (this.reader.on) this.applyLayout()
    if (dark !== this.themeDark) { this.themeDark = dark; this.editor.refresh() }
  }

  private listen(): void {
    const { cinnabar } = window
    cinnabar.onCommand((id, arg) => { if (!this.run(id, arg)) this.passOn(id) })
    cinnabar.onSettings((s, theme) => {
      const before = this.settings
      this.settings = s
      this.applyLayout()
      this.loadTheme(theme)
      const layoutOnly = new Set(['zoom', 'colorMode', 'theme', 'darkTheme', 'textWidth', 'sidebarVisible', 'toolboxShown', 'toolboxOpen', 'sidebarMode', 'fileView', 'fileSort', 'fileSortDesc', 'groupByFolder', 'showStatusBar', 'fontSize', 'windowStyle', 'language'])
      const changed = (Object.keys(s) as (keyof Settings)[]).filter((k) => s[k] !== before[k])
      if (changed.includes('alerts')) this.editor.reparse()
      if (changed.includes('language')) void this.menuBar?.load()
      if (changed.some((k) => !layoutOnly.has(k))) this.editor.refresh()
      if (changed.some((k) => /^(file|group|sidebar|collaps)/.test(k))) void this.sidebar.draw()
      this.countSoon()
      this.themePanel?.update()
    })
    cinnabar.onUpdate((s) => this.update.set(s))
    cinnabar.onLoadFile((d) => void this.inTurn(() => this.add(d, { id: d.id, to: { heading: d.heading } })))
    cinnabar.onFileChanged((id, f) => void this.withTab(id, (tab) => this.tellNews(tab, f)))
    cinnabar.onFolderChanged((moved) => { if (moved) void this.sidebar.refresh(); else this.sidebar.written() })
    cinnabar.onFullscreen((on) => { document.body.classList.toggle('fullscreen', on); this.placeTabs() })
    // Hides the placeholder while an input method is composing into the empty document.
    $('content').addEventListener('compositionstart', () => document.body.classList.add('composing'))
    $('content').addEventListener('compositionend', () => document.body.classList.remove('composing'))

    window.addEventListener('keydown', (e) => this.onKey(e), true)
    window.addEventListener('copy', (e) => this.onCopy(e), true)
    // When a field goes away with the focus in it, typing would lead nowhere: the text takes it.
    window.addEventListener('focusout', () => setTimeout(() => {
      if (document.activeElement === document.body && document.hasFocus() && !document.querySelector('dialog[open], .menu-panel')) this.editor.focus()
    }))
    window.addEventListener('blur', () => { if (this.settings.autoSave && this.file.path && this.dirty) void this.save({ quiet: true }) })
    for (const id of ['content', 'source']) $(id).addEventListener('scroll', () => this.placeSoon(), { passive: true })
    window.addEventListener('beforeunload', () => this.keepPlace())
    // The size of a picture is known when it is there.
    $('content').addEventListener('load', () => this.toolbox.updateSoon(), true)
    window.addEventListener('resize', () => this.showToolbox())
    // So is its share of the text when that gets narrower.
    new ResizeObserver(() => requestAnimationFrame(() => { this.showToolbox(); this.toolbox.updateSoon() })).observe($('content'))
    // Letters typed after a click there belong to the text.
    $('statusbar').addEventListener('mousedown', (e) => e.preventDefault())
    $('content').addEventListener('contextmenu', (e) => void this.contextMenu(e))
    $('source').addEventListener('contextmenu', () => void window.cinnabar.popupMenu([{ role: 'cut', label: tr('剪切', 'Cut') }, { role: 'copy', label: tr('复制', 'Copy') }, { role: 'paste', label: tr('粘贴', 'Paste') }, { separator: true }, { role: 'selectAll', label: tr('全选', 'Select All') }]))
    // Files dropped outside the text open instead of navigating.
    document.addEventListener('dragover', (e) => e.preventDefault())
    document.addEventListener('drop', (e) => {
      if (e.defaultPrevented) return
      e.preventDefault()
      for (const f of e.dataTransfer?.files ?? []) { const p = cinnabar.pathForFile(f); if (MARKDOWN_FILE.test(p)) cinnabar.openPath(p, false) }
    })
    this.footnoteTips()
    linkPeek($('content'), {
      current: () => this.file.path,
      theme: () => document.getElementById('theme')!.dataset.id!,
      render: (x) => {
        const { doc } = parseMarkdown(x.text)
        const { refs, notes } = collectRefs(parseMarkdown(x.defs).doc)
        const src = (s: string) => resolveSrc(s, { docPath: x.path, rootUrl: null })
        return docToHtml(doc, { ...this.editor.htmlOptions(false, src), inline: { ...this.editor.inline(), refs, notes }, equations: undefined })
      },
      figureAt: (x, y) => {
        const found = this.editor.mentionAt(x, y)
        if (!found) return null
        const { to, mention, range } = found
        return {
          range, name: calledIn(to), note: to.number === mention.number ? '' : tr(`文中写的还是 ${mention.text}，校对里可以一次改过来`, `The text still says ${mention.text}; proofreading can change them all at once`),
          html: () => this.editor.figureHtml(to), go: () => { if (this.reader.on) this.reader.remember(); this.editor.showBlock(to.pos) }
        }
      },
      within: (address, words) => {
        const to = this.editor.leadsTo(address)
        const said = /(?:[图表]\s?|[(（]\s?)(\d[\d.-]*)/.exec(words)?.[1]
        const none = async () => ({ text: '', html: '' })
        if (!to) return { name: '', note: tr(`没有叫“${readable(address)}”的标题或图注`, `There is no heading or caption “${readable(address)}”`), html: none }
        if ('heading' in to) return { name: to.heading.text, note: '', html: none }
        if ('formula' in to) return { name: `${tr('公式', 'Formula')} ${to.formula}`, note: '', html: none }
        const { figure } = to
        return { name: figure.number ? calledIn(figure) : '', note: said && figure.number && said !== figure.number.replace(/^附/, '') ? tr(`文中写的是 ${said}，校对里可以改过来`, `The text says ${said}; proofreading can change it`) : '', html: () => this.editor.figureHtml(figure) }
      }
    })
    relayScrolling($('content'))
  }

  /** What can be done with a time that has been measured on a timing diagram. Its source is only at hand while one writes. */
  private waveOffers(): Offer[] {
    const copy: Offer = { id: 'copy', label: tr('复制', 'Copy'), run: (m) => { window.cinnabar.writeClipboard({ text: m.text }); toast(tr('已复制：', 'Copied: ') + m.text) } }
    if (this.reader.on || this.version) return [copy]
    const change = (m: Measured, how: (code: string) => string) => {
      const done = this.editor.changeSource(m.svg, (code) => { const next = how(code); return next !== code && readable(next) ? next : code })
      if (!done) toast(tr('源码的写法比较特别，没有改动', 'The source is written in an unusual way; nothing was changed'))
    }
    const readable = (code: string) => { try { const w = readWave(code); timeline(w); return !!w } catch { return false } }
    return [
      { id: 'zoom', label: tr('放大这一段', 'Enlarge this'), run: (m) => { if (m.to) change(m, (code) => setField(code, 'zoom', zoomFor(m.plan, m.from.t, m.to!.t))) } },
      { id: 'span', label: tr('标成尺寸线', 'Mark it'), run: (m) => { if (m.to) change(m, (code) => addTo(code, 'timing', spanFor(m.plan, m.from, m.to!, m.grain, namesOf(readWave(code))))) } },
      copy
    ]
  }
  private measuredWave(svg?: Element | null): Measured | null { return this.reader.measured ?? (this.reader.on ? null : this.waves.measured(svg)) }
  /** Ctrl+C with nothing selected takes along what has been measured on a diagram in view. */
  private onCopy(e: ClipboardEvent): void {
    const target = e.target as HTMLElement
    if (!getSelection()!.isCollapsed || target.closest?.('input,textarea,select,dialog') || !this.reader.on && !this.editor.source && !this.editor.view.state.selection.empty) return
    const m = this.editor.source || pickedKey.getState(this.editor.view.state) ? null : this.measuredWave()
    if (!m) return
    e.preventDefault()
    e.stopImmediatePropagation()
    e.clipboardData!.setData('text/plain', m.text)
    toast(tr('已复制：', 'Copied: ') + m.text)
  }

  private onKey(e: KeyboardEvent): void {
    if (e.isComposing) return
    const id = this.keys.get(eventKey(e))
    const target = e.target as HTMLElement
    const inField = target.matches('input,textarea,select') || !!target.closest('dialog')
    if (e.key === 'Escape' && !id && this.find.isOpen && !inField) { this.find.close(); return }
    const inList = !!target.closest('#history')
    if (e.key === 'Escape' && !id && this.historyOpen && (inList || !target.closest('dialog, #find-bar, #sidebar'))) {
      // Back to the present first, and then the list goes.
      if (this.version) { e.preventDefault(); void this.showVersion(null); return }
      if (inList) { this.run('history'); return }
    }
    if (e.key === 'Escape' && !id && !inField && !document.querySelector('.menu-panel') && this.waves.clear()) { e.preventDefault(); e.stopPropagation(); return }
    if (this.reader.on && !inField && !document.querySelector('.menu-panel') && this.reader.key(e)) { e.preventDefault(); e.stopPropagation(); return }
    if (!id || (inField && !GLOBAL.has(id))) return
    // The dialog belongs to the document below it.
    if (target.closest('dialog') && ABOUT_TABS.has(id)) { e.preventDefault(); return }
    if (this.run(id) === false && PASS_THROUGH.has(id)) return
    e.preventDefault()
    e.stopPropagation()
  }

  // Document state --------------------------------------------------------------------------------

  /** What has been found belongs to the text as it was read. */
  private proofSoon = debounce(() => this.proof.refresh(), 400, 2000)
  private onChange(doc: boolean): void {
    if (doc) {
      this.syncState()
      this.countSoon()
      if (this.historyOpen) this.historySoon()
      this.draftSoon()
      if (this.settings.autoSave && this.file.path) this.autoSaveSoon()
      if (this.find?.isOpen) this.recountSoon()
      this.proofSoon()
      this.numbersSoon()
    } else this.countSoon()
    this.placeSoon()
    this.sidebar?.setActiveHeading(this.editor.currentHeading())
    this.status.source.classList.toggle('on', !!this.editor?.source)
    this.toolbox?.updateSoon()
    if (this.reader?.on) { if (doc && !this.editor.view.state.doc.textContent) this.leaveReader(); else this.reader.changed() }
  }

  /** Whether its captions count by chapter and its pictures do not, for the document in view, since it was first looked at. */
  private twoWays: { id: string; now: boolean } | null = null
  private numbersSoon = debounce(() => {
    if (this.editor.source || this.tab.left) return
    if (this.numbering !== this.countedBy) this.pushMenu()
    const [before, now] = [this.twoWays, { id: this.tab.id, now: this.editor.countsTwoWays }]
    this.twoWays = now
    if (!now.now || before?.id !== now.id || before.now) return
    this.aboutThis?.remove()
    this.aboutThis = toast(tr('这篇的图注按章编号，新图却是从头连着数的', 'The captions here count by chapter, the new picture does not'), { label: tr('都按章编号', 'Count all by chapter'), run: () => this.countBy('-') }, 12_000)
  }, 300)
  /** Figures, tables and formulas by chapter, or through the whole text. */
  private countBy(sep: '-' | '.' | null): void {
    const { left, apart, undo } = this.editor.countBy(sep)
    this.pushMenu()
    this.proof.refresh()
    this.aboutThis?.remove()
    const back = { label: tr('撤销', 'Undo'), run: () => { if (!undo()) toast(tr('文档后来又改过，请用 Ctrl+Z', 'The text has changed since; press Ctrl+Z')) } }
    const said = sep ? tr(`图、表、公式按章编号了，写成“图 ${this.editor.countedBy}”`, `Figures, tables and formulas count by chapter now, as Figure ${this.editor.countedBy}`) : tr('图、表、公式从头连着编号了', 'Figures, tables and formulas are counted through the whole text now')
    const rest = [apart && tr(`有 ${apart} 个编号不挨着图或表，没有动`, `${apart} ${apart > 1 ? 'numbers stand' : 'number stands'} beside no figure or table and ${apart > 1 ? 'were' : 'was'} left alone`), left && tr(`正文里有 ${left} 处拿不准，没有动`, `${left} ${left > 1 ? 'places' : 'place'} in the text may mean something else`)].filter(Boolean)
    this.aboutThis = toast([said, ...rest].join(tr('；', '; ')), left ? { label: tr('看看', 'Look'), run: () => { if (this.run('proofread')) this.proof.choose('number') } } : back, 10_000)
  }

  /** A message whose button changes the document in view, and must not be there any more when that is another one. */
  private aboutThis: HTMLElement | null = null
  /** A figure was put in or taken out, and the text speaks of those behind it by their old numbers. Nothing is changed unless somebody says so. */
  private tellNumbers(count: number, loose: number): void {
    this.aboutThis?.remove()
    // Those of which it is not sure that they mean a figure, one by one.
    const look = { label: tr('看看', 'Look'), run: () => { if (this.run('proofread')) this.proof.choose('number') } }
    if (count) this.aboutThis = toast(tr(`后面的编号变了，文中有 ${count} 处写的还是旧号`, `The numbers behind it have changed; ${count} ${count > 1 ? 'places' : 'place'} in the text still ${count > 1 ? 'have' : 'has'} the old one`), {
      label: tr('改过来', 'Update'), run: () => {
        this.editor.putRight('number', new Map(), () => false)
        this.proof.refresh()
        if (loose) this.aboutThis = toast(tr(`改好了 ${count} 处，还有 ${loose} 处拿不准`, `${count} changed; ${loose} may mean something else`), look)
        else this.aboutThis = toast(tr('改好了。换成链接，以后会自己跟着变', 'Changed. As links they would follow by themselves'), { label: tr('换成链接', 'Make links'), run: () => this.linkNumbers() }, 8000)
      }
    }, 12_000)
    else if (loose) this.aboutThis = toast(tr(`后面的编号变了，文中有 ${loose} 处可能要跟着改`, `The numbers behind it have changed; ${loose} ${loose > 1 ? 'places' : 'place'} in the text may have to follow`), look, 12_000)
  }
  /** Numbers written by hand become links, which say what they mean. */
  private linkNumbers(): void {
    const { count, left, formulas, undo } = this.editor.linkNumbers()
    this.proof.refresh()
    const rest = left ? tr(`；还有 ${left} 处拿不准，没有动`, `; ${left} may mean something else and ${left > 1 ? 'were' : 'was'} left alone`) : ''
    if (!count && this.editor.hasLabels()) { this.aboutThis = toast(tr('没有手写的图号可以换。公式的编号还是 LaTeX 的写法，别的编辑器不一定显示得出来', 'There are no numbers written by hand that could become links. The formulas have labels of LaTeX, which other editors may not show') + rest, { label: tr('换成通用写法', 'Write as \\tag'), run: () => this.spellNumbers() }, 8000); return }
    if (!count) { toast(left ? tr(`有 ${left} 处拿不准说的是不是本文的图，没有动`, `${left} may mean something else and ${left > 1 ? 'were' : 'was'} left alone`) : tr('没有手写的图号可以换。认得准的才换，已经是链接的不用换。', 'There are no numbers written by hand that could become links.')); return }
    const also = formulas ? tr(`；${formulas} 个公式的编号改写成了 \\tag，别的编辑器也能显示`, `; ${formulas} ${formulas > 1 ? 'formulas have their numbers' : 'formula has its number'} as \\tag, which other editors show as well`) : ''
    toast(tr(`${count} 处换成了链接，编号以后自己跟着变${also}${rest}`, `${count} ${count > 1 ? 'numbers are links now and follow' : 'number is a link now and follows'} by themselves${also}${rest}`), { label: tr('撤销', 'Undo'), run: () => { if (!undo()) toast(tr('文档后来又改过，请用 Ctrl+Z', 'The text has changed since; use Ctrl+Z')); this.proof.refresh() } }, 8000)
  }
  /** `\label` and `\eqref` become what other programs show as well. */
  private spellNumbers(): void {
    const { formulas, links, undo } = this.editor.spellNumbers()
    this.proof.refresh()
    if (!formulas && !links) { toast(tr('公式编号已经是通用的写法，不用换。', 'The numbers of the formulas are written so that every program reads them already.')); return }
    toast(tr(`${formulas} 个公式的编号写成了 \\tag${links ? `，${links} 处引用换成了链接` : ''}`, `${formulas} numbers written as \\tag${links ? `, ${links} references as links` : ''}`), { label: tr('撤销', 'Undo'), run: () => { if (!undo()) toast(tr('文档后来又改过，请用 Ctrl+Z', 'The text has changed since; use Ctrl+Z')); this.proof.refresh() } }, 8000)
  }
  private historySoon = debounce(() => void this.listVersions(), 500, 2000)
  private tellState(): void {
    const { tab, dirty, name } = this
    tab.unsaved = dirty
    if (dirty) tab.temp = false
    window.cinnabar.setDocState({ id: tab.id, dirty, title: `${dirty ? '• ' : ''}${name} - Cinnabar` })
    this.menuBar?.setTitle(name, dirty)
    this.drawTabs()
  }
  private syncState = debounce(() => this.tellState(), 30)
  private countSoon = debounce(() => {
    const { all, selection } = docStats(this.editor.document, this.editor.source ? null : this.editor.view.state.selection, this.editor.inlineOptions(), this.settings.readingSpeed)
    this.status.words.textContent = selection ? tr(`${selection.words} / ${all.words} 字`, `${selection.words} / ${all.words} words`) : tr(`${all.words} 字`, `${all.words} words`)
  }, 150)
  private recountSoon = debounce(() => this.find.updateCount(), 200)
  private autoSaveSoon = debounce(() => { if (this.dirty && this.file.path) void this.save({ quiet: true }) }, 1500)
  private draftSoon = debounce(() => {
    if (this.dirty) window.cinnabar.saveDraft({ id: this.tab.id, path: this.file.path, content: this.editor.getText(), time: Date.now(), of: basis(this.file) })
    else window.cinnabar.removeDraft(this.tab.id)
    // Somebody who writes without a pause must not lose all of it.
  }, 2000, 20_000)

  private dropDraft(): void {
    this.draftSoon.cancel()
    window.cinnabar.removeDraft(this.tab.id)
  }

  /** Shows a document for the first time. */
  private begin(tab: Tab): void {
    const { file, draft, text, moved, clean, silent } = tab.fresh!
    tab.fresh = null
    if (clean) this.editor.load(draft!.content)
    else if (draft) this.recover(draft, file, !moved, !!silent)
    else this.editor.load(text ?? file?.content ?? '')
    // The names fit the text as it was saved, not a draft that goes on from there.
    if (draft && file) this.images.adopt(true, parseMarkdown(file.content).doc)
    else this.images.adopt()
    if (!draft || moved) this.returnToPlace()
  }

  private recover(draft: Draft, file: DocFile | null, say: boolean, silent: boolean): void {
    this.editor.load(draft.content)
    if (file) this.file = about(file)
    if (file && file.content.replace(/\r\n?/g, '\n') === draft.content && file.lineEnding === (draft.of ?? file).lineEnding) { this.dropDraft(); return }
    // A file changed since must not be overwritten unasked: if the time is another one, saving asks. No file has mtime 0.
    this.file = { ...this.file, ...draft.of, mtime: !file ? silent && draft.of?.mtime || 0 : draft.of?.mtime ?? (file.mtime > draft.time ? 0 : file.mtime) }
    this.editor.markUnsaved()
    if (say) toast(tr('已恢复上次未保存的内容', 'Recovered unsaved changes from last time') + (!draft.path || file ? '' : silent ? tr('。原来的文件现在读不到：它所在的电脑或驱动器没有回应。', '. The file itself cannot be read now: the computer or drive it is on does not answer.') : tr('。原来的文件已被删除或移动。', '. The file itself was deleted or moved.')))
  }

  private keepPlace(): void { if (this.file.path && !this.tab.left) keepPlaceOf(this.file.path, this.editor.place) }
  private placeSoon = debounce(() => this.keepPlace(), 400)
  private returnToPlace(): void {
    const place = this.file.path && placeOf(this.file.path)
    if (place) this.editor.place = place
  }

  /** Shows the file as it is on disk, without what was changed here. */
  private reload(f: DocFile): void {
    this.keepPlace()
    if (this.dirty) this.keepText(this.tab, this.editor.getText())
    this.dropDraft()
    this.autoSaveSoon.cancel()
    this.file = about(f)
    this.tab.gone = false
    this.editor.load(f.content)
    this.images.adopt()
    if (this.find.isOpen) this.find.apply()
    this.pushMenu()
    this.syncState()
    this.editor.focus()
    this.returnToPlace()
  }

  private setPath(tab: Tab, path: string): void {
    const before = tab.file.path
    if (before) movePlaces(before, path)
    tab.file.path = path
    for (const x of tab.later) { const f = 'file' in x ? x.file : x.saved; if (f) f.path = path }
    if (tab !== this.tab || tab.left) {
      if (tab.fresh?.file) tab.fresh.file.path = path
      else tab.movedFrom ??= before
      if (tab === this.tab) { this.syncState(); void this.sidebar.draw() } else this.drawTabs()
      return
    }
    if (before) this.images.moved(before, path)
    this.editor.refresh()
    this.syncState()
    void this.sidebar.draw()
  }

  // Tabs ------------------------------------------------------------------------------------------

  /** What changes the document in view, and questions about it, come one after the other. */
  private turn: Promise<unknown> = Promise.resolve()
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = this.turn.then(work)
    this.turn = done.catch((e: Error) => { console.error(e); toast(e.message) })
    return done
  }
  /** Work that goes on with the document in view after a wait. No other one is shown before it is done. */
  private held = new Set<Promise<unknown>>()
  private hold<T>(work: Promise<T>): Promise<T> {
    this.held.add(work)
    return work.finally(() => this.held.delete(work))
  }

  private makeTab(fresh: Fresh, id: string = crypto.randomUUID(), temp = false): Tab {
    const file = fresh.file ? about(fresh.file) : { path: fresh.draft?.path ?? null, encoding: 'utf-8', bom: false, lineEnding: this.settings.defaultLineEnding, mtime: 0 }
    return { id, file, gone: !!fresh.draft?.path && !fresh.file && !fresh.silent, lost: null, temp, unsaved: !!fresh.draft && !fresh.clean, used: 0, fresh, left: null, later: [], folder: null, fromSource: false, movedFrom: null }
  }
  /** By the time it is its turn, the tab may have been closed. */
  private withTab(id: string, work: (tab: Tab) => Promise<unknown>): Promise<unknown> {
    return this.inTurn(async () => { const tab = this.tabs.find((t) => t.id === id); if (tab) await work(tab) })
  }
  private textOf(tab: Tab): string { return tab.left ? this.editor.textOf(tab.left.sheet) : tab === this.tab ? this.editor.getText() : tab.fresh?.text ?? tab.fresh?.draft?.content ?? '' }
  private isUnsaved(tab: Tab): boolean { return tab === this.tab && !tab.left ? this.dirty : tab.unsaved || newsOf(tab) === null || tab.later.some((x) => !('file' in x) && !x.saved) }

  private drawTabs(): void {
    const many = this.tabs.length > 1
    this.menuBar?.setTabs(many ? this.tabs.length : 0)
    if (many !== document.body.classList.contains('has-tabs')) {
      document.body.classList.toggle('has-tabs', many)
      if (this.themeReady) reportFrame(this.themeDark)
    }
    this.tabBar.set(this.tabs.map((t) => ({ id: t.id, name: nameOf(t), path: t.file.path, temp: t.temp, unsaved: t === this.tab ? t.unsaved : this.isUnsaved(t) })), this.tab.id)
  }
  /** Beside the menus if there is a title bar of our own, or in a row above the text. */
  private placeTabs(): void {
    const inBar = !!this.menuBar && !document.body.classList.contains('fullscreen')
    if (document.body.classList.contains('tabs-in-bar') === inBar) return
    document.body.classList.toggle('tabs-in-bar', inBar)
    if (inBar) $('titlebar').querySelector('.titlebar-title')!.after($('tabs')); else $('main').before($('tabs'))
  }
  private keep(tab: Tab): void { tab.temp = false; this.drawTabs() }

  /** Waits for what is still being done to the document in view, such as an upload. */
  private async finish(): Promise<void> {
    if (!this.saving && !this.held.size) return
    const note = setTimeout(() => toast(tr('正在完成刚才的操作…', 'Finishing what was begun…')), 800)
    while (this.saving || this.held.size) await Promise.allSettled([this.saving, ...this.held])
    clearTimeout(note)
  }

  /** Puts the document in view aside. With `drop` it is not needed any more. */
  private async leave(drop = false): Promise<void> {
    // It was put aside when an earlier version took its place.
    if (this.tab.left) return
    await this.finish()
    const { tab } = this
    if (!drop && this.settings.autoSave && tab.file.path && this.dirty) await this.save({ quiet: true })
    this.images.endPreview()
    this.keepPlace()
    this.placeSoon.cancel()
    this.autoSaveSoon.cancel()
    this.syncState.cancel()
    if (drop) this.draftSoon.cancel()
    else { this.draftSoon.flush(); this.tellState() }
    tab.folder = this.sidebar.folder
    tab.left = { sheet: this.editor.leave(), pictures: this.images.take() }
  }

  private async enter(tab: Tab): Promise<void> {
    this.tab = tab
    this.aboutThis?.remove()
    this.wanted++
    this.setVersion(null)
    tab.used = ++this.clock
    const { left, movedFrom, later, file: { path } } = tab
    tab.left = tab.movedFrom = null
    tab.later = []
    // First, because the row of tabs may come or go with it, and the text has another height then.
    this.drawTabs()
    if (left) {
      this.images.put(left.pictures)
      this.editor.resume(left.sheet)
      if (movedFrom && path) { this.images.moved(movedFrom, path); this.editor.refresh() }
    } else this.begin(tab)
    // What is read is the page. A tab that was read and left goes back to its source as soon as it is shown for writing.
    if (this.reader.on) this.outOfSource()
    else this.backToSource()
    const { folder } = this.sidebar
    if (path && !(folder && isInside(path, folder))) this.sidebar.setFolder(tab.folder && isInside(path, tab.folder) ? tab.folder : dirname(path))
    else void this.sidebar.draw()
    this.find.reapply()
    this.syncState.cancel()
    this.tellState()
    this.pushMenu()
    this.toolbox.updateSoon()
    if (!$('history').contains(document.activeElement)) this.editor.focus()
    if (this.historyOpen) void this.listVersions()
    // One after the other, as if it had been in view.
    for (const [i, x] of later.entries()) await ('file' in x ? this.externalChange(x.file) : this.followMoved(x, i === later.length - 1))
  }

  private async showNow(tab: Tab): Promise<void> {
    if (tab === this.tab && !tab.left) return
    await this.leave()
    await this.enter(tab)
  }

  // Reading ---------------------------------------------------------------------------------------

  /** Shows nothing but the text, which is the document itself: what is unsaved is read as well. */
  private async startReading(): Promise<void> {
    this.waves.clear()
    if (this.reader.on) return
    // The present document, not an earlier version of it.
    await this.showNow(this.tab)
    this.outOfSource()
    if (!this.editor.view.state.doc.textContent) { this.tab.fromSource = false; toast(tr('这篇还没有内容。', 'There is nothing to read yet.')); return }
    this.find.close()
    this.setReading(true)
  }
  private leaveReader(): void {
    if (!this.reader.on) return
    this.setReading(false)
    this.backToSource()
  }
  private outOfSource(): void { if (this.editor.source) { this.flipSource(); this.tab.fromSource = true } }
  private backToSource(): void { if (this.tab.fromSource) { this.tab.fromSource = false; if (!this.editor.source) this.flipSource() } }
  private flipSource(): void {
    this.editor.toggleSource()
    if (this.find.isOpen) this.find.apply()
    this.countSoon()
    this.pushMenu()
    this.toolbox.update()
  }
  private setReading(on: boolean): void {
    this.editor.keepPlace(() => {
      document.body.classList.toggle('reader', on)
      this.reader.show(on)
      this.applyLayout()
    })
    this.editor.setReader(on)
    this.reader.changed()
    this.pushMenu()
  }

  // Earlier versions ------------------------------------------------------------------------------

  /** Keeps a text of a document that is about to go. With `next`, only if that differs enough. */
  private keepText(tab: Tab, text: string, next?: string): void {
    const { path, mtime } = tab.file
    if (path) void window.cinnabar.keepVersion(path, text, next === undefined ? Date.now() : mtime, next).catch(console.error)
  }

  /** The versions of a file, if one is given, only when its document could be opened. */
  private async openHistory(open: boolean, path = this.file.path): Promise<void> {
    if (path !== this.file.path && !samePath(path, this.file.path)) return
    if (!open && this.tab.left) await this.showNow(this.tab)
    this.historyOpen = open
    this.history.setOpen(open)
    // It is a part of the side bar.
    if (open && !this.settings.sidebarVisible) { this.editor.keepPlace(() => this.patch({ sidebarVisible: true })); void this.sidebar.draw() }
    if (open) { await this.listVersions(); this.history.focus() } else this.editor.focus()
  }
  private async listVersions(): Promise<void> {
    if (!this.historyOpen) return
    const { tab } = this
    const { path } = tab.file
    const found = path ? await window.cinnabar.versions(path) : null
    if (tab !== this.tab) return
    const text = this.textOf(tab)
    this.history.set({ versions: found?.versions ?? [], file: this.dirty ? found?.file ?? null : null, chars: found && countChars(text), on: this.settings.keepHistory })
  }

  private showVersion(entry: DocVersion | null): Promise<void> {
    const wanted = ++this.wanted
    return this.inTurn(async () => {
      const { tab } = this
      // Another one was chosen since, or another document.
      if (wanted !== this.wanted || !this.historyOpen) return
      if (!entry) { await this.showNow(tab); return }
      const text = await window.cinnabar.versionText(tab.file.path!, entry.id)
      if (text === null) { toast(tr('这个版本已经不在了。', 'This version is no longer there.')); await this.listVersions(); return }
      const { place, inView } = this.editor
      await this.leave()
      this.setVersion({ entry, text, changes: [], at: -1 })
      this.peek(place, inView)
      this.find.reapply()
      this.pushMenu()
    })
  }
  private peek(place: Place | null, inView: InView): void {
    const { version } = this
    if (!version) return
    version.changes = this.editor.peek(version.text, this.tab.left!.sheet, this.history.marked)
    this.editor.place = place ?? { caret: 0, block: 0, above: 0 }
    if (!place) $('content').scrollTop = 0
    this.editor.keepStill(inView)
    version.at = -1
    this.stepChange(0)
  }
  private setVersion(v: App['version']): void {
    this.version = v
    document.body.classList.toggle('has-version', !!v)
    // Nothing has the caret that this mode follows.
    document.body.classList.toggle('on-focus-mode', this.focusMode && !v)
    this.toolbox.rest(!!v)
    this.history.show(v?.entry ?? null)
  }
  private stepChange(by: -1 | 0 | 1): void {
    const { version } = this
    if (!version) return
    version.at = this.editor.stepTo(version.changes, version.at, by)
    this.history.counted(version.at, version.changes.length)
  }

  /** Writes the version in view into the document. Its present text becomes a version as well. */
  private async restore(): Promise<void> {
    const { version, tab } = this
    if (!version) return
    const { place, inView } = this.editor
    // Its pictures and links may have got other names while it was in view.
    version.text = await window.cinnabar.versionText(tab.file.path!, version.entry.id) ?? version.text
    await this.showNow(tab)
    // News about the file may have come up with it, and a question.
    if (tab !== this.tab || tab.left) return
    const { editor } = this
    const now = editor.getText()
    if (now === version.text) { toast(tr('现在的内容和这一版相同。', 'The document reads the same as this version.')); return }
    if (tab.file.path) await window.cinnabar.keepVersion(tab.file.path, now, this.dirty ? Date.now() : tab.file.mtime)
    const { doc } = editor.view.state
    const write = (text: string) => { editor.replaceText(text); editor.compareSpelling(); this.onChange(true) }
    write(version.text)
    // Written in another way, it can still read the same, and then there is no step to undo.
    const alike = !editor.source && editor.view.state.doc === doc
    if (!this.editor.source) { this.images.adopt(false); if (place) this.editor.place = place; this.editor.keepStill(inView) }
    this.editor.focus()
    toast(tr('已恢复到', 'Restored: ') + versionName(version.entry), { label: tr('撤销', 'Undo'), run: () => void this.withTab(tab.id, async () => {
      // Another document may be in view by now.
      await this.showNow(tab)
      if (tab !== this.tab || tab.left) return
      if (alike && editor.getText() === version.text) write(now); else this.run('undo')
    }) })
  }

  /**
   * Opens a document in a tab of its own, to the right of the one in view. It takes the place of `instead`, otherwise
   * of an empty text without a name and, with `temp`, of the one that was clicked before; not so with `beside`.
   */
  private async add(fresh: Fresh, o: { id?: string; temp?: boolean; over?: boolean; to?: Spot; beside?: boolean; instead?: Tab; guide?: string } = {}): Promise<Tab> {
    const tab = this.makeTab(fresh, o.id, o.temp)
    tab.guide = o.guide
    await this.leave()
    const { left, file, unsaved } = this.tab
    const text = left!.sheet.source?.state.doc.length ?? left!.sheet.state.doc.content.size - 2
    const old = o.beside ? undefined : o.instead ?? (!file.path && !unsaved && text <= 0 ? this.tab : o.over ? this.tabs.find((t) => t.temp && !this.isUnsaved(t)) : undefined)
    if (old) { this.tabs.splice(this.tabs.indexOf(old), 1, tab); this.forget(old, false) } else this.tabs.splice(this.tabs.indexOf(this.tab) + 1, 0, tab)
    await this.enter(tab)
    if (o.to) this.jump(o.to)
    return tab
  }

  /** To a place in the document in view that a link or a list has named. */
  private jump({ heading, line, link }: Spot): boolean {
    if (heading && this.editor.jumpTo(heading)) return true
    if (line !== undefined && link) this.editor.jumpToLink(line, link)
    else if (line !== undefined) this.editor.jumpToLine(line)
    else if (heading) toast(tr('找不到标题：', 'Heading not found: ') + readable(heading))
    else return false
    return true
  }

  private forget(tab: Tab, remember: boolean): void {
    window.cinnabar.closeDoc(tab.id, remember)
    window.cinnabar.removeDraft(tab.id)
  }

  /** Closes a tab, with the last one the window. Resolves to false when the user cancels. With `drop` nobody is asked. */
  private async closeNow(tab: Tab, drop = false): Promise<boolean> {
    // Only then it is clear whether something is unsaved.
    if (tab === this.tab) await this.finish()
    if (!drop && this.isUnsaved(tab)) {
      await this.showNow(tab)
      if (!await this.settle()) return false
    }
    if (this.tabs.length === 1) { this.dropDraft(); window.cinnabar.closeWindow(true); return true }
    const rest = this.tabs.filter((t) => t !== tab)
    if (tab === this.tab) {
      await this.leave(true)
      this.tabs = rest
      await this.enter(rest.reduce((a, b) => (b.used > a.used ? b : a)))
    } else { this.tabs = rest; this.drawTabs() }
    this.forget(tab, true)
    this.editor.letGo(docKey(tab))
    return true
  }

  /** Its file was changed, or deleted, by somebody else. */
  private async tellNews(tab: Tab, f: DocFile | null): Promise<void> {
    if (tab === this.tab && !tab.left) { await this.externalChange(f); return }
    if (f && tab.fresh && !tab.fresh.draft) {
      if (tab.fresh.file) this.keepText(tab, tab.fresh.file.content, f.content)
      tab.fresh.file = f
      tab.file = about(f)
      tab.later = []
      this.drawTabs()
      return
    }
    if (!f) {
      tab.temp = false
      // From now on its text is nowhere else.
      const content = tab.fresh?.file && !tab.fresh.draft ? tab.fresh.file.content : this.textOf(tab)
      window.cinnabar.saveDraft({ id: tab.id, path: tab.file.path, content, time: Date.now(), of: basis(tab.file) })
    } else if (newsOf(tab) === null && !tab.unsaved) window.cinnabar.removeDraft(tab.id)
    // Only the last of several in a row matters.
    if (tab.later.at(-1) && 'file' in tab.later.at(-1)!) tab.later.pop()
    tab.later.push({ file: f })
    this.drawTabs()
  }

  private stepTab(by: number): void {
    // As before there were tabs.
    if (this.tabs.length < 2) { window.cinnabar.mainCommand('nextWindow'); return }
    void this.inTurn(() => this.showNow(this.tabs[(this.tabs.indexOf(this.tab) + by + this.tabs.length) % this.tabs.length]))
  }

  /** Takes a tab to a window of its own. */
  private async moveOut(tab: Tab): Promise<void> {
    await this.showNow(tab)
    if (this.tabs.length < 2) return
    await this.leave()
    const { sheet } = tab.left!
    this.tabs = this.tabs.filter((t) => t !== tab)
    const text = { content: this.editor.textOf(sheet), of: basis(tab.file), unsaved: tab.unsaved }
    await this.enter(this.tabs.reduce((a, b) => (b.used > a.used ? b : a)))
    window.cinnabar.removeDraft(tab.id)
    window.cinnabar.moveDoc(tab.id, text)
  }

  private async tabMenu(id: string): Promise<void> {
    const tab = this.tabs.find((t) => t.id === id)
    if (!tab) return
    const { path } = tab.file
    const more = this.tabs.length > 1
    const pick = await window.cinnabar.popupMenu([
      { id: 'close', label: tr('关闭', 'Close') }, { id: 'others', label: tr('关闭其他标签页', 'Close Other Tabs'), enabled: more }, { separator: true },
      ...(tab.temp ? [{ id: 'keep', label: tr('保留此标签页', 'Keep This Tab') }] : []),
      { id: 'window', label: tr('移到新窗口', 'Move to New Window'), enabled: more }, { id: 'history', label: tr('历史版本', 'Version History'), enabled: !!path }, { separator: true },
      { id: 'copyPath', label: tr('复制文件路径', 'Copy File Path'), enabled: !!path }, { id: 'reveal', label: tr('打开文件位置', 'Reveal in Explorer'), enabled: !!path }, { id: 'sidebar', label: tr('在侧边栏中显示', 'Reveal in Sidebar'), enabled: !!path }
    ])
    // Meanwhile it may have been closed.
    if (!pick || !this.tabs.includes(tab)) return
    if (pick === 'close') await this.withTab(id, () => this.closeNow(tab))
    else if (pick === 'others') await this.inTurn(async () => { for (const t of this.tabs.filter((x) => x !== tab)) if (!await this.closeNow(t)) return })
    else if (pick === 'keep') this.keep(tab)
    else if (pick === 'window') await this.withTab(id, () => this.moveOut(tab))
    else if (pick === 'history') await this.withTab(id, async () => { await this.showNow(tab); await this.openHistory(true) })
    else if (pick === 'copyPath') window.cinnabar.writeClipboard({ text: path! })
    else if (pick === 'reveal') window.cinnabar.reveal(path!)
    else { await this.withTab(id, () => this.showNow(tab)); this.sidebar.reveal(path!) }
  }

  /** Whether the document in view may go, after asking about unsaved text. Resolves to false when the user cancels. */
  private async settle(): Promise<boolean> {
    // No question about text that is just being saved.
    await this.saving?.catch(() => false)
    if (!this.dirty) return true
    // When saving fails, go on to the question: it offers to leave without saving.
    if (this.settings.autoSave && this.file.path && !this.tab.gone && await this.save() && !this.dirty) return true
    const choice = await window.cinnabar.confirmDiscard(this.name)
    if (choice === 'cancel') return false
    // What was typed meanwhile is asked about again.
    if (choice === 'save') return await this.save() && this.settle()
    return true
  }

  /** Files that are being read, by path in lower case, and the last one that was clicked. */
  private opening = new Map<string, { temp: boolean }>()
  private clicked = ''
  private async openPath(path: string, { newWindow, temp = false, ...to }: { newWindow?: boolean; temp?: boolean } & Spot = {}): Promise<void> {
    const key = path.toLowerCase()
    const open = this.tabs.find((t) => samePath(t.file.path, path))
    if (open) {
      if (!temp) this.keep(open)
      await this.inTurn(async () => {
        if (this.tabs.includes(open)) await this.showNow(open)
        if (!this.jump(to)) this.editor.focus()
      })
      return
    }
    if (newWindow) { window.cinnabar.openPath(path, true); return }
    if (temp) this.clicked = key
    // The second click of a double click.
    const coming = this.opening.get(key)
    if (coming) { coming.temp &&= temp; return }
    const how = { temp }
    this.opening.set(key, how)
    try {
      const id = crypto.randomUUID()
      const file = await window.cinnabar.openFile(id, path)
      if (!file) return
      // A large file can take longer than the one clicked after it.
      if (how.temp && this.clicked !== key) { window.cinnabar.closeDoc(id, false); return }
      // A double click ends the same way however fast it is: the file takes the temporary tab, and stays.
      const tab = await this.inTurn(() => this.add({ file }, { id, temp: how.temp, over: temp, to }))
      if (tab.temp && !how.temp) this.keep(tab)
    } finally { this.opening.delete(key) }
  }

  /** Saves one at a time: a request made during a save waits, then writes what was typed since. */
  async save(o: SaveOptions = {}): Promise<boolean> {
    // Whether links have to follow what was just moved is asked of the files as they lie: a save that gives pictures other names
    // meanwhile makes one that went along look as if it had stayed behind, and the user is asked about a link that is right.
    await this.following
    // Never the version in view in place of the document.
    if (o.quiet && this.tab.gone || this.tab.left) return false
    while (this.saving) {
      await this.saving.catch(() => false)
      if (!this.dirty && !o.as && !o.gather) return true
    }
    this.saving = this.write(o)
    const { tab } = this
    try {
      const done = await this.saving
      // For whoever has asked for it. What is saved by itself every few seconds would be a flicker.
      if (done && !o.quiet) { this.tabBar.press(tab.id); if (tab === this.tab) this.menuBar?.press() }
      return done
    } finally { this.saving = null }
  }

  /** For work on files that no save may meet: it would write to the old name of one that is just being renamed. */
  private async still<T>(work: () => Promise<T>): Promise<T> {
    while (this.saving) await this.saving.catch(() => false)
    this.draftSoon.flush()
    const done = work()
    this.saving = done.then(() => false, () => false)
    try { return await done } finally { this.saving = null }
  }

  private async write(o: SaveOptions): Promise<boolean> {
    const before = this.file.path
    const undoNames = before && !o.as ? await (o.gather ? this.images.gather() : this.images.arrange()) : null
    if (o.gather && !undoNames) return false
    const content = this.editor.getText()
    const hadPath = !!before
    const title = this.editor.headings[0]?.text.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').trim().slice(0, 60)
    const r = await window.cinnabar.save({
      id: this.tab.id, path: this.file.path, content, encoding: this.file.encoding, bom: this.file.bom, lineEnding: this.file.lineEnding, mtime: this.file.mtime,
      saveAs: !!o.as, force: o.force, back: this.tab.gone, amends: o.amends, suggestedName: title || tr('未命名', 'Untitled')
    })
    if (r.ok) {
      this.file = about(r.file)
      this.tab.gone = false
      // Typing may have continued while the file was being written.
      if (this.editor.getText() === content) { this.editor.markSaved(content); this.dropDraft() }
      this.syncState()
      if (this.historyOpen) this.historySoon()
      if (!hadPath || o.as) {
        // What it was saved over may be open too.
        for (const t of this.tabs.filter((x) => x !== this.tab && samePath(x.file.path, r.file.path) && !this.isUnsaved(x))) { this.tabs.splice(this.tabs.indexOf(t), 1); this.forget(t, false) }
        this.syncState.flush()
        if (!this.sidebar.folder) this.sidebar.setFolder(dirname(r.file.path))
        void this.sidebar.refresh()
        // The text now names the copies of the images made for it. Only then is the page drawn for the new place: before, every picture would lead nowhere.
        if ([await this.images.carry(before), !before && this.nearer()].some(Boolean)) await this.write({ quiet: true, amends: true })
      }
      return true
    }
    await undoNames?.().catch(() => { /* the text goes on naming the files as they are now */ })
    if (r.reason === 'conflict') {
      if (o.quiet) return false
      const pick = await window.cinnabar.confirm(tr('磁盘上的文件已被其他程序修改。', 'The file was changed by another program.'), this.file.path ?? '', [tr('覆盖', 'Overwrite'), tr('重新加载', 'Reload'), tr('取消', 'Cancel')], 2)
      if (pick === 0) return this.write({ ...o, force: true })
      if (pick === 1) { const f = await window.cinnabar.openFile(this.tab.id, this.file.path!); if (f) this.reload(f) }
      return false
    }
    if (r.reason === 'gone') {
      await this.externalChange(null)
      if (o.quiet) return false
      const pick = await window.cinnabar.confirm(tr('文件已不在原来的位置，可能它或它所在的文件夹被改名、移动或删除了。', 'The file is no longer where it was. It or its folder may have been renamed, moved or deleted.'), this.file.path ?? '', [tr('仍保存到这里', 'Save Here Again'), tr('另存为…', 'Save As…'), tr('取消', 'Cancel')], 1)
      return pick === 2 ? false : this.write({ as: pick === 1 })
    }
    if (r.reason === 'error' && r.mtime) this.file.mtime = r.mtime
    if (r.reason === 'error') toast(tr('保存失败：', 'Could not save: ') + r.message)
    return false
  }

  private async externalChange(f: DocFile | null): Promise<void> {
    if (!f) { if (!this.tab.gone) this.tab.lost = this.dirty ? null : this.editor.getText(); this.tab.gone = true; this.tab.temp = false; toast(tr('文件已被删除或移动，内容仍保留在此窗口中。', 'The file was deleted or moved. Its text is still open here.')); this.editor.markUnsaved(); this.syncState(); this.draftSoon(); return }
    // The news can be about a file this window has left, also by the time the question below is answered.
    const here = () => f.path.toLowerCase() === this.file.path?.toLowerCase()
    if (!here()) return
    // Some programs delete a file and write it anew. Only what was typed here is worth a question.
    const edited = this.dirty && !(this.tab.gone && this.tab.lost === this.editor.getText())
    this.tab.gone = false
    if (f.content.replace(/\r\n?/g, '\n') === this.editor.getText()) {
      this.file = about(f)
      // It had been deleted, or somebody has written what stands here unsaved.
      if (this.dirty) { this.editor.markSaved(); this.dropDraft(); this.syncState() }
      return
    }
    if (edited) {
      const pick = await window.cinnabar.confirm(tr(`“${this.name}”已被其他程序修改，是否重新加载？`, `"${this.name}" was changed by another program. Reload it?`), tr('重新加载会丢弃当前未保存的更改。', 'Reloading discards your unsaved changes.'), [tr('保留我的版本', 'Keep Mine'), tr('重新加载', 'Reload')], 0, 0)
      if (!here()) return
      // Having chosen, the next save may overwrite this version without asking again.
      if (pick !== 1) { this.file.mtime = f.mtime; void window.cinnabar.keepVersion(f.path, f.content, f.mtime).catch(console.error); return }
      this.keepText(this.tab, this.editor.getText())
    } else this.keepText(this.tab, this.editor.getText(), f.content)
    this.file = about(f)
    this.editor.replaceText(f.content, true)
    this.images.adopt(false)
    this.editor.markSaved(f.content.replace(/\r\n?/g, '\n'))
    this.dropDraft()
    this.syncState()
  }

  // Links, drops and tips -------------------------------------------------------------------------

  private openLink(href: string): void {
    if (href.startsWith('#')) { this.jump({ heading: href.slice(1) }); return }
    void window.cinnabar.openExternal(href, this.file.path)
  }

  /** Done once no link is being changed any more after something was moved. */
  private following: Promise<void> = Promise.resolve()
  /** Something in the folder has another name or place: links that lead there follow, and those that lead elsewhere from there as well. */
  private mend(from: string, to: string, except: string | null = null): void {
    this.following = this.following.then(() => this.follow(from, to, except)).catch((e: Error) => { console.error(e); toast(e.message) })
  }
  /** `except` is a document that has followed already. */
  private async follow(from: string, to: string, except: string | null): Promise<void> {
    const { settings: { linksOnMove, keepHistory }, sidebar: { folder } } = this
    if (linksOnMove === 'never' || !folder) return
    const texts = this.tabs.filter((t) => t.file.path && this.isUnsaved(t)).map((t) => ({
      path: t.file.path!,
      // As it will be when it comes into view.
      text: t.later.reduce((text, x) => ('addresses' in x && x.addresses ? mapAddresses(text, (address, around) => x.addresses![addressKey(address, around)]) : text), this.textOf(t))
    }))
    const list = (await window.cinnabar.movedLinks(from, to, folder, texts)).filter((x) => !samePath(x.path, except))
    if (!list.length) return
    if (linksOnMove === 'ask') {
      const [a, b] = [from, to].map(basename)
      const others = list.filter((x) => !x.own)
      const [n, own] = [others.length, list.length - others.length]
      const isDoc = MARKDOWN_FILE.test(to)
      const what = IMAGE_FILE.test(to) ? tr(`另有 ${n} 篇文档也用到这张图片，要一起改成新的位置吗？`, `${n} other document${n > 1 ? 's use' : ' uses'} this picture too. Change to the new place?`)
        : !n ? isDoc ? tr(`“${b}”里有链接或图片指向原来的位置，要一起更新吗？`, `"${b}" has links or pictures that lead to where they were before. Update them?`)
          : tr(`“${b}”里有 ${own} 篇文档的链接或图片指向原来的位置，要一起更新吗？`, `${own} documents in "${b}" have links or pictures that lead to where they were before. Update them?`)
        : a === b ? tr(`有 ${n} 篇文档链接到“${a}”${isDoc ? '' : '里的文件'}，要一起更新到新的位置吗？`, `${n} document${n > 1 ? 's link' : ' links'} to ${isDoc ? '' : 'files in '}"${a}". Update to the new place?`)
          : tr(`有 ${n} 篇文档链接到“${a}”${isDoc ? '' : '里的文件'}，要一起改成“${b}”吗？`, `${n} document${n > 1 ? 's link' : ' links'} to ${isDoc ? '' : 'files in '}"${a}". Change to "${b}"?`)
      const names = others.slice(0, 5).map((x) => basename(x.path)).join(tr('、', ', '))
      const detail = [
        n > 5 ? tr(`${names} 等`, `${names} and others`) : names,
        n && own ? tr(`“${b}”自己的链接和图片也会一起改好。`, `Links and pictures in "${b}" itself are put right as well.`) : '',
        keepHistory ? tr('改动前的文字会留在历史版本里。', 'The text from before stays in the version history.') : ''
      ].filter(Boolean).join('\n')
      if (await window.cinnabar.confirm(what, detail, [tr('更新', 'Update'), tr('不更新', 'Don’t Update')]) !== 0) return
    }
    const left = await window.cinnabar.mendLinks(list, from, to)
    const [failed, open] = [left.filter((x) => x.message), left.filter((x) => !x.message)]
    const done = list.length - left.length
    toast([
      done ? tr(`已更新 ${done} 篇文档里的链接`, `Links updated in ${done} document${done > 1 ? 's' : ''}`) : '',
      failed.length ? tr(`${failed.length} 篇没能更新：${basename(failed[0].path)}，${failed[0].message}`, `${failed.length} could not be updated: ${basename(failed[0].path)}, ${failed[0].message}`) : '',
      open.length ? tr(`“${basename(open[0].path)}”${open.length > 1 ? ` 等 ${open.length} 篇` : ''}的文件写不进去，链接只在标签里改好了，还没有保存`, `${open.length > 1 ? `${open.length} files, among them "${basename(open[0].path)}",` : `"${basename(open[0].path)}"`} cannot be written: the links are right in the tab, but not saved`) : ''
    ].filter(Boolean).join(tr('；', '; ')))
  }
  /** The text of the document in view follows what was moved. With `last` its file says nothing newer than `saved`. */
  private async followMoved({ moves, addresses, doc, saved }: Moved, last = true): Promise<void> {
    await this.finish()
    // Changing the text would break off the word that is being written.
    await this.editor.composed()
    const clean = !this.dirty
    // News that came before this may have brought back an older time, or a save may have written there since.
    const newest = !!saved && saved.mtime >= this.file.mtime
    if (newest) this.file.mtime = saved.mtime
    const before = this.editor.getText()
    if (moves) await this.images.relocate(moves, doc)
    if (addresses && this.editor.readdress(addresses)) this.images.adopt(false)
    if (!clean) { this.onChange(true); return }
    const text = this.editor.getText()
    if (saved && (!last || saved.content.replace(/\r\n?/g, '\n') === text.replace(/\r\n?/g, '\n'))) this.editor.markSaved(text)
    // Nothing was typed here, so what stands in the file is right: another program may have written there as well.
    else if (saved && (newest || text === before)) { this.editor.markSaved(text); await this.externalChange({ ...saved, path: this.file.path! }) }
    else await this.save({ quiet: true })
    this.syncState()
  }

  private dropFiles(files: File[], pos: number): boolean {
    const paths = files.map((f) => window.cinnabar.pathForFile(f)).filter(Boolean)
    const images = paths.filter((p) => IMAGE_FILE.test(p))
    const others = paths.filter((p) => !IMAGE_FILE.test(p) && !MARKDOWN_FILE.test(p))
    if (images.length) void this.hold(this.images.insertPaths(images, pos))
    else if (others.length) this.editor.insertAt(others.map((p) => this.linkTo(p)).join(' '), pos)
    for (const p of paths) if (MARKDOWN_FILE.test(p)) window.cinnabar.openPath(p, false)
    return true
  }

  /** Asks which document to link to, as `[[` does when it is typed. */
  /** Opens the list of what can be linked to, at the caret. */
  private ask(only: 'docs' | 'references'): boolean {
    this.linkList.only = only
    return this.editor.run(insertAsk(this.editor, '[['))
  }
  private async linkDocument(): Promise<void> {
    const root = this.docsRoot()
    const files = root ? await window.cinnabar.fileNames(root) : []
    if (files.some((p) => !samePath(p, this.file.path))) this.ask('docs')
    else toast(root ? tr('这个文件夹里没有别的文档。', 'There is no other document in this folder.') : tr('先保存文档，才能链接到旁边的文档。', 'Save the document first, so that it can link to those beside it.'))
  }
  /** The folder whose documents belong together with the one in view. */
  private docsRoot(): string | null {
    const { file: { path }, sidebar: { folder } } = this
    return folder && (!path || isInside(path, folder)) ? folder : path && dirname(path)
  }
  /** A Markdown link to a file. It is relative if both belong together, so that they can be moved together. */
  private linkTo(path: string): string {
    const { path: own } = this.file
    const root = this.docsRoot()
    const address = own && root && isInside(path, root) ? relativePath(dirname(own), path) : path
    return `[${stem(path).replace(/[[\]\\]/g, '\\$&')}](${linkAddress(address)})`
  }

  /** Before the document had a place, links to others had to name the whole path. Now they can go along with it. */
  private nearer(): boolean {
    const [own, root] = [this.file.path!, this.docsRoot()]
    const next: Record<string, string> = {}
    for (const { address, around } of this.images.addresses()) {
      const m = /^(?:file:\/\/\/)?([a-z]:[\\/][^?#]*)(.*)$/i.exec(address)
      let path = m?.[1].replaceAll('/', '\\') ?? ''
      try { path = decodeURIComponent(path) } catch { /* a plain percent sign */ }
      if (m && root && isInside(path, root)) next[addressKey(address, around)] = linkAddress(relativePath(dirname(own), path)) + m[2]
    }
    return Object.keys(next).length > 0 && this.editor.readdress(next)
  }

  private dropSidebarPath(e: DragEvent, pos: number): boolean {
    const path = e.dataTransfer?.getData('application/x-cinnabar-path')
    if (!path) return false
    this.editor.insertAt(this.linkTo(path), pos)
    return true
  }

  private footnoteTips(): void {
    const tip = h('div', { className: 'md-tip', hidden: true })
    document.body.append(tip)
    $('content').addEventListener('mouseover', (e) => {
      const ref = (e.target as HTMLElement).closest<HTMLElement>('.md-footnote[data-ref], .md-ref[data-href], .md-remark')
      if (!ref || this.editor.margin.has(ref)) { tip.hidden = true; return }
      let html = ''
      tip.classList.toggle('md-tip-remark', ref.matches('.md-remark'))
      if (ref.matches('.md-remark')) html = escapeHtml(ref.dataset.note!)
      else if (ref.matches('.md-ref')) html = this.editor.formula(ref.dataset.ref!)
      else this.editor.view.state.doc.descendants((x) => {
        if (x.type === n.footnote_def && x.attrs.label === ref.dataset.ref) {
          x.descendants((c) => { if (c.isTextblock) html += `<p>${renderInline(c.textContent, this.editor.htmlOptions(false, (s) => this.editor.src(s)))}</p>`; return !c.isTextblock })
        }
        return !x.isTextblock
      })
      tip.innerHTML = html
      tip.hidden = false
      const r = ref.getBoundingClientRect()
      tip.style.left = `${Math.min(r.left, window.innerWidth - tip.offsetWidth - 12)}px`
      tip.style.top = `${r.bottom + 6 + tip.offsetHeight > window.innerHeight ? r.top - tip.offsetHeight - 6 : r.bottom + 6}px`
    })
    $('content').addEventListener('scroll', () => { tip.hidden = true })
  }

  // Commands --------------------------------------------------------------------------------------

  private pm(c: Command): Handler { return () => (this.editor.source ? false : this.editor.run(c)) }

  /** Inline formatting that also works in source mode and, for code blocks, declines. */
  private wrap(open: string, close: string, is: Sign['is'], more: Partial<Sign> = {}): Handler {
    const sign: Sign = { open, close, is, ...more }
    return () => {
      const cm = this.editor.source
      if (!cm) return this.onPicture() || this.editor.run(cmd.toggleWrap(this.editor, sign))
      const opts = this.editor.inlineOptions()
      formatSource(cm, (parts) => toggleParts(parts, opts, sign), (text, at, word) => toggleAt(text, opts, at, sign, word))
      return true
    }
  }
  /** A picture that is chosen has no letters, and signs beside it would stay in the text as signs. */
  private onPicture(): boolean {
    if (!pickedKey.getState(this.editor.view.state)) return false
    toast(tr('选中的是图片，文字格式对它不起作用。', 'A picture is selected, and formats for text do nothing to it.'))
    return true
  }
  private textStyle(prop: StyleProp, value: unknown): boolean {
    const v = typeof value === 'string' ? value : null
    const cm = this.editor.source
    if (!cm) return this.onPicture() || this.editor.run(setTextStyle(this.editor, prop, v))
    const opts = this.editor.inlineOptions()
    formatSource(cm, (parts) => parts.map((p) => restyle(p.text, opts, p.from, p.to, prop, v)), (text, at, word) => restyleAt(text, opts, at, prop, v, word))
    return true
  }
  private html = (...tags: string[]) => this.wrap(`<${tags[0]}>`, `</${tags[0]}>`, tagged(...tags))

  private handlers: Record<string, Handler> = {
    // With several windows, all are asked (`ask`) before the first one closes, and then not again (`agreed`).
    requestClose: (how) => {
      if (this.closing) { if (how === 'ask') window.cinnabar.mainCommand('closeCancelled'); return }
      this.closing = true
      // Links in other documents are still being changed. Leaving now would leave the rest of them as they were.
      const wait = setTimeout(() => toast(tr('正在更新其他文档里的链接，完成后就关闭…', 'Updating links in other documents, then closing…')), 600)
      void this.following.then(() => clearTimeout(wait)).then(() => this.inTurn(async () => {
        await this.finish()
        if (how !== 'agreed') this.givenUp.clear()
        for (const tab of [this.tab, ...this.tabs.filter((t) => t !== this.tab)]) {
          if (!this.isUnsaved(tab) || this.givenUp.get(tab) === this.textOf(tab)) continue
          await this.showNow(tab)
          if (!await this.settle()) { window.cinnabar.mainCommand('closeCancelled'); return }
          if (this.isUnsaved(tab)) this.givenUp.set(tab, this.textOf(tab))
        }
        if (how === 'ask') { window.cinnabar.mainCommand('mayClose'); return }
        this.draftSoon.cancel()
        for (const { id } of this.tabs) window.cinnabar.removeDraft(id)
        window.cinnabar.closeWindow(true)
      })).finally(() => { this.closing = false })
    },
    new: () => void this.inTurn(() => this.add({ file: null }, { beside: true })),
    close: () => void this.inTurn(() => this.closeNow(this.tab)),
    nextTab: () => this.stepTab(1),
    prevTab: () => this.stepTab(-1),
    showDoc: (x) => { const { id, heading } = x as { id: string; heading?: string }; void this.withTab(id, async (tab) => { await this.showNow(tab); this.jump({ heading }) }) },
    filesMoved: (x) => {
      const { id, ...moved } = x as Moved & { id: string }
      const { saved } = moved
      const tab = this.tabs.find((t) => t.id === id)
      if (!tab) return
      // At once: a save that comes before it is the turn of this would take the change for one by somebody else.
      if (saved && saved.mtime > tab.file.mtime) { tab.file.mtime = saved.mtime; if (tab.fresh?.file) tab.fresh.file.mtime = saved.mtime }
      // At once as well: the new path of the document may come before it is the turn of this, and would have every picture loaded anew.
      if (moved.moves && tab === this.tab && !tab.left) this.images.same(moved.moves)
      void this.withTab(id, async (tab) => {
        if (tab === this.tab && !tab.left) await this.followMoved(moved)
        // It was never shown, so nothing on the page has to follow.
        else if (saved && tab.fresh && !tab.fresh.draft) tab.fresh.file = saved
        else tab.later.push(moved)
      })
    },
    saveTabs: () => void this.inTurn(async () => {
      const { tab } = this
      for (const t of this.tabs.filter((x) => this.isUnsaved(x))) { await this.showNow(t); await this.save() }
      await this.showNow(tab)
    }),
    setFolder: (p) => { this.sidebar.setFolder(String(p)); this.sidebar.show('files') },
    forgetPlaces: () => forgetPlaces(),
    notice: (text) => { toast(String(text)) },
    updateCard: () => this.update.show(),
    folderChanged: (p) => this.sidebar.setFolder(String(p)),
    pathChanged: (x) => { const { id, path } = x as { id: string; path: string }; const tab = this.tabs.find((t) => t.id === id); if (tab) this.setPath(tab, path) },
    save: () => this.save(),
    saveAs: () => this.save({ as: true }),
    quickOpen: () => quickOpen({
      folder: this.sidebar.folder,
      open: (path, o) => void this.openPath(path, o),
      headings: () => ({ path: this.file.path, list: this.editor.headings }),
      jump: (i) => this.editor.jumpToHeading(i),
      leave: () => this.editor.focus()
    }),
    reopenEncoding: (enc) => void this.inTurn(async () => { if (this.file.path && await this.settle()) { const f = await window.cinnabar.openFile(this.tab.id, this.file.path, String(enc)); if (f) this.reload(f) } }),
    history: () => void this.inTurn(() => this.openHistory(!(this.historyOpen && this.settings.sidebarVisible))),
    revealFile: () => { if (this.file.path) window.cinnabar.reveal(this.file.path) },
    revealInSidebar: () => { if (this.file.path) this.sidebar.reveal(this.file.path) },
    deleteFile: async () => {
      const { tab, file: { path } } = this
      if (!path || await window.cinnabar.confirm(tr(`确定要删除“${this.name}”吗？`, `Delete "${this.name}"?`), tr('它将被移到回收站。', 'It will be moved to the Recycle Bin.'), [tr('删除', 'Delete'), tr('取消', 'Cancel')]) !== 0) return
      this.autoSaveSoon.cancel()
      const r = await window.cinnabar.fileOp('trash', path)
      if (r.ok) await this.inTurn(() => this.closeNow(tab, true)); else if (r.message) toast(r.message)
    },
    import: async () => {
      const r = await window.cinnabar.importDoc()
      if (r) await this.inTurn(async () => {
        await this.add({ file: null, text: r.markdown })
        this.images.awaitSave()
        this.editor.markUnsaved()
        this.syncState()
      })
    },
    export: (f) => this.export(f as ExportFormat),
    print: async () => window.cinnabar.print(await this.hold(this.exportHtml('pdf')), stem(this.name)),
    lineEnding: (v) => { if (this.file.lineEnding !== v) { this.file.lineEnding = v as LineEnding; this.editor.markUnsaved(); this.syncState(); this.pushMenu() } },

    undo: () => { const s = this.editor.source; return s ? cmUndo(s) : this.editor.run(undo) },
    redo: () => { const s = this.editor.source; return s ? cmRedo(s) : this.editor.run(redo) },
    copyMarkdown: () => this.copyAs('markdown'),
    copyPlain: () => this.copyAs('plain'),
    copyHtml: () => this.copyAs('html'),
    pastePlain: () => this.hold((async () => {
      const text = await window.cinnabar.readClipboardText()
      // Only a picture, for example. What is selected stays.
      if (!text) return
      const { source, view } = this.editor
      if (source) source.dispatch(source.state.replaceSelection(text))
      else if (isSourceBlock(view.state.selection.$from.parent) && view.state.selection.$from.sameParent(view.state.selection.$to)) view.dispatch(view.state.tr.insertText(text.replace(/\r\n?/g, '\n')))
      else pasteMarkdown(view, text)
    })()),
    // Code blocks select their own text first, then the document.
    selectAll: () => (!this.reader.on && !this.version && this.inSource() ? false : this.editor.selectAll()),
    selectLine: this.pm(cmd.selectLine),
    selectWord: this.pm(cmd.selectWord),
    selectScope: () => !this.editor.source && this.editor.run(cmd.selectScope(this.editor)),
    deleteWord: this.pm(cmd.deleteAfter(cmd.selectWord)),
    deleteScope: () => this.pm((state, dispatch, view) => { const tr = deletePicked(state); if (tr) dispatch?.(tr); return !!tr || cmd.deleteAfter(cmd.selectScope(this.editor))(state, dispatch, view) })(),
    deleteBlock: this.pm(cmd.deleteBlock),
    jumpTop: () => { if (this.editor.source) return false; this.editor.jumpToPos(0) },
    jumpBottom: () => { if (this.editor.source) return false; this.editor.jumpToPos(this.editor.view.state.doc.content.size) },
    jumpSelection: () => this.editor.centerCaret(),
    moveUp: () => (this.inSource() ? false : this.editor.run(cmd.moveBlock(-1))),
    moveDown: () => (this.inSource() ? false : this.editor.run(cmd.moveBlock(1))),
    find: () => this.find.open(false),
    replace: () => this.find.open(true),
    findNext: () => this.find.step(1),
    findPrev: () => this.find.step(-1),

    paragraph: this.pm(cmd.toParagraph),
    headingUp: this.pm(cmd.shiftHeading(-1)),
    headingDown: this.pm(cmd.shiftHeading(1)),
    table: () => (this.editor.source ? false : this.hold(this.insertTable())),
    tableRowAbove: this.pm(cmd.table.rowAbove),
    tableRowBelow: this.pm(cmd.table.rowBelow),
    tableColBefore: this.pm(cmd.table.colBefore),
    tableColAfter: this.pm(cmd.table.colAfter),
    tableColLeft: this.pm(cmd.table.moveCol(-1)),
    tableColRight: this.pm(cmd.table.moveCol(1)),
    tableDeleteRow: this.pm(cmd.table.deleteRow),
    tableDeleteCol: this.pm(cmd.table.deleteCol),
    tableDelete: this.pm(cmd.table.delete),
    tableCopy: () => {
      const t = this.editor.source ? null : cmd.ancestor(this.editor.view.state.selection.$from, (x) => x.type === n.table)
      if (t) void this.writeRich(schema.node('doc', null, t.node))
    },
    codeBlock: this.pm(cmd.insertSource(n.fence)),
    mathBlock: this.pm(cmd.insertSource(n.math_block)),
    diagram: (kind) => this.pm(cmd.insertDiagram(String(kind ?? 'wave')))(),
    diagramCaption: () => { if (!this.editor.source && !this.editor.run(cmd.diagramCaption())) toast(tr('先点一下要加图注的时序图或流程图。图片的图注写在图片的说明里。', 'First click the diagram that is to have a caption. That of a picture is its description.')) },
    tableTitle: () => { if (!this.editor.source && !this.editor.run(cmd.tableTitle())) toast(tr('先点一下要加表题的表格。', 'First click the table that is to have a title.')) },
    importVcd: this.visual(() => this.hold(importVcd(this.file.path, this.editor.frontMatter('typora-copy-images-to')).then((code) => { if (code !== null) this.pm(cmd.insertDiagram('wavedrom', code))() }))),
    quote: this.pm(cmd.toggleQuote),
    alert: (k) => this.pm(cmd.setAlert(String(k ?? 'note')))(),
    orderedList: this.pm(cmd.toggleList(n.ordered_list)),
    bulletList: this.pm(cmd.toggleList(n.bullet_list)),
    taskList: this.pm(cmd.toggleList(n.bullet_list, true)),
    taskToggle: this.pm(cmd.setTask('toggle')),
    taskDone: this.pm(cmd.setTask(true)),
    taskUndone: this.pm(cmd.setTask(false)),
    indent: this.pm(cmd.indentList),
    outdent: this.pm(cmd.outdentList),
    insertBefore: this.pm(cmd.insertParagraph(-1)),
    insertAfter: this.pm(cmd.insertParagraph(1)),
    linkRef: this.pm(cmd.insertBlock(n.link_def.create(null, schema.text('[id]: https://')))),
    footnote: this.pm(cmd.insertFootnote),
    hr: this.pm(cmd.insertBlock(n.hr.create(), 'after')),
    toc: this.pm(cmd.insertBlock(n.toc.create(), 'after')),
    frontMatter: this.pm(cmd.insertFrontMatter),

    strong: this.wrap('**', '**', either('strong', 'strong', 'b'), { tag: 'strong' }),
    em: this.wrap('*', '*', either('em', 'em', 'i'), { tag: 'em' }),
    strike: this.wrap('~~', '~~', either('del', 'del', 's'), { tag: 'del' }),
    code: this.wrap('`', '`', either('code', 'code'), { solid: true }),
    inlineMath: this.wrap('$', '$', either('math'), { solid: true }),
    comment: this.wrap('<!--', '-->', () => false, { solid: true }),
    remark: () => {
      const cm = this.editor.source
      if (!cm) return this.editor.run(insertRemark(this.editor))
      const at = cm.state.selection.main.to
      cm.dispatch({ changes: { from: at, insert: NEW_REMARK }, selection: { anchor: at + 5 }, scrollIntoView: true, userEvent: 'input' })
      cm.focus()
    },
    formulaRef: this.visual(() => {
      if (this.editor.references().length) return this.ask('references')
      toast(tr('还没有可以引用的：单独成段、写了说明的图片，“表 1 …”这样有标题的表格，和公式块。', 'There is nothing to refer to yet: pictures with a caption in a paragraph of their own, tables with a title like “Table 1 …”, and math blocks.'), undefined, 6000)
    }),
    numbering: this.visual((sep) => this.countBy(sep === '-' || sep === '.' ? sep : null)),
    linkNumbers: this.visual(() => this.linkNumbers()),
    spellNumbers: this.visual(() => this.spellNumbers()),
    docLink: this.visual(() => this.hold(this.linkDocument())),
    underline: this.html('u', 'ins'),
    // With the Markdown extension turned off, fall back to HTML that every renderer understands.
    highlight: () => (this.settings.highlight ? this.wrap('==', '==', either('mark', 'mark'), { tag: 'mark' }) : this.html('mark'))(),
    superscript: () => (this.settings.superscript ? this.wrap('^', '^', either('sup', 'sup'), { tag: 'sup' }) : this.html('sup'))(),
    subscript: () => (this.settings.subscript ? this.wrap('~', '~', either('sub', 'sub'), { tag: 'sub' }) : this.html('sub'))(),
    clearFormat: () => !this.editor.source && this.editor.run(cmd.clearFormat(this.editor)),
    textColor: (v) => this.textStyle('color', v),
    textSize: (v) => this.textStyle('font-size', v),
    align: (v) => !this.editor.source && this.editor.run(setAlign(this.editor, v as Align)),
    link: () => this.hold(this.insertLink()),
    openLink: () => this.withLink((href) => this.openLink(href)),
    copyLink: () => this.withLink((href) => window.cinnabar.writeClipboard({ text: href })),
    image: () => this.hold(this.insertImage()),
    localImage: () => this.hold(this.images.pick()),
    imageWidth: this.visual((percent) => this.images.resize(Number(percent))),
    imageOnPaper: this.visual(() => this.images.toggleOnPaper()),
    imageSyntax: this.visual(() => this.images.toggleSyntax()),
    imageCopyTo: this.visual(() => this.hold(this.images.fileOp('copyTo'))),
    imageMoveTo: this.visual(() => this.hold(this.images.fileOp('moveTo'))),
    imageReveal: this.visual(() => this.images.fileOp('reveal')),
    imageDelete: this.visual(() => this.hold(this.images.fileOp('delete'))),
    imagesCopyAll: this.visual(() => this.hold(this.images.copyAll())),
    imagesUploadAll: this.visual(() => this.hold(this.images.uploadAll())),
    imagesClean: () => this.images.clean(),
    imagesGather: () => { if (this.file.path) return this.save({ gather: true }); toast(tr('请先保存文档', 'Save the document first')) },

    toggleSidebar: () => { this.patch({ sidebarVisible: !this.settings.sidebarVisible }); void this.sidebar.draw() },
    toggleToolbox: () => {
      const show = !this.toolboxForm
      this.setToolbox(show, { toolboxShown: show })
    },
    foldToolbox: () => {
      const open = this.toolboxForm !== 'full'
      this.setToolbox(open, { toolboxShown: true, toolboxOpen: open })
    },
    outline: () => this.sidebar.show('outline'),
    proofread: this.visual(() => { this.sidebar.show('proof'); this.proof.focus() }),
    fileList: () => { this.patch({ fileView: 'list' }); this.sidebar.show('files') },
    fileTree: () => { this.patch({ fileView: 'tree' }); this.sidebar.show('files') },
    searchFiles: () => this.sidebar.show('search'),
    readingMode: () => { if (this.reader.on) this.leaveReader(); else void this.inTurn(() => this.startReading()) },
    sourceMode: () => this.flipSource(),
    focusMode: () => { this.focusMode = !this.focusMode; document.body.classList.toggle('on-focus-mode', this.focusMode && !this.version); this.pushMenu() },
    typewriterMode: () => { this.editor.typewriter = !this.editor.typewriter; document.body.classList.toggle('ty-on-typewriter-mode', this.editor.typewriter); if (this.editor.typewriter) this.editor.centerCaret(); this.pushMenu() },
    toggleStatusBar: () => this.patch({ showStatusBar: !this.settings.showStatusBar }),
    wordCount: () => this.wordCount(),
    textWidth: (v) => this.patch({ textWidth: Number(v) }),
    themePanel: async () => {
      if (this.themePanel) { this.themePanel.close(); return }
      this.themePanel = await openThemePanel(this.status.theme, {
        settings: () => this.settings,
        fontSize: (fontSize) => this.patch({ fontSize }),
        textWidth: (textWidth, last) => {
          if (last) { this.settings.textWidth = -1; this.patch({ textWidth }) } else { this.settings.textWidth = textWidth; this.applyLayout() }
        },
        // As the lines are now, counted with the margins the user's own width has.
        shownWidth: () => {
          const { dom } = this.editor.view
          const style = getComputedStyle(dom)
          return Math.min(100, Math.round(100 * (dom.offsetWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) + 56) / $('content').clientWidth))
        },
        closed: () => { this.themePanel = null; this.editor.focus() }
      })
    },
    skills: () => chooseSkills(),
    skillsBehind: (names) => skillsBehind(names as string[]),
    quickStart: () => this.showGuide(tr('快速上手', 'Quick Start'), quickStart),
    markdownReference: () => this.showGuide(tr('Markdown 语法参考', 'Markdown Reference'), reference)
  }

  /** A menu command that a code editor implements itself: sends it the shortcut it listens for. */
  private passOn(id: string): void {
    const combo = [...this.keys].find(([, x]) => x === id)?.[0]
    if (!PASS_THROUGH.has(id) || !combo) return
    const parts = combo.split('+')
    const name = parts.pop()!
    const key = { up: 'ArrowUp', down: 'ArrowDown', home: 'Home', end: 'End' }[name] ?? name
    if (!document.activeElement?.closest('.cm-editor')) this.editor.focus()
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ctrlKey: parts.includes('ctrl'), altKey: parts.includes('alt'), shiftKey: parts.includes('shift') }))
  }

  /** Runs a command by id. False means it did not apply and the key may do its default action. */
  run(id: string, arg?: unknown): boolean {
    // What was typed beside the picture belongs to the text that is saved now, for example.
    this.toolbox.finishWords()
    const m = /^heading([1-6])$/.exec(id)
    const handler = m ? this.pm(cmd.setHeading(Number(m[1]))) : this.handlers[id]
    if (!handler) { window.cinnabar.mainCommand(id, arg); return true }
    if (this.tab.left && !WHILE_READING.has(id)) { toast(tr('正在看历史版本，不能修改。按 Esc 回到现在。', 'This is an earlier version, which cannot be changed. Press Esc for the present one.')); return true }
    if (this.reader.on && !WHILE_READER.has(id)) {
      if (!ENDS_READER.has(id)) { toast(tr('阅读模式里不能修改。按 Esc 回到编辑。', 'Nothing can be changed while reading. Press Esc to go on writing.')); return true }
      this.leaveReader()
      // They were only out of sight.
      if (id === 'toggleSidebar' && this.settings.sidebarVisible || id === 'toggleToolbox' && this.toolboxForm || id === 'sourceMode' && this.editor.source) return true
    }
    const r = handler(arg)
    if (r instanceof Promise) r.catch((e: Error) => { console.error(e); toast(e.message) })
    if (r === false && this.editor.source && !PASS_THROUGH.has(id)) toast(tr('源代码模式里用不了这个，先回到页面', 'Not in source mode. Go back to the page first') + this.key('sourceMode'))
    return r !== false
  }

  /** For commands that act on parsed images: leaves source mode first. */
  private visual(f: Handler): Handler {
    return (arg) => { if (this.editor.source) this.run('sourceMode'); return f(arg) }
  }

  private inSource(): boolean { return !!this.editor.source || isSourceBlock(this.editor.view.state.selection.$from.parent) }

  private copyAs(kind: 'markdown' | 'plain' | 'html'): void {
    let { state } = this.editor.view
    const picked = pickedKey.getState(state)
    if (picked) state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, picked.from, picked.to)))
    if (this.editor.source) { const { main } = this.editor.source.state.selection; window.cinnabar.writeClipboard({ text: this.editor.source.state.sliceDoc(main.from, main.to) }); return }
    if (state.selection.empty) return
    const { $from, $to } = state.selection
    if (kind === 'plain') window.cinnabar.writeClipboard({ text: selectionPlain(state, this.editor.inlineOptions()) })
    // What is written in code is no Markdown.
    else if (kind === 'html' && isSourceBlock($from.parent) && $from.sameParent($to)) void docToHtml(schema.node('doc', null, $from.parent.cut($from.parentOffset, $to.parentOffset)), this.editor.htmlOptions(false)).then((html) => window.cinnabar.writeClipboard({ text: html }))
    else {
      const markdown = selectionMarkdown(state, this.editor.serializeOptions())
      if (kind === 'markdown') window.cinnabar.writeClipboard({ text: markdown })
      else void docToHtml(parseMarkdown(markdown).doc, this.editor.htmlOptions(false)).then((html) => window.cinnabar.writeClipboard({ text: html }))
    }
  }

  private async writeRich(doc: Parameters<typeof docToHtml>[0]): Promise<void> {
    const { Serializer } = await import('./editor/serialize')
    window.cinnabar.writeClipboard({ text: new Serializer(this.editor.serializeOptions()).blocks(doc), html: forOtherPrograms(await docToHtml(doc, this.editor.htmlOptions(false))) })
  }

  private async insertTable(): Promise<void> {
    const r = await ask(tr('插入表格', 'Insert Table'), [
      { id: 'cols', label: tr('列', 'Columns'), value: '3', type: 'number', min: 1, max: 50 }, { id: 'rows', label: tr('行', 'Rows'), value: '4', type: 'number', min: 1, max: 500 }
    ], tr('确定', 'OK'), tr('取消', 'Cancel'))
    if (r) this.editor.run(cmd.insertBlock(cmd.makeTable(Math.max(1, Number(r.rows) || 1), Math.max(1, Number(r.cols) || 1))))
    else this.editor.focus()
  }

  private withLink(use: (href: string) => void): void {
    const link = this.linkAtCaret()
    if (link) use(link.href!); else toast(tr('光标不在链接上', 'The caret is not in a link'))
  }
  private linkAtCaret(): InlineNode | undefined {
    const cm = this.editor.source
    if (cm) {
      const { doc, selection: { main } } = cm.state
      const line = doc.lineAt(main.from)
      if (lineKinds(doc.toString()).get(line.number - 1) === 'none') return
      return nodesAt(parseInline(line.text, this.editor.inlineOptions()), main.from - line.from, Math.min(main.to - line.from, line.length)).find((x) => x.href && x.type !== 'image')
    }
    const at = cmd.inlineContext(this.editor.view.state, this.editor)
    return at ? nodesAt(at.tree, at.from, at.to).find((x) => x.href && x.type !== 'image') : undefined
  }

  private async insertLink(): Promise<void> {
    if (this.editor.source) { this.wrap('[', ']()', () => false, { solid: true })(); return }
    if (!cmd.inlineContext(this.editor.view.state, this.editor)) return
    const clip = (await window.cinnabar.readClipboardText()).trim()
    const url = /^(https?:\/\/|mailto:)\S+$/i.test(clip) ? clip : ''
    this.editor.run((state, dispatch) => {
      const at = cmd.inlineContext(state, this.editor)
      if (!at) return false
      const { tr } = state
      // A picture that is chosen gets the link around it.
      const picked = pickedKey.getState(state)
      if (picked) [at.from, at.to] = [picked.from - at.start, picked.to - at.start]
      const existing = nodesAt(at.tree, at.from, at.to).find((x) => x.type === 'link')
      if (existing) tr.insertText(at.text.slice(existing.openEnd, existing.closeStart), at.start + existing.from, at.start + existing.to)
      else {
        const text = at.text.slice(at.from, at.to)
        tr.insertText(`[${text}](${url})`, at.start + at.from, at.start + at.to)
        tr.setSelection(TextSelection.create(tr.doc, at.start + at.from + (!text ? 1 : url ? text.length + url.length + 4 : text.length + 3)))
      }
      dispatch?.(tr.scrollIntoView())
      return true
    })
    this.editor.focus()
  }

  private async insertImage(): Promise<void> {
    const { view, source } = this.editor
    const clip = (await window.cinnabar.readClipboardText()).trim()
    const url = /^https?:\/\/\S+$/i.test(clip) || IMAGE_FILE.test(clip) && !/\s/.test(clip) ? clip : ''
    if (source) { source.dispatch(source.state.replaceSelection(`![](${url})`)); return }
    const { from } = view.state.selection
    const alt = view.state.doc.textBetween(from, view.state.selection.to)
    this.editor.insertAt(`![${alt}](${url})`)
    if (!url) this.editor.run((s, d) => { d?.(s.tr.setSelection(TextSelection.create(s.doc, s.selection.from - 1))); return true })
  }

  private wordCount(): void {
    document.querySelector('.word-count')?.remove()
    const { all, selection } = docStats(this.editor.document, this.editor.source ? null : this.editor.view.state.selection, this.editor.inlineOptions(), this.settings.readingSpeed)
    const row = (label: string, a: number | string, b?: number | string) => h('tr', null, h('td', null, label), h('td', null, selection && b !== undefined ? `${b} / ${a}` : String(a)))
    const time = (m: number) => (m < 1 ? tr('不到 1 分钟', 'under 1 min') : tr(`${Math.round(m)} 分钟`, `${Math.round(m)} min`))
    const box = h('div', { className: 'word-count' }, h('table', null,
      row(tr('阅读时间', 'Reading time'), time(all.minutes)), row(tr('行', 'Lines'), all.lines, selection?.lines), row(tr('段落', 'Paragraphs'), all.paragraphs, selection?.paragraphs),
      row(tr('字数', 'Words'), all.words, selection?.words), row(tr('字符', 'Characters'), all.chars, selection?.chars), row(tr('字符（不含空格）', 'Characters (no spaces)'), all.charsNoSpace, selection?.charsNoSpace)))
    document.body.append(box)
    // The numbers are those of now, so the card goes with the next click or key.
    const gone = new AbortController()
    const away = (e: Event) => { if (!box.contains(e.target as Node)) { box.remove(); gone.abort() } }
    setTimeout(() => { for (const what of ['mousedown', 'keydown']) window.addEventListener(what, away, { capture: true, signal: gone.signal }) })
  }

  private async exportHtml(format: ExportFormat): Promise<string> {
    const theme = this.settings.exportTheme || document.getElementById('theme')!.dataset.id!
    // Paper is white: a dark screen theme would print dark pages.
    const paper = format === 'pdf' && this.themeDark && !this.settings.exportTheme
    if (this.editor.source) this.run('sourceMode')
    const dark = this.settings.exportTheme ? !!(await window.cinnabar.themes()).find((t) => t.id === theme)?.dark : this.themeDark && !paper
    return buildHtml(this.editor, this.settings, stem(this.name), format, paper ? 'github' : theme, dark)
  }

  async export(format: ExportFormat): Promise<string | null> {
    if (this.editor.source) this.run('sourceMode')
    const title = stem(this.name)
    const pandoc = !['pdf', 'html', 'html-plain', 'image'].includes(format)
    const meta = Object.fromEntries(['title', 'subtitle', 'author', 'date'].flatMap((k) => { const v = this.editor.frontMatter(k) ?? (k === 'title' && format === 'epub' ? title : null); return v ? [[k, v]] : [] }))
    const r = await window.cinnabar.exportDoc({ format, title, sourcePath: this.file.path, ...(pandoc ? { ...await this.hold(buildForPandoc(this.editor, this.settings, format)), meta } : { html: await this.hold(this.exportHtml(format)) }) })
    if (r.ok) void this.tellEnds(toast(tr('已导出到 ', 'Exported to ') + basename(r.path!) + (r.message ? tr('。', '. ') + r.message : ''), { label: tr('打开位置', 'Show'), run: () => window.cinnabar.reveal(r.path!) }, r.message ? 9000 : undefined))
    return r.ok ? r.path! : null
  }

  /** Says below the message about an export what is still open in the text. It has been exported all the same. */
  private async tellEnds(note: HTMLElement): Promise<void> {
    const { tab } = this
    const ends = this.proof.worth(await this.ends.all())
    if (ends.length && this.tab === tab) toastMore(note, tr('还有 ', 'Still in it: ') + countUp(ends), { label: tr('看看', 'Look'), run: () => { if (this.tab === tab && this.run('proofread')) this.proof.choose('end') } })
  }

  private showGuide(name: string, text: string): Promise<void> {
    return this.inTurn(async () => {
      const open = this.tabs.find((t) => t.guide === name && !this.isUnsaved(t))
      if (open) { await this.showNow(open); return }
      await this.add({ file: null, text }, { guide: name })
      refreshTocs()
    })
  }

  // Context menus ---------------------------------------------------------------------------------

  private tableItems(): PopupItem[] {
    return [
      { id: 'tableRowAbove', label: tr('上方插入行', 'Add Row Above') }, { id: 'tableRowBelow', label: tr('下方插入行', 'Add Row Below') }, { separator: true },
      { id: 'tableColBefore', label: tr('左侧插入列', 'Add Column Before') }, { id: 'tableColAfter', label: tr('右侧插入列', 'Add Column After') }, { separator: true },
      { id: 'moveUp', label: tr('上移该行', 'Move Row Up') }, { id: 'moveDown', label: tr('下移该行', 'Move Row Down') },
      { id: 'tableColLeft', label: tr('左移该列', 'Move Column Left') }, { id: 'tableColRight', label: tr('右移该列', 'Move Column Right') }, { separator: true },
      { id: 'tableDeleteRow', label: tr('删除行', 'Delete Row') }, { id: 'tableDeleteCol', label: tr('删除列', 'Delete Column') }, { separator: true },
      { id: 'tableTitle', label: tr('加表题', 'Add a Title') }, { id: 'tableCopy', label: tr('复制表格', 'Copy Table') }, { id: 'tableDelete', label: tr('删除表格', 'Delete Table') }
    ]
  }
  private async tableMenu(): Promise<void> {
    const id = await window.cinnabar.popupMenu(this.tableItems())
    if (id) this.run(id)
  }

  /** A diagram, formula or table as a picture for another program. The ground is white, so a dark theme lends no colours. */
  private async take(figure: Takeable, to: 'clipboard' | 'file'): Promise<void> {
    const theme = this.themeDark ? 'github' : document.getElementById('theme')!.dataset.id!
    const r = await takeFigure(this.editor, this.settings, figure, theme, { name: this.name, path: this.file.path }, to).catch((e: Error) => ({ ok: false, message: e.message, path: undefined }))
    if (r.ok) toast(r.path ? tr('已存到 ', 'Saved to ') + basename(r.path) : tr('已复制为图片', 'Copied as a picture'), r.path ? { label: tr('打开位置', 'Show'), run: () => window.cinnabar.reveal(r.path!) } : undefined)
    else if (r.message) toast(r.message)
  }

  private async contextMenu(e: MouseEvent): Promise<void> {
    const { view } = this.editor
    const figure = this.version ? null : takeable(this.editor, e.target as Element)
    const takeItems: PopupItem[] = figure ? [{ id: 'take:clipboard', label: tr('复制为图片', 'Copy as Picture') }, { id: 'take:file', label: figure.kind === 'diagram' ? tr('另存为图片（PNG、SVG）…', 'Save as Picture (PNG, SVG)…') : tr('另存为图片…', 'Save as Picture…') }, { separator: true }] : []
    if (this.reader.on) {
      const id = await window.cinnabar.popupMenu([{ role: 'copy', label: tr('复制', 'Copy'), enabled: !getSelection()!.isCollapsed }, { separator: true }, ...takeItems, { id: 'readingMode', label: tr('回到编辑', 'Back to Writing') }])
      if (id === 'readingMode') this.leaveReader()
      else if (id) await this.take(figure!, id === 'take:file' ? 'file' : 'clipboard')
      return
    }
    if (this.version) { if (await window.cinnabar.popupMenu([{ role: 'copy', label: tr('复制', 'Copy') }, { id: 'selectAll', label: tr('全选', 'Select All') }]) === 'selectAll') this.editor.selectAll(); return }
    if ((e.target as HTMLElement).closest('.md-lang-input')) return
    const drawing = (e.target as HTMLElement).closest('.md-preview')?.querySelector('svg.md-wave')
    const wave = drawing && this.measuredWave(drawing)
    const offers = wave ? this.waveOffers() : []
    const image = (e.target as HTMLElement).closest<HTMLElement>('.md-image')
    if (image) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, view.posAtDOM(image, 0))).setMeta(pickedKey, true))
    const sel = view.state.selection
    const inTable = !!cmd.ancestor(sel.$from, (x) => x.type === n.table)
    const link = this.linkAtCaret()
    const has = !sel.empty
    const heading = (i: number): PopupItem => ({ id: `heading${i}`, label: tr(`${'一二三四五六'[i - 1]}级标题`, `Heading ${i}`), checked: sel.$from.parent.type === n.heading && sel.$from.parent.attrs.level === i })
    const at = formatAt(view.state, this.editor)
    const shown = image && this.images.shownWidth()
    const onPaper = image && this.images.onPaper()
    const alignItems: PopupItem[] = ([['left', tr('靠左', 'Align Left')], ['center', tr('居中', 'Centre')], ['right', tr('靠右', 'Align Right')]] as const).map(([v, label]) => ({ id: `align:${v}`, label, checked: at.align === v, enabled: at.text }))
    const items: PopupItem[] = [
      ...(wave ? [...offers.filter((o) => o.id === 'copy' || wave.to).map((o) => ({ id: `wave:${o.id}`, label: o.id === 'copy' ? tr(`复制“${wave.text}”`, `Copy “${wave.text}”`) : o.label })).reverse(), { separator: true }] : []),
      ...(figure?.kind === 'diagram' && !figure.name ? [{ id: 'caption', label: tr('加图注', 'Add Caption') }] : figure?.kind === 'table' && !figure.name ? [{ id: 'caption', label: tr('加表题', 'Add a Title') }] : []), ...takeItems,
      ...(image ? [
        { label: tr('图片宽度', 'Image Width'), submenu: [{ id: 'imageWidth:0', label: tr('原始大小', 'Original Size'), checked: !at.image?.sized }, { separator: true }, ...IMAGE_WIDTHS.map((w) => ({ id: `imageWidth:${w}`, label: w === 100 ? tr('与正文同宽', 'As Wide as the Text') : tr(`正文的 ${w}%`, `${w}% of the Text`), checked: !!at.image?.sized && shown === w }))] },
        ...alignItems, { separator: true },
        ...(onPaper === null ? [] : [{ id: 'imageOnPaper', label: tr('融入纸面', 'Print on the Paper'), checked: onPaper }]),
        { id: 'imageSyntax', label: tr('切换图片语法', 'Switch Image Syntax') }, { id: 'imageCopyTo', label: tr('复制图片到…', 'Copy Image To…') }, { id: 'imageMoveTo', label: tr('重命名/移动图片到…', 'Rename / Move Image To…') },
        { id: 'imageReveal', label: tr('打开图片位置', 'Open Image Location') }, { id: 'imageDelete', label: tr('删除图片文件', 'Delete Image File') }, { separator: true }] : []),
      ...(link ? [{ id: 'openLink', label: tr('打开链接', 'Open Link') }, { id: 'copyLink', label: tr('复制链接地址', 'Copy Link Address') }, { separator: true }] : []),
      { role: 'cut', label: tr('剪切', 'Cut'), enabled: has || !!image }, { role: 'copy', label: tr('复制', 'Copy'), enabled: has || !!image }, { role: 'paste', label: tr('粘贴', 'Paste') },
      { label: tr('复制/粘贴为…', 'Copy / Paste as…'), submenu: [
        { id: 'copyPlain', label: tr('复制为纯文本', 'Copy as Plain Text'), enabled: has }, { id: 'copyMarkdown', label: tr('复制为 Markdown', 'Copy as Markdown'), enabled: has },
        { id: 'copyHtml', label: tr('复制为 HTML 代码', 'Copy as HTML Code'), enabled: has }, { id: 'pastePlain', label: tr('粘贴为纯文本', 'Paste as Plain Text') }] }, { separator: true },
      ...(inTable ? [{ label: tr('表格', 'Table'), submenu: this.tableItems() }] : []),
      { label: tr('格式', 'Format'), submenu: [
        { id: 'strong', label: tr('加粗', 'Strong') }, { id: 'em', label: tr('斜体', 'Emphasis') }, { id: 'underline', label: tr('下划线', 'Underline') }, { id: 'strike', label: tr('删除线', 'Strike') }, { id: 'highlight', label: tr('高亮', 'Highlight') },
        { id: 'code', label: tr('代码', 'Code') }, { id: 'inlineMath', label: tr('内联公式', 'Inline Math') }, { id: 'link', label: tr('超链接', 'Hyperlink') }, { separator: true },
        { label: tr('文字颜色', 'Text Colour'), submenu: [{ id: 'textColor:', label: tr('默认颜色', 'Default Colour'), checked: !at.color }, { separator: true }, ...textColors().map((c) => ({ id: `textColor:${c.value}`, label: c.label, checked: at.color?.toLowerCase() === c.value }))] },
        { id: 'clearFormat', label: tr('清除样式', 'Clear Format') }] },
      { label: tr('段落', 'Paragraph'), submenu: [...[1, 2, 3, 4, 5, 6].map(heading), { id: 'paragraph', label: tr('段落', 'Paragraph') }, { separator: true }, ...alignItems, { separator: true },
        { id: 'quote', label: tr('引用', 'Quote') }, { id: 'orderedList', label: tr('有序列表', 'Ordered List') }, { id: 'bulletList', label: tr('无序列表', 'Unordered List') }, { id: 'taskList', label: tr('任务列表', 'Task List') }] },
      { label: tr('插入', 'Insert'), submenu: [
        { id: 'localImage', label: tr('图像…', 'Image…') }, { id: 'footnote', label: tr('脚注', 'Footnote') }, { id: 'remark', label: tr('批注', 'Note to Myself') }, { id: 'linkRef', label: tr('链接引用', 'Link Reference') }, { id: 'hr', label: tr('水平分割线', 'Horizontal Line') }, { separator: true },
        { id: 'table', label: tr('表格', 'Table') }, { id: 'codeBlock', label: tr('代码块', 'Code Fences') }, { id: 'mathBlock', label: tr('公式块', 'Math Block') }, ...(this.settings.wavedrom ? [{ id: 'diagram:wave', label: tr('时序图', 'Timing Diagram') }] : []), { id: 'toc', label: tr('内容目录', 'Table of Contents') }, { id: 'frontMatter', label: 'YAML Front Matter' }, { separator: true },
        { id: 'insertBefore', label: tr('段落（上方）', 'Paragraph (before)') }, { id: 'insertAfter', label: tr('段落（下方）', 'Paragraph (after)') }] }
    ]
    const id = await window.cinnabar.popupMenu(items)
    const [name, arg] = id?.split(/:(.*)/) ?? []
    if (name === 'wave') offers.find((o) => o.id === arg)?.run(wave!)
    else if (name === 'take') await this.take(figure!, arg as 'clipboard' | 'file')
    else if (name === 'caption') this.editor.run((figure!.kind === 'table' ? cmd.tableTitle : cmd.diagramCaption)(figure!.pos))
    else if (name) this.run(name, arg || undefined)
  }
}

/** By which the editor remembers the view of a document. */
const docKey = ({ file: { path }, id }: Tab): string => path?.toLowerCase() ?? id
const nameOf = ({ file: { path }, guide }: Tab): string => (path ? basename(path) : (guide ?? tr('未命名', 'Untitled')) + '.md')

/** Formatting is the same whether it is written in signs or as a tag. */
const tagged = (...tags: string[]) => (x: InlineNode) => x.type === 'html' && tags.includes(x.value!)
const either = (type: InlineType, ...tags: string[]) => (x: InlineNode) => x.type === type || tagged(...tags)(x)

/** Below this width the toolbox would leave too little for the text; there it only comes when asked for. */
const ROOM_WITH_TOOLBOX = 600
const ROOM_BESIDE_TOOLBOX = 440
const ROOM_WITH_STRIP = 340

/** Shortcuts that keep working while a text field (find bar, search box) has focus. */
const GLOBAL = new Set(['new', 'newWindow', 'open', 'quickOpen', 'reopenClosed', 'save', 'saveAs', 'print', 'preferences', 'close', 'closeWindow', 'find', 'findNext', 'findPrev', 'replace',
  'toggleSidebar', 'toggleToolbox', 'outline', 'fileList', 'fileTree', 'searchFiles', 'proofread', 'readingMode', 'sourceMode', 'focusMode', 'typewriterMode', 'fullscreen', 'zoomReset', 'zoomIn', 'zoomOut', 'nextTab', 'prevTab', 'nextWindow', 'devTools'])
/** What an earlier version in view does not stand in the way of. */
const WHILE_READING = new Set(['requestClose', 'new', 'close', 'nextTab', 'prevTab', 'showDoc', 'saveTabs', 'setFolder', 'forgetPlaces', 'notice', 'skillsBehind', 'updateCard', 'folderChanged', 'pathChanged', 'filesMoved', 'mendLinks', 'quickOpen', 'history', 'revealFile', 'revealInSidebar',
  'copyMarkdown', 'copyPlain', 'copyHtml', 'selectAll', 'selectLine', 'selectWord', 'selectScope', 'jumpTop', 'jumpBottom', 'jumpSelection', 'find', 'findNext', 'findPrev', 'openLink', 'copyLink', 'toggleSidebar', 'toggleToolbox', 'foldToolbox',
  'outline', 'fileList', 'fileTree', 'searchFiles', 'focusMode', 'typewriterMode', 'toggleStatusBar', 'wordCount', 'textWidth', 'themePanel', 'quickStart', 'markdownReference', 'skills'])
/** What is still done while the document is only being read, and what ends that. */
const WHILE_READER = new Set(['readingMode', 'requestClose', 'close', 'nextTab', 'prevTab', 'showDoc', 'saveTabs', 'setFolder', 'forgetPlaces', 'notice', 'skillsBehind', 'updateCard', 'folderChanged', 'pathChanged', 'filesMoved', 'mendLinks', 'quickOpen', 'revealFile',
  'save', 'saveAs', 'reopenEncoding', 'lineEnding', 'deleteFile', 'export', 'print', 'copyMarkdown', 'copyPlain', 'copyHtml', 'selectAll', 'jumpTop', 'jumpBottom', 'find', 'findNext', 'findPrev', 'toggleStatusBar', 'wordCount', 'textWidth', 'themePanel', 'quickStart', 'markdownReference', 'skills'])
const ENDS_READER = new Set(['new', 'import', 'history', 'revealInSidebar', 'toggleSidebar', 'toggleToolbox', 'foldToolbox', 'outline', 'fileList', 'fileTree', 'searchFiles', 'proofread', 'sourceMode', 'focusMode', 'typewriterMode', 'replace'])
const ABOUT_TABS = new Set(['new', 'close', 'nextTab', 'prevTab'])
/** When these do not apply, the key goes on to the editor or an embedded code block. */
const PASS_THROUGH = new Set(['selectAll', 'tableRowBelow', 'tableColLeft', 'tableColRight', 'tableDeleteRow', 'moveUp', 'moveDown', 'jumpTop', 'jumpBottom', 'selectWord', 'deleteWord', 'selectLine'])

/** 图 2, 公式 (2) */
const calledIn = (x: Numbered): string => `${{ figure: tr('图', 'Figure'), table: tr('表', 'Table'), formula: tr('公式', 'Formula') }[x.kind]} ${x.kind === 'formula' ? `(${x.number})` : x.number}`

/** Whether the page the text stands on is dark. A theme may colour the body, the page or neither. */
function paperIsDark(): boolean {
  document.documentElement.classList.remove('dark-paper')
  const probe = h('i', { hidden: true })
  probe.style.backgroundColor = 'var(--bg-color)'
  document.body.append(probe)
  const colors = [document.body, document.documentElement, document.getElementById('write'), probe].map((el) => (el ? getComputedStyle(el).backgroundColor.match(/[\d.]+/g)?.map(Number) : null))
  probe.remove()
  const [r, g, b] = colors.find((c) => c && (c[3] ?? 1) > 0.5) ?? [255, 255, 255]
  return 0.299 * r + 0.587 * g + 0.114 * b < 128
}
