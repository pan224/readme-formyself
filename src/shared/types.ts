/** Types shared by the main process, the preload bridge and both renderer pages. */

export type LineEnding = 'lf' | 'crlf'

export interface Settings {
  language: 'auto' | 'zh' | 'en'
  // General
  onLaunch: 'new' | 'lastFile' | 'lastFolder'
  checkUpdates: boolean
  /** Where installers come from: GitHub, mirrors of it, or whatever is fastest. */
  updateSource: 'auto' | 'official' | 'mirror'
  autoSave: boolean
  /** Keeps earlier versions of documents. */
  keepHistory: boolean
  /** Pictures with a light ground take the colour of the page. */
  picturesOnPaper: boolean
  /** The description of a picture that stands alone is shown below it, with a number. */
  pictureCaptions: boolean
  /** All formulas in blocks have a number, not only those with a `\label` or in an environment that gives one. */
  numberAllMath: boolean
  /** Comments and footnotes beside the text. */
  marginNotes: boolean
  /** What happens to links when the document they lead to is renamed or moved. */
  linksOnMove: 'ask' | 'always' | 'never'
  // Appearance
  colorMode: 'light' | 'dark' | 'system'
  /** Theme by day. */
  theme: string
  /** Theme by night. */
  darkTheme: string
  /** `unified` draws the title bar and menus in the theme's colours; `classic` uses the ones of Windows. */
  windowStyle: 'unified' | 'classic'
  fontSize: number
  /** Width of the text in percent of the space it has; 0 leaves it to the theme. */
  textWidth: number
  zoom: number
  showStatusBar: boolean
  sidebarVisible: boolean
  /** The side bar on the right with the formatting buttons. */
  toolboxShown: boolean
  /** All of it, or a strip with the most used ones. */
  toolboxOpen: boolean
  sidebarMode: 'files' | 'outline'
  fileView: 'tree' | 'list'
  fileSort: 'name' | 'natural' | 'modified' | 'created'
  fileSortDesc: boolean
  groupByFolder: boolean
  collapsibleOutline: boolean
  readingSpeed: number
  // Editor
  indentSize: 2 | 4 | 8
  autoPairBrackets: boolean
  autoPairMarkdown: boolean
  spellcheck: boolean
  spellLanguage: string
  copyMarkdownAsPlainText: boolean
  copyWholeLine: boolean
  defaultLineEnding: LineEnding
  typewriterAlwaysCenter: boolean
  // Image
  imageInsertAction: 'none' | 'copyToFolder' | 'copyToAssets' | 'copyToNamedAssets' | 'upload'
  imageFolder: string
  /** Names of copied images: by chapter title, by chapter number, or as they were. */
  imageNaming: 'chapter' | 'number' | 'original'
  imageActionForLocal: boolean
  imageActionForRemote: boolean
  imagePreferRelative: boolean
  imageDotSlash: boolean
  imageEscapeUrl: boolean
  imageUploadCommand: string
  // Markdown
  inlineMath: boolean
  subscript: boolean
  superscript: boolean
  highlight: boolean
  mermaid: boolean
  /** Timing diagrams. */
  wavedrom: boolean
  /** The older ones, `flow` and `sequence`. */
  flowcharts: boolean
  alerts: boolean
  emojiAutocomplete: boolean
  headingStyle: 'atx' | 'setext'
  bulletMarker: '-' | '*' | '+'
  orderedDelimiter: '.' | ')'
  codeLineNumbers: boolean
  codeWrap: boolean
  // Export
  pandocPath: string
  /** A Word document whose styles, margins and headers exported ones get. Empty: those of Pandoc. */
  wordTemplate: string
  pdfPageSize: 'A4' | 'A3' | 'A5' | 'Letter' | 'Legal'
  pdfMargin: number
  pdfHeaderFooter: boolean
  exportTheme: string
  /** A name that is put as a seal at the end of exported documents. Empty: none. */
  sealText: string
  imageExportWidth: number
}

export interface DocFile {
  path: string
  content: string
  encoding: string
  bom: boolean
  lineEnding: LineEnding
  mtime: number
}

export interface FileEntry {
  name: string
  path: string
  isDir: boolean
  mtime: number
  ctime: number
  children?: FileEntry[]
}

export interface FileSummary {
  path: string
  name: string
  dir: string
  mtime: number
  ctime: number
  excerpt: string
}

export interface SearchHit {
  path: string
  line: number
  text: string
  start: number
  end: number
}

