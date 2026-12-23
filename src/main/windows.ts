import { app, BrowserWindow, dialog, screen, shell, type ContextMenuParams, type Menu } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, statSync, watch, type FSWatcher } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import type { DocFile, Draft, InitialState, MenuState } from '../shared/types'
import { cleanArg } from '../shared/args'
import { tr } from '../shared/i18n'
import { readDoc, reason, showsInSidebar } from './files'
import { SCHEME, serverOf, themeColors } from './protocol'
import { activeTheme, locale, rememberClosed, rememberFile, rememberFolder, saveState, settings, shortcuts, state, userDir } from './store'

export interface Win {
  win: BrowserWindow
  path: string | null
  mtime: number
  dirty: boolean
  forceClose: boolean
  ready: boolean
  /** What came for its page before that was listening. */
  waiting: [channel: string, ...args: unknown[]][]
  hung: boolean
  /** Its document is being saved: what the file looks like meanwhile is nobody else's doing. */
  writing: boolean
  menu: MenuState | null
  ownTitleBar: boolean
  /** The menu its page is showing; clicks refer to this one even if it has been rebuilt since. */
  shownMenu: Menu | null
  init: { file: DocFile | null; folder: string | null; draft: Draft | null; asked: boolean }
  fileWatcher: FSWatcher | null
  folderWatcher: FSWatcher | null
  /** Folder its side bar shows. */
  folder: string | null
  /** The search in it that is going on. */
  search: AbortController | null
  context: ContextMenuParams | null
}

const wins = new Map<number, Win>()
export const allWins = () => [...wins.values()]
export const winOf = (contentsId: number) => wins.get(contentsId)
export const focused = () => allWins().find((w) => w.win.isFocused()) ?? allWins().at(-1)
/** Sends to the page of a window. While that is still loading it does not listen, so it gets it afterwards. */
export function tell(w: Win | undefined, channel: string, ...args: unknown[]): void {
  if (!w || w.win.isDestroyed()) return
  if (w.ready) w.win.webContents.send(channel, ...args)
  else w.waiting.push([channel, ...args])
}
let onFocusChange: () => void = () => {}
export const setFocusHook = (fn: () => void) => { onFocusChange = fn }

const samePath = (a: string | null, b: string) => a?.toLowerCase() === b.toLowerCase()
export const windowFor = (path: string) => allWins().find((w) => samePath(w.path, path))

/** False for paths on another computer that neither an open document nor the user has led to. Merely looking there sends it the user's Windows credentials. */
export function reachable(path: string): boolean {
  const server = serverOf(path)
  return !server || state.trustedServers.includes(server) || allWins().some((w) => serverOf(w.path) === server)
}

export function reveal(w: Win): void {
  if (w.win.isMinimized()) w.win.restore()
  w.win.focus()
}

