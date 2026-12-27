import { app, BrowserWindow, dialog, screen, shell, type ContextMenuParams, type Menu, type MouseInputEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import type { DocFile, Draft, InitialState, MenuState, OpenDoc } from '../shared/types'
import { cleanArg } from '../shared/args'
import { tr } from '../shared/i18n'
import { isMarkdown, look, lookFor, noAnswer, readDoc, reason, showsInSidebar } from './files'
import { SCHEME, serverOf, themeColors } from './protocol'
import { activeTheme, locale, rememberClosed, rememberFile, rememberFolder, saveState, settings, shortcuts, state, userDir } from './store'

/** What the main process knows of an open document. */
export interface Doc {
  id: string
  path: string | null
  mtime: number
  /** The one chosen by the user, if it could not be told from the file. */
  encoding: string | null
  dirty: boolean
  /** It is being saved: what the file looks like meanwhile is nobody else's doing. */
  writing: boolean
  watcher: FSWatcher | null
  /** Changes with every attempt to watch the file, and when it is let go. */
  watching: number
}

export interface Win {
  win: BrowserWindow
  /** The documents in its tabs, by id, and the one in view. */
  docs: Map<string, Doc>
  shown: string
  forceClose: boolean
  ready: boolean
  /** What came for its page before that was listening. */
  waiting: [channel: string, ...args: unknown[]][]
  hung: boolean
  menu: MenuState | null
  ownTitleBar: boolean
  /** The menu its page is showing; clicks refer to this one even if it has been rebuilt since. */
  shownMenu: Menu | null
  init: { docs: OpenDoc[]; folder: string | null; asked: boolean }
  folderWatcher: FSWatcher | null
  watching: number
  /** Folder its side bar shows. */
  folder: string | null
  /** The search in it that is going on. */
  search: AbortController | null
  /** The same for the documents that link to the one in view. */
  links: AbortController | null
  outlines: AbortController | null
  context: ContextMenuParams | null
  /** Where it was put, and where the first of the windows it was put beside is. */
  put: { x: number; y: number; home: { x: number; y: number } } | null
}

const wins = new Map<number, Win>()
export const allWins = () => [...wins.values()]
export const winOf = (contentsId: number) => wins.get(contentsId)
/** The window that had the focus last. */
let last: Win | undefined
export const focused = () => allWins().find((w) => w.win.isFocused()) ?? allWins().find((w) => w === last) ?? allWins().at(-1)
/** Sends to the page of a window. While that is still loading it does not listen, so it gets it afterwards. */
export function tell(w: Win | undefined, channel: string, ...args: unknown[]): void {
  if (!w || w.win.isDestroyed()) return
  if (w.ready) w.win.webContents.send(channel, ...args)
  else w.waiting.push([channel, ...args])
}
let onFocusChange: () => void = () => {}
export const setFocusHook = (fn: () => void) => { onFocusChange = fn }

/** Whether an error says that a file is not there, as opposed to one that cannot be read now. */
export const isMissing = (e: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')
export const samePath = (a: string | null, b: string) => a?.toLowerCase() === b.toLowerCase()
export const allDocs = () => allWins().flatMap((w) => [...w.docs.values()].map((doc) => ({ w, doc })))
export const whereOpen = (path: string) => allDocs().find(({ doc }) => samePath(doc.path, path))
/** The document in view. */
export const shownDoc = (w: Win | undefined): Doc | undefined => w?.docs.get(w.shown)
/** The page names its documents itself, so an unknown name is a new one. */
export function docOf(w: Win, id: string): Doc {
  let doc = w.docs.get(id)
  if (!doc) w.docs.set(id, doc = { id, path: null, mtime: 0, encoding: null, dirty: false, writing: false, watcher: null, watching: 0 })
  return doc
}

/** False for paths on another computer that neither an open document nor the user has led to. Merely looking there sends it the user's Windows credentials. */
export function reachable(path: string): boolean {
  const server = serverOf(path)
  return !server || state.trustedServers.includes(server) || allDocs().some(({ doc }) => serverOf(doc.path) === server)
}

export function reveal(w: Win): void {
  if (w.win.isMinimized()) w.win.restore()
  w.win.focus()
}
/** Brings a document that is open to the front, at one of its headings if a link names it. */
export function revealDoc({ w, doc }: { w: Win; doc: Doc }, heading?: string): void {
  tell(w, 'cmd', 'showDoc', { id: doc.id, heading })
  reveal(w)
}

export const preloadPath = () => join(import.meta.dirname, '../preload/index.cjs')
/** The page is told its theme in the address, so that it can load it before anything else. */
export function loadPage(win: BrowserWindow, page: string): void {
  const dev = process.env.ELECTRON_RENDERER_URL
  void win.loadURL(`${dev && !app.isPackaged ? dev : `${SCHEME}://app`}/${page}?theme=${encodeURIComponent(activeTheme())}`)
}

/** Blocks navigation away from the app and routes new windows to the default browser. */
export function lockDown(win: BrowserWindow): void {
  const { webContents } = win
  let middle = 0
  let asking = false
  const refused = new Set<string>()
  webContents.on('will-navigate', (e) => e.preventDefault())
  webContents.on('input-event', (_e, input) => { if (input.type === 'mouseUp' && (input as MouseInputEvent).button === 'middle') middle = Date.now() })
  webContents.setWindowOpenHandler(({ url, referrer }) => {
    if (/^(https?|mailto):/i.test(url)) {
      // The middle button on a link of the document. Events in frames are not reported.
      if (Date.now() - middle < 500) void shell.openExternal(url)
      else void ask(url, URL.parse(referrer?.url ?? '')?.host ?? '')
    }
    return { action: 'deny' }
  })
  // All else comes from web pages in frames of the document. They can do so without a click, and nothing tells whether there was one.
  const ask = async (url: string, from: string) => {
    if (asking || refused.has(from) || webContents.focusedFrame === webContents.mainFrame) return
    asking = true
    const { response } = await dialog.showMessageBox(win, {
      type: 'question', message: tr(`文档中的网页${from && ` ${from} `}想打开另一个地址`, `A web page in this document${from && `, ${from},`} wants to open another address`), detail: url.slice(0, 300),
      buttons: [tr('打开', 'Open'), tr('取消', 'Cancel')], defaultId: 1, cancelId: 1, noLink: true
    }).finally(() => { asking = false })
    if (response === 0) void shell.openExternal(url)
    else refused.add(from)
  }
}

function nextBounds(): { width: number; height: number; x?: number; y?: number } {
  const { width, height, x, y } = state.bounds
  const before = allWins().at(-1)
  if (before) {
    const b = before.win.getNormalBounds()
    const { workArea: a } = screen.getDisplayMatching(b)
    const next = { x: b.x + 28, y: b.y + 28, width: Math.min(b.width, a.width), height: Math.min(b.height, a.height) }
    // At the lower right corner of the screen the row begins anew.
    if (next.x + next.width > a.x + a.width) next.x = a.x
    if (next.y + next.height > a.y + a.height) next.y = a.y
    return next
  }
  if (x === undefined || y === undefined) return { width, height }
  const on = screen.getAllDisplays().some(({ workArea: a }) => x < a.x + a.width - 60 && x + width > a.x + 60 && y >= a.y - 10 && y < a.y + a.height - 60)
  return on ? { width, height, x, y } : { width, height }
}

/** One less than the bar in app.css, so that a line along its lower edge goes on below the buttons. */
export const TITLE_BAR_HEIGHT = 35
/** Options for a window whose page draws the title bar; Windows still draws the buttons in its corner. */
export function unifiedFrame() {
  const { color, symbolColor } = themeColors(activeTheme())
  return { backgroundColor: color, titleBarStyle: 'hidden' as const, titleBarOverlay: { color, symbolColor, height: TITLE_BAR_HEIGHT } }
}

export function createWindow(init: Partial<Win['init']> & { shown?: string } = {}): Win {
  const ownTitleBar = settings.windowStyle !== 'classic'
  const bounds = nextBounds()
  const beside = allWins().at(-1)
  const win = new BrowserWindow({
    ...bounds, minWidth: 480, minHeight: 300, show: false, title: 'Cinnabar',
    ...(ownTitleBar ? unifiedFrame() : { backgroundColor: themeColors(activeTheme()).color }),
    webPreferences: { preload: preloadPath(), sandbox: true, contextIsolation: true, spellcheck: true }
  })
  const docs = init.docs?.length ? init.docs : [{ id: randomUUID(), file: null }]
  const w: Win = {
    win, docs: new Map(docs.map(({ id, file, draft, clean }) => [id, { id, path: file?.path ?? draft?.path ?? null, mtime: file?.mtime ?? 0, encoding: null, dirty: !!draft && !clean, writing: false, watcher: null, watching: 0 }])),
    shown: init.shown ?? docs[0].id, forceClose: false, ready: false, waiting: [], hung: false, menu: null, ownTitleBar, shownMenu: null,
    init: { docs, folder: init.folder ?? null, asked: init.asked ?? false }, folderWatcher: null, watching: 0, folder: null, search: null, links: null, outlines: null, context: null,
    put: beside ? { x: bounds.x!, y: bounds.y!, home: beside.put?.home ?? beside.win.getNormalBounds() } : null
  }
  // `webContents` is gone by the time 'closed' fires, so keep the id.
  const id = win.webContents.id
  wins.set(id, w)
  lockDown(win)
  if (state.bounds.maximized && wins.size === 1) win.maximize()
  win.webContents.on('context-menu', (_e, params) => { w.context = params })
  win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(settings.zoom))
  // Tests must not steal focus from whoever is using the computer.
  win.once('ready-to-show', () => (process.env.CINNABAR_E2E ? win.showInactive() : win.show()))
  win.on('focus', () => { last = w; onFocusChange() })
  win.on('enter-full-screen', () => win.webContents.send('fullscreen', true))
  win.on('leave-full-screen', () => win.webContents.send('fullscreen', false))
  const { session } = win.webContents
  win.on('close', (e) => {
    // Now and then the window is gone by the time it hears that it is to close, though it was there a moment before, and then everything of it throws.
    let there = false
    try { there = !win.isDestroyed() && !!win.webContents } catch { /* gone */ }
    // Only the editor knows for certain whether text is unsaved, so ask it unless it cannot answer (a draft is kept then).
    if (there && w.ready && !w.hung && !w.forceClose) {
      e.preventDefault()
      win.webContents.send('cmd', 'requestClose', agreed ? 'agreed' : undefined)
      return
    }
    const bounds = there && { ...win.getNormalBounds(), maximized: win.isMaximized() }
    // Reading places: the browser writes them out only now and then.
    session.flushStorageData()
    if (bounds) {
      // Nobody has moved it: the place to remember is that of the first one, or the app would begin a little lower each time.
      const { put } = w
      if (put && Math.abs(bounds.x - put.x) < 3 && Math.abs(bounds.y - put.y) < 3) Object.assign(bounds, { x: put.home.x, y: put.home.y })
      saveState({ bounds })
    }
    for (const { path } of w.docs.values()) if (path) rememberClosed(path)
  })
  win.on('closed', () => {
    for (const doc of w.docs.values()) doc.watcher?.close()
    w.folderWatcher?.close()
    w.search?.abort()
    wins.delete(id)
    onFocusChange()
  })
  win.webContents.on('render-process-gone', () => { w.forceClose = true })
  win.on('unresponsive', () => { w.hung = true })
  win.on('responsive', () => { w.hung = false })
  for (const doc of w.docs.values()) if (doc.path) void watchFile(w, doc)
  loadPage(win, 'index.html')
  return w
}

/** All windows have agreed to close, and need not ask again. */
let agreed = false
let answer: ((yes: boolean) => void) | null = null
export const answerClose = (yes: boolean): void => { if (yes) answer?.(true); else { agreed = false; answer?.(false) } }
/** Asks in every window about unsaved text, before the first one closes: whoever cancels in the last wants all of them to stay. */
export async function mayAllClose(): Promise<boolean> {
  agreed = false
  for (const w of allWins()) {
    if (!w.ready || w.hung || w.win.isDestroyed()) continue
    const yes = await new Promise<boolean>((r) => {
      answer = r
      w.win.once('closed', () => r(true))
      tell(w, 'cmd', 'requestClose', 'ask')
    })
    answer = null
    if (!yes) return false
  }
  return (agreed = true)
}

export function initialState(w: Win): Omit<InitialState, 'update'> {
  const { docs, folder, asked } = w.init
  const { path } = shownDoc(w)!
  w.ready = true
  // After the answer this is part of, with which the page begins to listen.
  setImmediate(() => { for (const m of w.waiting.splice(0)) tell(w, ...m) })
  return {
    settings, locale: locale(), theme: activeTheme(), ownTitleBar: w.ownTitleBar, keys: shortcuts(),
    docs, shown: Math.max(0, docs.findIndex((d) => d.id === w.shown)), folder: folder ?? (path ? dirname(path) : null),
    // Who keeps the side bar closed gets to see it only for a folder they have just asked for.
    showFolder: !!folder && docs.every((d) => !d.file && !d.draft) && (asked || settings.sidebarVisible)
  }
}

/** Records which file a document is in and starts watching it. */
export function attach(w: Win, doc: Doc, file: Pick<DocFile, 'path' | 'mtime'>): void {
  const changed = !samePath(doc.path, file.path)
  doc.path = file.path
  doc.mtime = file.mtime
  if (changed || !doc.watcher) void watchFile(w, doc)
  rememberFile(file.path)
}

export function closeDoc(w: Win, id: string, remember: boolean): void {
  const doc = w.docs.get(id)
  if (!doc) return
  doc.watcher?.close()
  w.docs.delete(id)
  if (remember && doc.path) rememberClosed(doc.path)
}

async function watchFile(w: Win, doc: Doc): Promise<void> {
  doc.watcher?.close()
  doc.watcher = null
  const id = ++doc.watching
  const path = doc.path!
  let timer: NodeJS.Timeout | undefined
  const check = async (again: number | void) => {
    const mine = () => doc.path === path && !doc.writing && w.docs.get(doc.id) === doc && !w.win.isDestroyed()
    if (!mine()) return
    try {
      if ((await stat(path)).mtimeMs === doc.mtime) return
      const file = await readDoc(path, doc.encoding ?? undefined)
      if (!mine()) return
      doc.mtime = file.mtime
      tell(w, 'file-changed', doc.id, file)
    } catch (e) {
      const { code } = e as NodeJS.ErrnoException
      if (!mine()) return
      if (isMissing(e)) { if (doc.mtime) { doc.mtime = 0; tell(w, 'file-changed', doc.id, null) } }
      // Another program holds it while writing: that is neither gone nor known yet.
      else if (code) { clearTimeout(timer); timer = setTimeout(check, again ?? 250, Math.min(8000, 2 * (again ?? 250))) }
    }
  }
  // Watching begins with a call that holds up everything if there is no answer.
  if (!await lookFor(dirname(path)) || doc.watching !== id || w.docs.get(doc.id) !== doc) return
  try {
    // Watch the folder: editors that save by rename would detach a watch on the file itself.
    const watcher = doc.watcher = watch(dirname(path), (_e, name) => {
      if (name && name.toLowerCase() !== basename(path).toLowerCase()) return
      clearTimeout(timer)
      timer = setTimeout(check, 250)
    })
    // As when its folder is deleted. The next save makes a new one.
    watcher.on('error', () => { watcher.close(); if (doc.watcher === watcher) doc.watcher = null })
  } catch { /* network drives may not support watching */ }
}

const within = (path: string | null, root: string) => !!path && (samePath(path, root) || path.toLowerCase().startsWith(root.toLowerCase() + '\\'))
/** Lets go of a file or everything in a folder: Windows refuses to move or delete a folder that is being watched. */
export function release(path: string): { files: { w: Win; doc: Doc }[]; folders: Win[] } {
  const files = allDocs().filter(({ doc }) => within(doc.path, path))
  const folders = allWins().filter((w) => within(w.folder, path))
  for (const { doc } of files) { doc.watcher?.close(); doc.watcher = null; doc.watching++ }
  for (const w of folders) { w.folderWatcher?.close(); w.folderWatcher = null; w.watching++ }
  return { files, folders }
}

export async function watchFolder(w: Win, path: string | null, again = false): Promise<void> {
  w.folderWatcher?.close()
  w.folderWatcher = null
  const id = ++w.watching
  w.folder = path
  if (!path) return
  if (!again) rememberFolder(path)
  let timer: NodeJS.Timeout | undefined
  /** Whether something came or went, as opposed to a file that was merely written. */
  let moved = false
  if (!await lookFor(path) || w.watching !== id || w.win.isDestroyed()) return
  try {
    w.folderWatcher = watch(path, { recursive: true }, (type, name) => {
      const renamed = name === null || type === 'rename'
      if (timer && (moved || !renamed)) return
      void (name === null ? Promise.resolve(true) : showsInSidebar(path, name, renamed)).then((yes) => {
        if (!yes) return
        moved ||= renamed
        timer ??= setTimeout(() => { timer = undefined; const all = moved; moved = false; if (w.folder === path) tell(w, 'folder-changed', all) }, 400)
      })
    })
    w.folderWatcher.on('error', () => w.folderWatcher?.close())
  } catch { /* see watchFile */ }
}

/**
 * Runs `work`, which brings many files to other places, while no side bar watches the folders they are in. For every file
 * that comes into a folder the watcher asks Windows for its name in full, on the thread that everything else waits for:
 * a millisecond or two each, more than the move itself. The side bars read their folders again at the end.
 */
export async function unwatched<T>(paths: string[], work: () => Promise<T>): Promise<T> {
  const held = allWins().filter((w) => w.folderWatcher && paths.some((p) => within(p, w.folder!)))
  for (const w of held) { w.folderWatcher?.close(); w.folderWatcher = null; w.watching++ }
  try { return await work() } finally {
    // Unless another folder is shown by now, which is watched already.
    for (const w of held) if (!w.win.isDestroyed() && !w.folderWatcher) { void watchFolder(w, w.folder, true); tell(w, 'folder-changed', true) }
  }
}

interface Opening { from?: Win; newWindow?: boolean; heading?: string }
let opening: Promise<void> = Promise.resolve()
/** Opens a file or folder: brings it to the front if it is open, else puts a file into a tab of `from` or the window used last. One at a time, or a file named twice would be opened twice. */
export const openPath = (path: string, opts: Opening = {}): Promise<void> => (opening = opening.then(() => openNow(path, opts)))

async function openNow(path: string, opts: Opening): Promise<void> {
  try {
    const there = await lookFor(path)
    if (there === undefined) throw new Error(noAnswer())
    if (there?.isDirectory()) {
      const { from } = opts
      saveState({ openedFolder: path })
      if (from && !opts.newWindow) tell(from, 'cmd', 'setFolder', path)
      else createWindow({ folder: path, asked: true })
      return
    }
    const open = whereOpen(path)
    if (open) { revealDoc(open, opts.heading); return }
    const doc: OpenDoc = { id: randomUUID(), file: await readDoc(path), heading: opts.heading }
    const into = opts.newWindow ? undefined : opts.from ?? focused()
    // The window may have closed while the file was read, and the page may have opened it itself.
    const meanwhile = whereOpen(path)
    if (meanwhile) { revealDoc(meanwhile, opts.heading); return }
    if (into && !into.win.isDestroyed()) {
      attach(into, docOf(into, doc.id), doc.file!)
      tell(into, 'load-file', doc)
      reveal(into)
    } else {
      rememberFile(path)
      createWindow({ docs: [doc] })
    }
  } catch (e) {
    dialog.showErrorBox(tr('无法打开文件', 'Cannot open file'), `${path}\n\n${reason(e)}`)
  }
}

/** Takes a document out of a window into one of its own. Unsaved text goes the way it also takes after a crash. */
export async function moveDoc(w: Win, id: string, { content, of, unsaved }: { content: string; of?: Draft['of']; unsaved: boolean }): Promise<void> {
  const { path = null, encoding = null } = w.docs.get(id) ?? {}
  closeDoc(w, id, false)
  const doc: OpenDoc = { id: randomUUID(), file: path ? await readDoc(path, encoding ?? undefined).catch(() => null) : null, moved: true }
  // A file that cannot be read just now must not leave the new window empty.
  if (unsaved || !doc.file) doc.draft = { id: doc.id, path, content, time: Date.now(), of }
  if (unsaved || path && !doc.file) await saveDraft(doc.draft!)
  else if (!doc.file) doc.clean = true
  docOf(createWindow({ docs: [doc] }), doc.id).encoding = encoding
}

export async function openDialog(from?: Win): Promise<void> {
  const path = shownDoc(from)?.path
  const r = await dialog.showOpenDialog({
    defaultPath: path ? dirname(path) : undefined,
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd', 'mdx', 'rmd', 'qmd', 'txt'] },
      { name: tr('所有文件', 'All files'), extensions: ['*'] }
    ]
  })
  for (const p of r.filePaths) await openPath(p, { from })
}

// Drafts: unsaved text is mirrored here so a crash or power loss does not lose it.
const draftPath = (id: string) => userDir('drafts', id.replace(/[^\w-]/g, '') + '.json')
let drafts: Promise<void> = Promise.resolve()
/** One after the other, or a draft that is still being written would come back after it was removed. */
const inTurn = (work: () => Promise<unknown>): Promise<void> => (drafts = drafts.then(work).then(() => {}, () => { /* the text is still in its window */ }))
export const draftsDone = (): Promise<void> => drafts
export const saveDraft = (d: Draft): Promise<void> => inTurn(() => writeDraft(d))
async function writeDraft(d: Draft): Promise<void> {
  const path = draftPath(d.id)
  await mkdir(userDir('drafts'), { recursive: true })
  // In one step: a draft can be all there is of a text, and must not be lost while it is brought up to date.
  await writeFile(path + '.new', JSON.stringify(d), { flush: true })
  await rename(path + '.new', path)
}
/** After a file or folder was renamed: its unsaved text must not be recovered under the old name. */
export const moveDrafts = (from: string, to: string): Promise<void> => inTurn(async () => {
  for (const d of await pendingDrafts()) if (within(d.path, from)) await writeDraft({ ...d, path: to + d.path!.slice(from.length) })
})
/** Something the document leads to is elsewhere now. What the page of a tab out of view has sent does not hear of it otherwise. */
export const changeDrafts = (path: string, change: (text: string) => string, was: number, now: number): Promise<void> => inTurn(async () => {
  for (const d of await pendingDrafts()) {
    if (!samePath(d.path, path)) continue
    await writeDraft({ ...d, content: change(d.content), ...(d.of?.mtime === was ? { of: { ...d.of, mtime: now } } : {}) })
  }
})
export const removeDraft = (id: string): Promise<void> => inTurn(() => rm(draftPath(id), { force: true }))

export async function pendingDrafts(): Promise<Draft[]> {
  const files = (await readdir(userDir('drafts')).catch(() => [] as string[])).filter((f) => f.endsWith('.json'))
  const out: Draft[] = []
  for (const f of files) {
    try {
      const d = JSON.parse(await readFile(userDir('drafts', f), 'utf8')) as Draft
      // Up to 0.8.0 a file named on the command line could be known by part of its path, which leads elsewhere by now.
      const path = typeof d.path === 'string' && isAbsolute(d.path) ? d.path : null
      if (typeof d.content === 'string' && d.content.trim()) out.push({ ...d, path, id: typeof d.id === 'string' && d.id ? d.id : randomUUID() })
    } catch { /* half-written draft */ }
  }
  return out
}

/** Files and folders named on a command line; "Open with" may name any kind of file. In development Electron's own app path is among the arguments. */
export async function pathArgs(argv: string[], cwd = process.cwd()): Promise<string[]> {
  // In full, and with backslashes: pictures are looked for beside it, and it may be open under that name.
  const all = argv.slice(1).map(cleanArg).filter((a) => a && !a.startsWith('-')).map((a) => resolve(cwd, a)).filter((a) => app.isPackaged || a !== resolve(app.getAppPath()))
  const there = await Promise.all(all.map((a) => look(a)))
  // Of a document that is not there, opening it will say so. Anything else may never have been meant as a file.
  return all.filter((a, i) => there[i] !== null || isMarkdown(a))
}