/** A link that leads to a document. */
export interface LinkHit extends SearchHit {
  /** The headings it stands below, the outermost first. */
  chapters: string[]
  /** The part of its address after `#`, or nothing. */
  heading: string
  /** How it is written, and how far into its line. */
  source: string
  at: number
}

/** Where a link in a document leads. */
export interface LinkTarget {
  path: string
  /** Null if nobody may look, or there was no answer. */
  there: boolean | null
  /** The heading in it that the address names, as it is called there, or else as the address has it. */
  part: string
  /** The document has no such heading. */
  partLost: boolean
}

export interface LinkPreview extends LinkTarget {
  /** What stands there: the part the address names, or else the beginning. */
  text: string
  /** All notes and links by reference of that document, which the text may need. */
  defs: string
}

export interface SearchResult {
  hits: SearchHit[]
  /** How many documents were read. */
  searched: number
  /** There are more places or more documents than one search takes. */
  more: boolean
}

export interface SearchOptions {
  query: string
  caseSensitive: boolean
  wholeWord: boolean
  regexp: boolean
}

export interface ThemeInfo {
  id: string
  label: string
  builtin: boolean
  dark: boolean
  /** The theme's CSS variables that colour the interface around the text, for swatches and the preferences window. */
  vars: Record<string, string>
  /** Colour of its main heading, when the theme sets one. */
  heading: string | null
  /** Those of one temperament stand together, and a sentence says what each is for. Themes of the user have neither. */
  group: string
  about: string
}

/** One entry of the application menu, for the menu bar drawn by the page. */
export interface MenuNode {
  label: string
  /** Letter that opens it together with Alt. */
  mnemonic: string
  key: string
  type: 'normal' | 'separator' | 'submenu' | 'checkbox' | 'radio'
  enabled: boolean
  checked: boolean
  items: MenuNode[]
}

export interface Draft {
  id: string
  path: string | null
  content: string
  time: number
  /** The file as this text was made from it: another program can have changed it since. */
  of?: Omit<DocFile, 'path' | 'content'>
}

/** An earlier text of a document. `time` is when it was written, `chars` its length without spaces. */
export interface DocVersion {
  id: string
  time: number
  chars: number
}

/** A document for a window to show. */
/** A document with addresses that no longer lead where they did, because something was moved. */
export interface MovedLinks {
  path: string
  /** It was moved itself. */
  own: boolean
  /** The new ones, by `addressKey` of the old. */
  addresses: Record<string, string>
}

/** What one looks for in a document from outside. */
export interface DocOutline {
  path: string
  /** Its first heading, or what the front matter says. */
  title: string
  headings: { level: number; text: string; id: string; line: number }[]
}

export interface OpenDoc {
  /** What page and main process call it as long as it is open there; its draft has the same name. */
  id: string
  /** Null for a text that has no file yet. */
  file: DocFile | null
  /** Unsaved text that takes the place of what is in the file. */
  draft?: Draft | null
  /** It comes from another window, not from a crash. */
  moved?: boolean
  /** The text of the draft was not unsaved; there is just no file to read it from. */
  clean?: boolean
  /** Nobody knows about its file: the drive or computer it is on has not answered. */
  silent?: boolean
  /** The heading that the link which led here names. */
  heading?: string
}

export interface InitialState {
  settings: Settings
  locale: 'zh' | 'en'
  /** One for each tab, and which of them is in view. */
  docs: OpenDoc[]
  shown: number
  folder: string | null
  /** The window is about the folder: show it, whatever the side bar showed last. */
  showFolder: boolean
  theme: string
  keys: Record<string, string>
  /** The page draws the title bar and menu bar itself. */
  ownTitleBar: boolean
  update: UpdateState
}

/** One of the programs that can learn to write for this editor, see `main/skill.ts`. */
export interface SkillPlace {
  id: string
  name: string
  /** Where it looks for skills, for people to read. */
  folder: string
  /** It seems to be used on this computer. */
  found: boolean
  state: 'none' | 'current' | 'old' | 'changed'
  /** Of what is `changed`: this app has a later one than that which was changed. */
  newer: boolean
  /** The others in whose folders it looks as well. */
  reads: string[]
}

/** How it stands with a newer version of the app. */
export interface UpdateState {
  phase: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'failed'
  /** The version that is running. */
  now: string
  /** Whether it came by the installer, and so can be replaced by one. */
  installed: boolean
  /** Whether only the program is replaced, which takes a restart instead of the installer. */
  soft?: boolean
  /** The newer version and the size of its download, once they are known. */
  version?: string
  size?: number
  /** Bytes of it that are there, also of a download that was stopped. */
  done?: number
  /** Bytes per second. */
  speed?: number
  /** Connections to GitHub and to mirrors. */
  official?: number
  mirrors?: number
  failed?: 'check' | 'download'
  message?: string
}