export const preloadPath = () => join(import.meta.dirname, '../preload/index.cjs')
/** The page is told its theme in the address, so that it can load it before anything else. */
export function loadPage(win: BrowserWindow, page: string): void {
  const dev = process.env.ELECTRON_RENDERER_URL
  void win.loadURL(`${dev && !app.isPackaged ? dev : `${SCHEME}://app`}/${page}?theme=${encodeURIComponent(activeTheme())}`)
}

/** Blocks navigation away from the app and routes new windows to the default browser. */
export function lockDown(win: BrowserWindow): void {
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
}

function nextBounds() {
  const { width, height, x, y } = state.bounds
  const last = allWins().at(-1)
  if (last) {
    const b = last.win.getNormalBounds()
    return { width: b.width, height: b.height, x: b.x + 28, y: b.y + 28 }
  }
  if (x === undefined || y === undefined) return { width, height }
  const on = screen.getAllDisplays().some(({ workArea: a }) => x < a.x + a.width - 60 && x + width > a.x + 60 && y >= a.y - 10 && y < a.y + a.height - 60)
  return on ? { width, height, x, y } : { width, height }
}

export const TITLE_BAR_HEIGHT = 36
/** Options for a window whose page draws the title bar; Windows still draws the buttons in its corner. */
export function unifiedFrame() {
  const { color, symbolColor } = themeColors(activeTheme())
  return { backgroundColor: color, titleBarStyle: 'hidden' as const, titleBarOverlay: { color, symbolColor, height: TITLE_BAR_HEIGHT } }
}

export function createWindow(init: Partial<Win['init']> = {}): Win {
  const ownTitleBar = settings.windowStyle !== 'classic'
  const win = new BrowserWindow({
    ...nextBounds(), minWidth: 480, minHeight: 300, show: false, title: 'Cinnabar',
    ...(ownTitleBar ? unifiedFrame() : { backgroundColor: themeColors(activeTheme()).color }),
    webPreferences: { preload: preloadPath(), sandbox: true, contextIsolation: true, spellcheck: true }
  })
  const file = init.file ?? null
  const w: Win = {
    win, path: file?.path ?? init.draft?.path ?? null, mtime: file?.mtime ?? 0, dirty: false, forceClose: false, ready: false, waiting: [], hung: false, writing: false, menu: null, ownTitleBar, shownMenu: null,
    init: { file, folder: init.folder ?? null, draft: init.draft ?? null, asked: init.asked ?? false }, fileWatcher: null, folderWatcher: null, folder: null, search: null, context: null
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
  win.on('focus', () => onFocusChange())
  win.on('enter-full-screen', () => win.webContents.send('fullscreen', true))
  win.on('leave-full-screen', () => win.webContents.send('fullscreen', false))
  win.on('close', (e) => {
    // Only the editor knows for certain whether text is unsaved, so ask it unless it cannot answer (a draft is kept then).
    if (w.ready && !w.hung && !w.forceClose) {
      e.preventDefault()
      win.webContents.send('cmd', 'requestClose')
      return
    }
    saveState({ bounds: { ...win.getNormalBounds(), maximized: win.isMaximized() } })
    if (w.path) rememberClosed(w.path)
    // Reading places: the browser writes them out only now and then.
    win.webContents.session.flushStorageData()
  })
  win.on('closed', () => {
    w.fileWatcher?.close()
    w.folderWatcher?.close()
    w.search?.abort()
    wins.delete(id)
    onFocusChange()
  })
  win.webContents.on('render-process-gone', () => { w.forceClose = true })
  win.on('unresponsive', () => { w.hung = true })
  win.on('responsive', () => { w.hung = false })
  if (w.path) watchFile(w)
  loadPage(win, 'index.html')
  return w
}

export function initialState(w: Win): Omit<InitialState, 'update'> {
  const { file, folder, draft, asked } = w.init
  w.ready = true
  // After the answer this is part of, with which the page begins to listen.
  setImmediate(() => { for (const m of w.waiting.splice(0)) tell(w, ...m) })
  return {
    settings, locale: locale(), theme: activeTheme(), ownTitleBar: w.ownTitleBar, keys: shortcuts(),
    file, draft, folder: folder ?? (w.path ? dirname(w.path) : null),
    // Who keeps the side bar closed gets to see it only for a folder they have just asked for.
    showFolder: !!folder && !file && !draft && (asked || settings.sidebarVisible)
  }
}

/** Records which file a window shows and starts watching it. */
export function attach(w: Win, file: DocFile): void {
  const changed = !samePath(w.path, file.path)
  w.path = file.path
  w.mtime = file.mtime
  if (changed || !w.fileWatcher) watchFile(w)
  rememberFile(file.path)
}

/** The window goes on with a new, unnamed document. */
export function detach(w: Win): void {
  w.path = null
  w.mtime = 0
  w.fileWatcher?.close()
  w.fileWatcher = null
}

function watchFile(w: Win): void {
  w.fileWatcher?.close()
  w.fileWatcher = null
  const path = w.path!
  let timer: NodeJS.Timeout | undefined
  try {
    // Watch the folder: editors that save by rename would detach a watch on the file itself.
    w.fileWatcher = watch(dirname(path), (_e, name) => {
      if (name && name.toLowerCase() !== basename(path).toLowerCase()) return
      clearTimeout(timer)
      timer = setTimeout(async () => {
        if (w.path !== path || w.writing || w.win.isDestroyed()) return
        const mtime = existsSync(path) ? statSync(path).mtimeMs : 0
        if (mtime === w.mtime) return
        w.mtime = mtime
        const file = mtime ? await readDoc(path).catch(() => null) : null
        tell(w, 'file-changed', file)
      }, 250)
    })
    w.fileWatcher.on('error', () => w.fileWatcher?.close())
  } catch { /* network drives may not support watching */ }
}

const within = (path: string | null, root: string) => !!path && (samePath(path, root) || path.toLowerCase().startsWith(root.toLowerCase() + '\\'))
/** Lets go of a file or everything in a folder: Windows refuses to move or delete a folder that is being watched. */
export function release(path: string): { files: Win[]; folders: Win[] } {
  const files = allWins().filter((w) => within(w.path, path))
  const folders = allWins().filter((w) => within(w.folder, path))
  for (const w of files) { w.fileWatcher?.close(); w.fileWatcher = null }
  for (const w of folders) { w.folderWatcher?.close(); w.folderWatcher = null }
  return { files, folders }
}

export function watchFolder(w: Win, path: string | null): void {
  w.folderWatcher?.close()
  w.folderWatcher = null
  w.folder = path
  if (!path) return
  rememberFolder(path)
  let timer: NodeJS.Timeout | undefined
  /** Whether something came or went, as opposed to a file that was merely written. */
  let moved = false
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

let opening: Promise<void> = Promise.resolve()
/** Opens a file or folder: focuses it if already open, reuses an untouched window, else makes a new one. One at a time, or a file named twice would get two windows. */
export const openPath = (path: string, opts: { from?: Win; newWindow?: boolean } = {}): Promise<void> => (opening = opening.then(() => openNow(path, opts)))

async function openNow(path: string, opts: { from?: Win; newWindow?: boolean }): Promise<void> {
  try {
    if (statSync(path).isDirectory()) {
      const { from } = opts
      saveState({ openedFolder: path })
      if (from && !opts.newWindow) tell(from, 'cmd', 'setFolder', path)
      else createWindow({ folder: path, asked: true })
      return
    }
    const open = windowFor(path)
    if (open) { reveal(open); return }
    const file = await readDoc(path)
    const { from } = opts
    if (from && !opts.newWindow && !from.path && !from.dirty) {
      attach(from, file)
      tell(from, 'load-file', file)
      reveal(from)
    } else {
      rememberFile(path)
      createWindow({ file })
    }
  } catch (e) {
    dialog.showErrorBox(tr('无法打开文件', 'Cannot open file'), `${path}\n\n${reason(e)}`)
  }
}

export async function openDialog(from?: Win): Promise<void> {
  const r = await dialog.showOpenDialog({
    defaultPath: from?.path ? dirname(from.path) : undefined,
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
export const saveDraft = (d: Draft): Promise<void> => inTurn(async () => {
  const path = draftPath(d.id)
  await mkdir(userDir('drafts'), { recursive: true })
  // In one step: a draft can be all there is of a text, and must not be lost while it is brought up to date.
  await writeFile(path + '.new', JSON.stringify(d), { flush: true })
  await rename(path + '.new', path)
})
export const removeDraft = (id: string): Promise<void> => inTurn(() => rm(draftPath(id), { force: true }))

export async function pendingDrafts(): Promise<Draft[]> {
  const files = (await readdir(userDir('drafts')).catch(() => [] as string[])).filter((f) => f.endsWith('.json'))
  const out: Draft[] = []
  for (const f of files) {
    try {
      const d = JSON.parse(await readFile(userDir('drafts', f), 'utf8')) as Draft
      if (typeof d.content === 'string' && d.content.trim()) out.push({ ...d, id: d.id || randomUUID() })
    } catch { /* half-written draft */ }
  }
  return out
}

/** Files and folders named on a command line; "Open with" may name any kind of file. In development Electron's own app path is among the arguments. */
export const pathArgs = (argv: string[]) => argv.slice(1).map(cleanArg).filter((a) => !a.startsWith('-') && existsSync(a) &&
  (app.isPackaged || resolve(a) !== resolve(app.getAppPath())))