export type ExportFormat =
  | 'pdf' | 'html' | 'html-plain' | 'image'
  | 'docx' | 'odt' | 'rtf' | 'epub' | 'latex' | 'mediawiki' | 'rst' | 'textile' | 'opml'

export interface ExportRequest {
  format: ExportFormat
  title: string
  html: string
  sourcePath: string | null
  /** For Pandoc: properties of the document, and whether it has a table of contents. */
  meta?: Record<string, string>
  toc?: boolean
}

/** A diagram, formula or table by itself. */
export interface FigureRequest {
  to: 'clipboard' | 'file'
  html: string
  width: number
  /** What the file is to be called. */
  name: string
  sourcePath: string | null
  /** The same as a drawing, if it is one. */
  svg?: string
}

export interface MenuState {
  sourceMode: boolean
  readingMode: boolean
  focusMode: boolean
  typewriterMode: boolean
  sidebarVisible: boolean
  toolboxShown: boolean
  sidebarMode: Settings['sidebarMode']
  fileView: Settings['fileView']
  showStatusBar: boolean
  lineEnding: LineEnding
  /** What stands between the chapter and the number of a figure, or null if they are counted through the whole text. */
  numbering: '-' | '.' | null
}

/** Where an image stands in the document, for its file name. */
export interface ImagePlace {
  chapter: string
  n: number
  /** What pictures of the document may be called after, to know a name that one of them had before. */
  chapters?: string[]
  /** Paths, in lower case, of its pictures that are not in the text any more. If the same one comes back, it gets its file and its number back. */
  free?: string[]
}

export interface ImageMove { from: string; to: string }

export type SaveResult =
  | { ok: true; file: DocFile }
  | { ok: false; reason: 'cancelled' | 'conflict' | 'gone' | 'error'; message?: string; /** Of the file, if the attempt has changed it. */ mtime?: number }

/** The API the preload script exposes as `window.cinnabar`. */
/** A file of a simulator (`main/vcd.ts`). Times are in units of `second` seconds. */
export interface VcdInfo { name: string; second: number; /** The first and the last moment. */ start: number; end: number; /** In bytes. */ size: number; /** What was captured on a board, by the samples: `second` means nothing then. `trigger` is where to look first. */ ila: boolean; trigger: number | null; signals: { name: string; scope: string; width: number; /** Not one of the design. */ hidden?: boolean }[] }
/** What a signal is at the beginning, and what it becomes when. */
export interface VcdTrace { id: number; name: string; width: number; real: boolean; start: string; changes: [time: number, value: string][]; /** More often than anybody could see, so not all of it is here. */ many?: boolean }
export interface VcdMoment { at: number; kind: 'trigger' | 'pause' }
export interface VcdView { from: number; /** The length of a cell. */ step: number; cells: number; second: number; clock: number; traces: VcdTrace[]; /** In a capture, what is worth a line. */ moments: VcdMoment[]; /** There is more after this, but too much of it. */ until: number | null }

export interface Bridge {
  init(): Promise<InitialState>
  onCommand(cb: (id: string, arg?: unknown) => void): void
  onSettings(cb: (s: Settings, theme: string) => void): void
  /** A document to show in this window, sent when another part of the app opens one here. */
  onLoadFile(cb: (d: OpenDoc) => void): void
  /** The file of an open document changed on disk; null when it was deleted. */
  onFileChanged(cb: (id: string, f: DocFile | null) => void): void
  /** `moved` is false if files were only written, and none came or went. */
  onFolderChanged(cb: (moved: boolean) => void): void
  setSettings(patch: Partial<Settings>): Promise<Settings>
  /** Runs a command implemented by the main process (windows, dialogs, zoom...). */
  mainCommand(id: string, arg?: unknown): void
  setMenuState(s: MenuState): void
  onFullscreen(cb: (on: boolean) => void): void
  onUpdate(cb: (s: UpdateState) => void): void
  /** The current application menu, top level first. */
  menu(): Promise<MenuNode[]>
  /** Chooses an entry of the menu last returned by `menu()`, by its index on each level. */
  menuClick(path: number[]): void
  /** Reports the colours of the loaded theme so window buttons and native menus can match. */
  setFrame(f: { dark: boolean; color: string; symbol: string }): void
  /** The document in view. */
  setDocState(s: { id: string; dirty: boolean; title: string }): void

  /** Reads a file for the document `id`. Null if it cannot be read, or is open in another tab or window, which then comes to the front. */
  openFile(id: string, path: string, encoding?: string): Promise<DocFile | null>
  openPath(path: string, newWindow: boolean): void
  save(req: { id: string; path: string | null; content: string; encoding: string; bom: boolean; lineEnding: LineEnding; mtime: number; saveAs: boolean; force?: boolean; /** The file is known to be gone and shall come back. */ back?: boolean; /** Completes the save just made, whose text is no version of its own. */ amends?: boolean; suggestedName: string }): Promise<SaveResult>
  confirmDiscard(name: string): Promise<'save' | 'discard' | 'cancel'>
  /** Resolves with the index of the chosen button. Escape chooses `cancelId`, by default the last one. */
  confirm(message: string, detail: string, buttons: string[], defaultId?: number, cancelId?: number): Promise<number>
  /** This window no longer has the document open. With `remember`, "Reopen Closed File" brings its file back. */
  closeDoc(id: string, remember: boolean): void
  /** Takes the document to a window of its own, with its unsaved text if there is any. */
  moveDoc(id: string, text: Pick<Draft, 'content' | 'of'> & { unsaved: boolean }): void
  closeWindow(force: boolean): void
  saveDraft(d: Draft): void
  removeDraft(id: string): void

  readFolder(path: string): Promise<FileEntry[]>
  listFiles(path: string): Promise<FileSummary[]>
  /** The paths of the documents in a folder and all folders in it. */
  fileNames(path: string): Promise<string[]>
  /** Ends the search before it, if that is still going on; what that one returns then means nothing. */
  searchFolder(path: string, o: SearchOptions): Promise<SearchResult>
  chooseFolder(): Promise<string | null>
  watchFolder(path: string | null): void
  /** The places in the documents below `folder` that link to this one. */
  linksTo(path: string, folder: string): Promise<LinkHit[]>
  /** Where the links of a document lead, by their addresses; null for one that leads to no other document. */
  linkTargets(path: string, addresses: string[]): Promise<(LinkTarget | null)[]>
  linkPreview(path: string, address: string): Promise<LinkPreview | null>
  /** Whether these files, by their whole paths, are there; null where that cannot be told. */
  filesThere(paths: string[]): Promise<(boolean | null)[]>
  /** Titles and headings of all documents in a folder. With null, nobody waits for those asked for before. */
  /** With `titles`, only those: of thousands of documents the headings are much to hand over. */
  outlines(folder: string | null, titles?: boolean): Promise<DocOutline[]>
  /** Earlier versions of a document, the newest first, and what is in its file now, which has the id `file`. */
  versions(path: string): Promise<{ versions: DocVersion[]; file: DocVersion | null }>
  versionText(path: string, id: string): Promise<string | null>
  /** Keeps a text that is about to go. With `next`, which takes its place, it is up to the store whether that is worth it. */
  keepVersion(path: string, text: string, written: number, next?: string): Promise<void>
  historySize(): Promise<number>
  /** Asks first. Returns what is left. */
  clearHistory(): Promise<number>
  /** Documents in `folder` whose links or pictures have to follow a file or folder that was moved. `texts` are those not saved yet. */
  movedLinks(from: string, to: string, folder: string, texts: { path: string; text: string }[]): Promise<MovedLinks[]>
  /** What addresses in a text have to be once it stands in the document `to` instead of `from`, by `addressKey`. */
  addressesFrom(from: string, to: string, addresses: { address: string; around: 'brackets' | 'bare' | 'attribute' }[]): Promise<Record<string, string>>
  /** Changes these addresses, in the files or in what is open and unsaved. Resolves to what could not be done. */
  /** Which files could not be changed, and why. Without a message the document is open and has the change, which nobody has saved. */
  mendLinks(list: MovedLinks[], from: string, to: string): Promise<{ path: string; message: string }[]>
  fileOp(op: 'newFile' | 'newFolder' | 'rename' | 'trash' | 'duplicate' | 'move', path: string, arg?: string): Promise<{ ok: boolean; path?: string; message?: string }>
  reveal(path: string): void
  openExternal(url: string, base: string | null): Promise<void>
  recent(): Promise<{ files: string[]; folders: string[] }>

  themes(): Promise<ThemeInfo[]>
  themeCss(id: string): Promise<string>

  pickImages(): Promise<string[]>
  /** Asks for what a simulator has written. `null` if nobody chose one, a message if it cannot be read. */
  openVcd(): Promise<VcdInfo | string | null>
  vcdView(ids: number[], at: number, cells: number, clock?: number): Promise<VcdView>
  vcdNext(id: number, at: number, way: 1 | -1): Promise<number | null>
  /** Puts the file of the signals beside the document, where its pictures are: all of it, or all signals between two moments, whose name ends with `called`. */
  keepVcd(req: { docPath: string; copyTo: string | null; part: { called: string; from: number; to: number } | null }): Promise<{ ok: boolean; path?: string; message?: string }>
  closeVcd(): void
  /** `original` in the answer is set when the image was copied to the image folder under a name made from `place`; `waits` when that has to happen once the document has a path. */
  importImage(req: { source?: string; data?: ArrayBuffer; mime?: string; docPath: string | null; copyTo: string | null; inserted?: boolean; place?: ImagePlace }): Promise<{ ok: boolean; src?: string; original?: string; waits?: boolean; message?: string }>
  /** Renames images in the image folder to match their places, given in document order. Resolves with the addresses that changed. */
  arrangeImages(req: { docPath: string; copyTo: string | null; items: { src: string; chapter: string; original: string }[] }): Promise<ImageMove[]>
  /** Takes back what `arrangeImages` did. */
  unarrangeImages(docPath: string, moves: ImageMove[]): Promise<void>
  /** Brings images from wherever they are into the folder of the document, after asking. Those that are `fixed` are only copied. Resolves with the paths. */
  gatherImages(req: { docPath: string; copyTo: string | null; items: { src: string; fixed: boolean }[] }): Promise<{ moves: ImageMove[]; message?: string }>
  /** Takes back what `gatherImages` did last for this document. */
  ungatherImages(docPath: string): Promise<void>
  /** What addresses of a document become when these files, given by their paths, are elsewhere, by `addressKey`, and how the files are addressed before and after. */
  addressesAfter(docPath: string, addresses: { address: string; around: 'brackets' | 'bare' | 'attribute' }[], moves: ImageMove[]): Promise<{ addresses: Record<string, string>; files: ImageMove[] }>
  /** Brings a document's images along after it was saved somewhere else, or for the first time (`from` is null). */
  carryImages(req: { from: string | null; to: string; copyTo: string | null; items: { src: string; waits: boolean; place: ImagePlace }[] }): Promise<(ImageMove & { original?: string; /** A copy lies where the address leads from the new place, which is therefore the one of before. */ same?: boolean })[]>
  /** Moves the images in the document's image folder that no document mentions to the Recycle Bin, after asking. `text` is the document as it is now. */
  cleanImages(req: { docPath: string; copyTo: string | null; text: string }): Promise<{ removed: string[]; message?: string }>
  /** `path` is the local file that the address leads to, if any. */
  /** `first`: nobody has been asked yet, which is only once. */
  skillPlaces(): Promise<{ places: SkillPlace[]; first: boolean }>
  /** Has the skill where it is wanted, and nowhere else. What somebody has changed stays, unless it is to be replaced. */
  setSkill(ids: string[], replace?: string[]): Promise<{ failed: string[] }>
  /** `path` in the answer: where the file is now. `followed`: the document leads there already, and `filesMoved` tells the page. */
  imageFileOp(op: 'copyTo' | 'moveTo' | 'delete' | 'reveal', src: string, path: string | null, docPath: string | null): Promise<{ ok: boolean; src?: string; path?: string; followed?: boolean; message?: string }>
  /** The documents in a folder that show a file or lead to it. */
  leadingTo(path: string, folder: string): Promise<string[]>
  pathForFile(f: File): string

  exportDoc(r: ExportRequest): Promise<{ ok: boolean; path?: string; message?: string }>
  takeFigure(r: FigureRequest): Promise<{ ok: boolean; path?: string; message?: string }>
  /** Shows the pages in a window of their own, from which they are printed. */
  print(html: string, title: string): void
  importDoc(): Promise<{ name: string; markdown: string } | null>
  popupMenu(items: PopupItem[]): Promise<string | null>
  writeClipboard(d: { text?: string; html?: string }): void
  readClipboardText(): Promise<string>
}

export interface PopupItem {
  id?: string
  label?: string
  accelerator?: string
  enabled?: boolean
  checked?: boolean
  separator?: boolean
  role?: 'cut' | 'copy' | 'paste' | 'selectAll'
  submenu?: PopupItem[]
}
