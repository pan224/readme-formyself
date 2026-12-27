import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeTheme, session, shell, type IpcMainEvent, type IpcMainInvokeEvent, type MenuItem, type MenuItemConstructorOptions } from 'electron'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { inflateRaw } from 'node:zlib'
import { readZip } from './docx'
import { OF_ILA, VcdFile } from './vcd'
import type { Bridge, Draft, DocFile, ExportRequest, FigureRequest, ImageMove, MenuState, MovedLinks, OpenDoc, PopupItem, SaveResult, SearchOptions, Settings, VcdInfo } from '../shared/types'
import { addressKey, mapAddresses } from '../shared/addresses'
import { tr } from '../shared/i18n'
import { shownVersion } from '../shared/release'
import { exportDoc, importDoc } from './exporter'
import { takeFigure } from './figure'
import { printDoc } from './print'
import { badName, docFrom, fileNames, fileOp, isMarkdown, isWaiting, listFiles, look, lookFor, readDoc, readFolder, readsBack, reason, searchFolder, writeDoc, writeText } from './files'
import { countChars } from '../shared/count'
import { History, plain } from './history'
import { addressesIn, linksTo, outlines, previewOf, targetsOf } from './links'
import { addressesAfter, leadingTo, movedLinks, newAddresses, withFiles } from './moved'
import { arrangeImages, carryImages, dropNew, dropOld, gatherImages, imageFileOp, imagesOf, importImage, IMAGE_EXT, keepBeside, moveAlong, namedFolderOf, renameBack, renameFolder, settleGathered, toSrc, unarrangeImages, ungatherImages, unusedImages } from './images'
import { buildMenu, menuNodes } from './menu'
import { handleScheme, listThemes, registerScheme, serverOf, themeCss } from './protocol'
import { Skills } from './skill'
import { changeUpdateSource, checkForUpdate, closeCancelled, downloadUpdate, installUpdate, pauseUpdate, updatePage, updateState, watchForUpdates } from './update'
import { activeTheme, ensureConfFile, flushState, loadStore, locale, patchSettings, rememberClosed, saveState, settings, state, userDir } from './store'
import {
  allWins, answerClose, attach, closeDoc, createWindow, docOf, draftsDone, focused, initialState, isMissing, loadPage, lockDown, moveDoc, moveDrafts, pathArgs, openDialog, openPath, pendingDrafts, changeDrafts, preloadPath,
  reachable, release, removeDraft, reveal, revealDoc, samePath, saveDraft, setFocusHook, shownDoc, tell, unifiedFrame, watchFolder, whereOpen, winOf, type Win
} from './windows'

// Tests run against a throwaway profile.
if (process.env.CINNABAR_USER_DATA) app.setPath('userData', process.env.CINNABAR_USER_DATA)

registerScheme()
// Or Electron makes one of its own, whose shortcuts would count until ours is there.
Menu.setApplicationMenu(null)
let prefs: BrowserWindow | null = null
const history = new History(userDir('history'), withFiles)
/** Tests have a home of their own, or none: the real one holds what the user's programs work with. */
const home = process.env.CINNABAR_HOME ?? (process.env.CINNABAR_E2E ? null : homedir())
const skills = new Skills(home ?? join(app.getPath('userData'), 'home'), app.getVersion(), (path) => shell.trashItem(path), process.env.CINNABAR_HOME ? {} : process.env)
let menuTimer: NodeJS.Timeout | undefined
/** The file of a simulator that a window is just taking signals from. */
const simulations = new WeakMap<Win, VcdFile>()
const dropSimulation = (w: Win) => {
  const file = simulations.get(w)
  simulations.delete(w)
  // Unpacked for as long as it is needed.
  if (file && file.path !== file.original) void unlink(file.path).catch(() => {})
}
const refreshMenu = () => {
  clearTimeout(menuTimer)
  menuTimer = setTimeout(() => void buildMenu(dispatch), 30)
}

function broadcastSettings(): void {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('settings', settings, activeTheme())
}

function applySettings(patch: Partial<Settings>): Settings {
  patchSettings(patch)
  if ('zoom' in patch) for (const w of allWins()) w.win.webContents.setZoomFactor(settings.zoom)
  if ('colorMode' in patch) nativeTheme.themeSource = settings.colorMode
  if ('spellLanguage' in patch || 'spellcheck' in patch) applySpellcheck()
  broadcastSettings()
  refreshMenu()
  return settings
}

function applySpellcheck(): void {
  try {
    session.defaultSession.setSpellCheckerEnabled(settings.spellcheck)
    if (settings.spellcheck) session.defaultSession.setSpellCheckerLanguages([settings.spellLanguage])
  } catch { /* unsupported dictionary: leave the previous one */ }
}

function openPreferences(): void {
  if (prefs) { prefs.focus(); return }
  prefs = new BrowserWindow({
    width: 860, height: 660, minWidth: 680, minHeight: 420, show: false, title: tr('偏好设置', 'Preferences'), minimizable: false, ...unifiedFrame(),
    webPreferences: { preload: preloadPath(), sandbox: true, contextIsolation: true }
  })
  prefs.setMenu(null)
  lockDown(prefs)
  prefs.once('ready-to-show', () => prefs?.show())
  prefs.on('closed', () => { prefs = null })
  loadPage(prefs, 'prefs.html')
}

/** Commands implemented here; anything else goes to the focused window's renderer. */
const mainCommands: Record<string, (w: Win | undefined, arg: unknown) => unknown> = {
  newWindow: () => createWindow(),
  open: (w) => openDialog(w),
  openFolder: async (w) => {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory'] })
    if (r.filePaths[0]) await openPath(r.filePaths[0], { from: w })
  },
  openRecent: (w, path) => openPath(String(path), { from: w }),
  clearRecent: () => {
    saveState({ recentFiles: [], recentFolders: [] })
    // The list at the taskbar belongs to every copy of the app, also to the one that is installed.
    if (!process.env.CINNABAR_E2E) app.clearRecentDocuments()
    // The places in documents are kept by the pages, which share them.
    tell(allWins()[0], 'cmd', 'forgetPlaces')
    refreshMenu()
  },
  reopenClosed: async (w) => {
    for (const path of [...state.closedFiles]) {
      const there = whereOpen(path) ? null : await lookFor(path)
      // It may be there again another time.
      if (there === undefined) continue
      saveState({ closedFiles: state.closedFiles.filter((p) => p !== path) })
      if (there) return openPath(path, { from: w })
    }
  },
  saveAll: () => { for (const w of allWins()) tell(w, 'cmd', 'saveTabs') },
  preferences: () => openPreferences(),
  close: (w) => (prefs?.isFocused() ? prefs.close() : tell(w, 'cmd', 'close')),
  closeWindow: (w) => (prefs?.isFocused() ? prefs.close() : w?.win.close()),
  fullscreen: (w) => w?.win.setFullScreen(!w.win.isFullScreen()),
  alwaysOnTop: (w) => { w?.win.setAlwaysOnTop(!w.win.isAlwaysOnTop()); refreshMenu() },
  zoomIn: () => applySettings({ zoom: Math.min(3, Math.round((settings.zoom + 0.1) * 10) / 10) }),
  zoomOut: () => applySettings({ zoom: Math.max(0.5, Math.round((settings.zoom - 0.1) * 10) / 10) }),
  zoomReset: () => applySettings({ zoom: 1 }),
  nextWindow: (w) => {
    const list = allWins()
    if (w && list.length > 1) reveal(list[(list.indexOf(w) + 1) % list.length])
  },
  devTools: (w) => w?.win.webContents.toggleDevTools(),
  // A theme belongs to day or night by its own colours. Unless the system decides, choosing one also shows it.
  theme: async (_w, id) => {
    const dark = !!(await listThemes()).find((t) => t.id === id)?.dark
    applySettings({ [dark ? 'darkTheme' : 'theme']: String(id), ...(settings.colorMode === 'system' ? {} : { colorMode: dark ? 'dark' : 'light' }) })
  },
  colorMode: (_w, v) => applySettings({ colorMode: v as Settings['colorMode'] }),
  imageInsertAction: (_w, v) => applySettings({ imageInsertAction: v as Settings['imageInsertAction'] }),
  wordTemplate: async (w, path) => {
    if (typeof path === 'string') { applySettings({ wordTemplate: path }); refreshMenu(); return }
    const owner = prefs?.isFocused() ? prefs : w?.win
    const options: Electron.OpenDialogOptions = {
      title: tr('选择 Word 模板', 'Choose a Word Template'), properties: ['openFile'], ...(settings.wordTemplate ? { defaultPath: settings.wordTemplate } : {}), filters: [{ name: tr('Word 文档', 'Word documents'), extensions: ['docx', 'dotx'] }]
    }
    const [chosen] = (await (owner ? dialog.showOpenDialog(owner, options) : dialog.showOpenDialog(options))).filePaths
    if (chosen) { applySettings({ wordTemplate: chosen }); refreshMenu() }
  },
  toggleSpellcheck: () => applySettings({ spellcheck: !settings.spellcheck }),
  toggleMarginNotes: () => applySettings({ marginNotes: !settings.marginNotes }),
  openThemeFolder: () => shell.openPath(userDir('themes')),
  openConfig: () => shell.openPath(ensureConfFile()),
  emojiPanel: () => app.showEmojiPanel(),
  checkUpdate: () => checkForUpdate(),
  updateDownload: () => downloadUpdate(),
  updatePause: () => pauseUpdate(),
  updateInstall: () => installUpdate(),
  closeCancelled: () => { answerClose(false); closeCancelled() },
  mayClose: () => answerClose(true),
  updatePage: () => updatePage(),
  about: (w) => dialog.showMessageBox(w!.win, {
    title: 'Cinnabar', message: `Cinnabar ${shownVersion(app.getVersion())}`,
    detail: tr('所见即所得的 Markdown 编辑器。\n独立实现，与 Typora 及其开发者无关。', 'A seamless live-preview Markdown editor.\nAn independent project, not affiliated with Typora.')
      + `\n\nElectron ${process.versions.electron} · Chromium ${process.versions.chrome}`
  })
}

function dispatch(id: string, arg?: unknown, from?: Win): void {
  const w = from ?? focused()
  const run = Object.hasOwn(mainCommands, id) ? mainCommands[id] : null
  if (run) void run(w, arg)
  else tell(w, 'cmd', id, arg)
}

/** Files a link may open directly. Anything else could run code, so it is only shown in its folder. */
const SAFE_TO_OPEN = new Set([...IMAGE_EXT, 'pdf', 'epub', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'csv', 'tsv', 'txt', 'log', 'json', 'xml', 'yml', 'yaml', 'toml', 'tex', 'bib', 'srt', 'html', 'htm',
  'mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi', 'mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'zip', '7z', 'rar', 'gz', 'tar', 'xz'])

/** Follows a link from a document: web URLs in the browser, Markdown here, other files with their app. */
async function openExternal(w: Win | undefined, url: string, base: string | null): Promise<void> {
  if (/^(https?|mailto|tel):/i.test(url)) return shell.openExternal(url)
  if (/^[a-z][a-z0-9+.-]+:/i.test(url) && !/^file:/i.test(url)) return
  const heading = /#(.+)$/.exec(url)?.[1]
  let path: string
  try {
    path = /^file:/i.test(url) ? fileURLToPath(url) : decodeURIComponent(url.replace(/[#?].*$/, ''))
  } catch {
    // `100%.md`: a percent sign that stands for itself.
    if (/^file:/i.test(url)) return
    path = url.replace(/[#?].*$/, '')
  }
  if (!isAbsolute(path) && !base) return
  path = resolve(dirname(base ?? ''), path)
  const server = serverOf(path)
  if (!reachable(path)) {
    const { response } = await dialog.showMessageBox(w!.win, {
      type: 'warning', message: tr(`此链接指向网络上的另一台电脑“${server}”，是否打开？`, `This link leads to another computer on the network, "${server}". Open it?`), detail: path,
      buttons: [tr('打开', 'Open'), tr('取消', 'Cancel')], defaultId: 1, cancelId: 1, noLink: true
    })
    if (response !== 0) return
  }
  const info = await stat(path).catch(() => null) ?? (extname(path) ? null : await stat(path + '.md').then((s) => { path += '.md'; return s }, () => null))
  if (!info) {
    if (extname(path) && !isMarkdown(path) || path.slice(parse(path).root.length).split(sep).some(badName)) {
      await dialog.showMessageBox(w!.win, { type: 'info', message: tr('找不到链接的文件', 'The linked file does not exist'), detail: path, noLink: true })
      return
    }
    const { response } = await dialog.showMessageBox(w!.win, {
      type: 'question', message: tr('文件不存在，是否创建？', 'The file does not exist. Create it?'), detail: path,
      buttons: [tr('创建', 'Create'), tr('取消', 'Cancel')], cancelId: 1
    })
    if (response !== 0) return
    if (!extname(path)) path += '.md'
    await writeDoc(path, { content: '', encoding: 'utf-8', bom: false, lineEnding: settings.defaultLineEnding })
    return openPath(path, { from: w })
  }
  if (info.isDirectory()) await shell.openPath(path)
  else if (isMarkdown(path)) await openPath(path, { from: w, heading })
  else if (SAFE_TO_OPEN.has(extname(path).slice(1).toLowerCase())) await shell.openPath(path)
  else shell.showItemInFolder(path)
}

async function save(w: Win, req: Parameters<Bridge['save']>[0]): Promise<SaveResult> {
  let { path } = req
  let cut: number | undefined
  /** Whether the user is asked for a file. */
  const chosen = !path || req.saveAs
  const doc = docOf(w, req.id)
  const draft = (): Draft => ({ id: req.id, path, content: req.content, time: Date.now(), of: { encoding: req.encoding, bom: req.bom, lineEnding: req.lineEnding, mtime: req.mtime } })
  try {
    if (!path || chosen) {
      const r = await dialog.showSaveDialog(w.win, {
        defaultPath: path ?? (w.folder ? join(w.folder, `${req.suggestedName}.md`) : `${req.suggestedName}.md`),
        filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }, { name: tr('纯文本', 'Plain text'), extensions: ['txt'] }, { name: tr('所有文件', 'All files'), extensions: ['*'] }]
      })
      if (r.canceled || !r.filePath) return { ok: false, reason: 'cancelled' }
      path = r.filePath
      const open = whereOpen(path)
      if (open && open.doc !== doc && (open.w !== w || open.doc.dirty)) return { ok: false, reason: 'error', message: tr('这个文件正在另一个标签页或窗口中打开。', 'This file is open in another tab or window.') }
    }
    doc.writing = true
    // The old text goes as soon as writing begins. Should the power fail before the end, the new one is in the profile.
    if (await look(path) !== null) await saveDraft(draft())
    if (!chosen && !req.force) {
      const onDisk = await stat(path).then((s) => s.mtimeMs, (e) => (isMissing(e) ? 0 : null))
      if (onDisk && onDisk !== req.mtime) return { ok: false, reason: 'conflict' }
      // Nobody is told when a folder above it gets another name. Writing now would make the old folder again, with one file in it.
      if (onDisk === 0 && req.mtime && !req.back) return { ok: false, reason: 'gone' }
    }
    // In a file that is saved over, or was changed by somebody else, is what this window has never shown.
    const strange = chosen || !!req.force
    const mtime = await stat(path).then((s) => s.mtimeMs, () => 0)
    const before = mtime ? await readFile(path).catch(() => null) : null
    let old: DocFile | null = null
    try { if (settings.keepHistory && before) old = docFrom(path, before, mtime, chosen ? undefined : req.encoding) } catch { /* no text */ }
    const file = await writeDoc(path, req).catch(async (e) => {
      const now = before && await readFile(path!).catch(() => null)
      if (!now || now.equals(before)) throw e
      // It broke off half-way. There was room for the old text before.
      await writeFile(path!, before, { flush: true }).catch(() => { if (old) void history.keep(path!, old.content, old.mtime).catch(console.error) })
      cut = await stat(path!).then((s) => s.mtimeMs, () => undefined)
      if (cut && doc.path === path) doc.mtime = cut
      throw e
    })
    if (old && !(req.amends && !strange) && plain(old.content) !== plain(req.content)) void history.keep(path, old.content, old.mtime, strange ? undefined : req.content).catch(console.error)
    if (doc.encoding !== file.encoding) doc.encoding = null
    attach(w, doc, file)
    refreshMenu()
    // Only now may pictures that came to the folder of the document leave where they were.
    await settleGathered(path).catch(console.error)
    return { ok: true, file }
  } catch (e) {
    // The text belongs to its own file as before.
    if (path !== doc.path) { path = doc.path; void saveDraft(draft()) }
    return { ok: false, reason: 'error', message: reason(e), mtime: cut }
  } finally { doc.writing = false }
}

/**
 * Something a document leads to was moved: changes the text in its file, and tells the page that shows it, which changes its own,
 * unsaved or not. Whoever throws unsaved text away then has a document that leads to where things are.
 */
/** Whether the file has been changed. If it cannot be written, an open document has the change and is not saved. */
async function follow(path: string, moved: { moves?: ImageMove[]; addresses?: Record<string, string> }, change: (text: string) => string, keep: boolean): Promise<boolean> {
  const open = whereOpen(path)
  let saved: DocFile | null = null
  if (open) open.doc.writing = true
  try {
    const file = await readDoc(path, open?.doc.encoding ?? undefined)
    const content = change(file.content)
    // Nobody has seen how it is read. What would not come out as the same bytes is better left alone.
    if (content !== file.content && !open && !await readsBack(path, file)) throw new Error(tr('它的编码不清楚。', 'Its encoding is not clear.'))
    if (content !== file.content && keep && settings.keepHistory) await history.keep(path, file.content, file.mtime)
    saved = content === file.content ? file : { ...file, content, ...await writeText(path, content, file.encoding, file.bom) }
    if (open) open.doc.mtime = saved.mtime
    await changeDrafts(path, change, file.mtime, saved.mtime)
  } catch (e) {
    // Files can be moved back. Links that lead nowhere are of no use to anybody, and the page can try to save them itself.
    if (!open || moved.moves) throw e
  } finally { if (open) open.doc.writing = false }
  if (open) tell(open.w, 'cmd', 'filesMoved', { id: open.doc.id, ...moved, doc: path, saved })
  return !!saved
}
const mendLinks = ({ path, addresses }: MovedLinks): Promise<boolean> =>
  follow(path, { addresses }, (text) => mapAddresses(text, (address, around) => addresses[addressKey(address, around)]), true)
/** Files of a document are elsewhere now. */
const followFiles = (path: string, moves: ImageMove[]): Promise<boolean> => follow(path, { moves }, (text) => withFiles(text, path, moves), false)

function popup(w: Win, items: PopupItem[]): Promise<string | null> {
  return new Promise((done) => {
    const convert = (list: PopupItem[]): MenuItemConstructorOptions[] => list.map((i) => i.separator ? { type: 'separator' } : {
      label: i.label, enabled: i.enabled ?? true, accelerator: i.accelerator, registerAccelerator: false, role: i.role,
      type: i.checked === undefined ? undefined : 'checkbox', checked: i.checked,
      submenu: i.submenu && convert(i.submenu), click: i.id ? () => done(i.id!) : undefined
    })
    const spell: MenuItemConstructorOptions[] = []
    if (w.context?.misspelledWord) {
      const word = w.context.misspelledWord
      for (const s of w.context.dictionarySuggestions.slice(0, 5)) spell.push({ label: s, click: () => w.win.webContents.replaceMisspelling(s) })
      spell.push({ label: tr('添加到词典', 'Add to Dictionary'), click: () => session.defaultSession.addWordToSpellCheckerDictionary(word) }, { type: 'separator' })
    }
    w.context = null
    // The close callback can run before the click handler, so give the click a moment to win.
    Menu.buildFromTemplate([...spell, ...convert(items)]).popup({ window: w.win, callback: () => setTimeout(() => done(null), 150) })
  })
}

function registerIpc(): void {
  const on = (channel: string, fn: (w: Win, ...args: any[]) => unknown) =>
    ipcMain.on(channel, (e: IpcMainEvent, ...args) => { const w = winOf(e.sender.id); if (w) void fn(w, ...args) })
  const handle = (channel: string, fn: (w: Win, ...args: any[]) => unknown) =>
    ipcMain.handle(channel, (e: IpcMainInvokeEvent, ...args) => fn(winOf(e.sender.id) as Win, ...args))

  handle('init', (w) => (w ? { ...initialState(w), update: updateState() } : { settings, locale: locale(), theme: activeTheme(), ownTitleBar: true, keys: {}, docs: [], shown: 0, folder: null, update: updateState() }))
  handle('set-settings', (_w, patch: Partial<Settings>) => {
    const { updateSource } = settings
    const all = applySettings(patch)
    if (settings.updateSource !== updateSource) changeUpdateSource()
    return all
  })
  // Only commands known here: sending others back would bounce an unknown id between the processes for ever.
  ipcMain.on('main-command', (e, id: string, arg: unknown) => { if (Object.hasOwn(mainCommands, id)) dispatch(id, arg, winOf(e.sender.id)) })
  on('menu-state', (w, s: MenuState) => { w.menu = s; if (focused() === w) refreshMenu() })
  ipcMain.on('frame', (e, f: { dark: boolean; color: string; symbol: string }) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return
    if (settings.colorMode !== 'system') nativeTheme.themeSource = f.dark ? 'dark' : 'light'
    win.setBackgroundColor(f.color)
    if (win === prefs || winOf(e.sender.id)?.ownTitleBar) win.setTitleBarOverlay({ color: f.color, symbolColor: f.symbol })
  })
  handle('menu', async (w) => {
    await buildMenu(dispatch)
    w.shownMenu = Menu.getApplicationMenu()
    return w.shownMenu ? menuNodes(w.shownMenu) : []
  })
  on('menu-click', (w, path: number[]) => {
    const item = path.reduce<{ submenu?: Menu; enabled?: boolean; click?: MenuItem['click'] } | undefined>((at, i) => at?.submenu?.items[i], { submenu: w.shownMenu ?? undefined })
    if (item?.enabled && item.click) item.click(undefined as never, w.win, w.win.webContents)
  })
  on('doc-state', (w, s: { id: string; dirty: boolean; title: string }) => { w.shown = s.id; docOf(w, s.id).dirty = s.dirty; w.win.setTitle(s.title) })

  handle('open-file', async (w, id: string, path: string, encoding?: string): Promise<DocFile | null> => {
    const elsewhere = () => { const open = whereOpen(path); if (!open || open.doc.id === id) return false; revealDoc(open); return true }
    if (elsewhere()) return null
    try {
      const doc = docOf(w, id)
      // Read again, a file is still what the user has said it is.
      if (samePath(doc.path, path)) encoding ??= doc.encoding ?? undefined
      const file = await readDoc(path, encoding)
      if (elsewhere()) return null
      docOf(w, id).encoding = encoding ?? null
      attach(w, docOf(w, id), file)
      refreshMenu()
      return file
    } catch (e) {
      dialog.showErrorBox(tr('无法打开文件', 'Cannot open file'), `${path}\n\n${reason(e)}`)
      return null
    }
  })
  on('open-path', (w, path: string, newWindow: boolean) => openPath(path, { from: w, newWindow }))
  handle('save', save)
  handle('confirm-discard', async (w, name: string) => {
    const { response } = await dialog.showMessageBox(w.win, {
      type: 'warning', message: tr(`是否保存对“${name}”的更改？`, `Save changes to "${name}"?`), detail: tr('不保存的话，更改将会丢失。', 'Your changes will be lost if you don’t save them.'),
      buttons: [tr('保存', 'Save'), tr('不保存', 'Don’t Save'), tr('取消', 'Cancel')], defaultId: 0, cancelId: 2, noLink: true
    })
    return (['save', 'discard', 'cancel'] as const)[response]
  })
  handle('confirm', async (w, message: string, detail: string, buttons: string[], defaultId = 0, cancelId = buttons.length - 1) =>
    (await dialog.showMessageBox(w.win, { type: 'question', message, detail, buttons, defaultId, cancelId, noLink: true })).response)
  on('close-doc', (w, id: string, remember: boolean) => closeDoc(w, id, remember))
  on('move-doc', (w, ...args: Parameters<Bridge['moveDoc']>) => moveDoc(w, ...args))
  on('close-window', (w, force: boolean) => Promise.all([draftsDone(), history.done()]).then(() => { if (!w.win.isDestroyed()) { w.forceClose = force; w.win.close() } }))
  // A rename can be on its way to the page.
  on('save-draft', (w, d: Draft) => saveDraft({ ...d, path: w.docs.get(d.id)?.path ?? d.path }))
  on('remove-draft', (_w, id: string) => removeDraft(id))

  handle('read-folder', (_w, path: string) => readFolder(path).catch(() => []))
  handle('list-files', (_w, path: string) => listFiles(path))
  handle('file-names', (_w, path: string) => fileNames(path))
  handle('search-folder', (w, path: string, o: SearchOptions) => {
    w.search?.abort()
    w.search = new AbortController()
    return searchFolder(path, o, w.search.signal)
  })
  handle('links-to', (w, path: string, folder: string) => {
    w.links?.abort()
    w.links = new AbortController()
    return linksTo(path, folder, w.links.signal)
  })
  handle('link-targets', (_w, path: string, addresses: string[]) => targetsOf(path, addresses, reachable))
  handle('link-preview', (_w, path: string, address: string) => previewOf(path, address, reachable))
  handle('files-there', (_w, paths: string[]) => Promise.all(paths.map(async (path) => {
    if (!reachable(path)) return null
    // As a link is followed: one without an ending may mean a document.
    const info = await look(path) ?? (extname(path) ? null : await look(path + '.md'))
    return info === undefined ? null : info !== null
  })))
  handle('outlines', (w, folder: string | null, titles = false) => {
    w.outlines?.abort()
    w.outlines = new AbortController()
    return folder ? outlines(folder, w.outlines.signal, titles) : []
  })
  handle('choose-folder', async () => {
    const [path] = (await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })).filePaths
    const server = serverOf(path ?? null)
    if (server && !reachable(path)) saveState({ trustedServers: [...state.trustedServers, server] })
    return path ?? null
  })
  on('watch-folder', (w, path: string | null) => { watchFolder(w, path); refreshMenu() })
  handle('file-op', async (w, op: string, path: string, arg?: string) => {
    // A document moved to another folder takes the images of its image folder with it, so its text stays right.
    const images = op === 'move' && isMarkdown(path) ? await imagesOf(path, join(arg ?? '', basename(path)), w.folder) : null
    if (images?.taken) return { ok: false, message: tr(`目标的图片文件夹里已有同名图片：${images.taken}`, `The image folder there already has an image named ${images.taken}`) }
    // One that gets another name takes the folder that is called after it.
    const folder = op === 'rename' && arg && isMarkdown(path) ? await namedFolderOf(path, join(dirname(path), arg), w.folder).catch(() => null) : null
    const held = op === 'rename' || op === 'move' || op === 'trash' ? release(path) : { files: [], folders: [] }
    // They are there before it comes, and leave after it has gone: it leads to them even if the app ends in between.
    const along = images ? await moveAlong(images.moves, path, [], true) : []
    const r = await fileOp(op, path, arg)
    if (!r.ok) await dropNew(along, join(arg ?? '', basename(path)))
    if (r.ok && r.path && (op === 'rename' || op === 'move')) { void history.moved(path, r.path).catch(console.error); void moveDrafts(path, r.path) }
    // Keep every window pointing at its file and folder when they or a parent folder moved.
    for (const { w: x, doc } of held.files) {
      // The window that asked for it knows.
      if (r.ok && op === 'trash') { if (x !== w) tell(x, 'file-changed', doc.id, null); continue }
      if (r.ok && r.path) doc.path = r.path + doc.path!.slice(path.length)
      attach(x, doc, { path: doc.path!, mtime: doc.mtime })
      if (r.ok && x !== w) tell(x, 'cmd', 'pathChanged', { id: doc.id, path: doc.path })
    }
    for (const x of held.folders) {
      if (!r.ok) watchFolder(x, x.folder)
      else tell(x, 'cmd', 'folderChanged', r.path ? r.path + x.folder!.slice(path.length) : dirname(path))
    }
    const moves = r.ok && r.path && folder ? await renameFolder(folder, path) : []
    try {
      if (moves.length) {
        await followFiles(r.path!, moves)
        if (!folder!.whole) await dropOld(folder!.files, path)
      }
      // They are where they were, as seen from the document. That is of no help to addresses that begin with a drive.
      if (r.ok && along.length) {
        await followFiles(r.path!, along)
        await dropOld(along, path)
      }
    } catch (e) {
      console.error(e)
      if (moves.length) await renameBack(folder!, r.path!).catch(console.error)
      return { ...r, message: tr(`“${basename(r.path!)}”现在写不进去（${reason(e).replace(/。$/, '')}），${moves.length ? '它的图片文件夹保留原来的名字。' : '里面图片的完整路径没有跟着改。'}`, `"${basename(r.path!)}" cannot be written just now (${reason(e).replace(/\.$/, '')}). ${moves.length ? 'The folder of its images keeps the old name.' : 'Full paths of images in it stay as they were.'}`) }
    }
    // Versions from before that time lead to where the files were.
    if (moves.length) void history.relocated(r.path!, moves).catch(console.error)
    return r
  })
  handle('moved-links', async (w, from: string, to: string, folder: string, texts: { path: string; text: string }[]) => {
    // Those of other windows, as of two seconds ago.
    const others = (await draftsDone().then(pendingDrafts)).filter((d) => d.path && !w.docs.has(d.id)).map((d) => ({ path: d.path!, text: d.content }))
    return movedLinks({ from, to }, folder, [...texts, ...others])
  })
  handle('addresses-from', (_w, from: string, to: string, addresses: Parameters<Bridge['addressesFrom']>[2]) => newAddresses(to, addresses, { from, to }))
  handle('mend-links', async (_w, list: MovedLinks[], from: string, to: string) => {
    const failed: { path: string; message: string }[] = []
    const mend = async (x: MovedLinks) => {
      const since = Date.now()
      if (!await mendLinks(x)) failed.push({ path: x.path, message: '' })
      // Earlier versions follow, with the links that only they have.
      void history.readdressed(x.path, x.addresses, (texts) => newAddresses(x.path, [...new Map(texts.flatMap(addressesIn).map((a) => [addressKey(a.address, a.around), a])).values()], { from, to }), since).catch(console.error)
    }
    // Each waits for the disk most of the time.
    const rest = [...list]
    await Promise.all(Array.from({ length: 8 }, async () => { for (let x = rest.shift(); x; x = rest.shift()) { const { path } = x; await mend(x).catch((e) => failed.push({ path, message: reason(e) })) } }))
    return failed
  })
  on('reveal', (_w, path: string) => shell.showItemInFolder(path))
  handle('open-external', openExternal)
  handle('recent', async () => {
    // Those on a computer that does not answer may be back when they are clicked.
    const there = await Promise.all(state.recentFiles.map((p) => look(p)))
    return { files: state.recentFiles.filter((_, i) => there[i] !== null), folders: state.recentFolders }
  })

  handle('themes', () => listThemes())
  handle('theme-css', (_w, id: string) => themeCss(id))

  handle('pick-images', async (w) => (await dialog.showOpenDialog(w.win, {
    properties: ['openFile', 'multiSelections'], filters: [{ name: tr('图片', 'Images'), extensions: IMAGE_EXT }]
  })).filePaths)
  handle('open-vcd', async (w): Promise<VcdInfo | string | null> => {
    const [path] = (await dialog.showOpenDialog(w.win, { properties: ['openFile'], filters: [{ name: tr('仿真或 ILA 的波形', 'Waveforms of a simulation or an ILA'), extensions: ['vcd', 'ila'] }] })).filePaths
    if (!path) return null
    let packed: string | null = null
    try {
      if (/\.ila$/i.test(path)) {
        // An archive, with the signals as every simulator writes them in it.
        const entry = readZip(await readFile(path))?.find((x) => x.name.toString() === 'waveform.vcd')
        if (!entry) return tr('这个 ILA 文件里没有波形', 'There are no signals in this ILA file')
        packed = join(app.getPath('temp'), `cinnabar-${randomUUID()}.vcd`)
        await writeFile(packed, entry.method ? await promisify(inflateRaw)(entry.packed, { maxOutputLength: 2 ** 30 }) : entry.packed, { flag: 'wx' })
      }
      const file = await new VcdFile(packed ?? path, path).open()
      const { signals, second } = file.header
      if (!signals.length) return tr('这个文件里没有信号', 'There are no signals in this file')
      const { ila } = file
      const trigger = (await file.moments()).find((m) => m.kind === 'trigger')?.at ?? null
      dropSimulation(w)
      simulations.set(w, file)
      if (packed) w.win.once('closed', () => dropSimulation(w))
      packed = null
      return { name: basename(path), second, start: file.start, end: file.end, size: (await stat(path)).size, ila, trigger, signals: signals.map(({ name, scope, width }) => ({ name, scope, width, ...(ila && OF_ILA.includes(name) ? { hidden: true } : {}) })) }
    } catch (e) { return (e as NodeJS.ErrnoException).code?.startsWith('E') ? reason(e) : tr('这不是波形文件（VCD 或 ILA）', 'This is no VCD or ILA file') } finally { if (packed) await unlink(packed).catch(() => {}) }
  })
  // It may have been deleted or be on a disk that is gone.
  handle('vcd-view', (w, ...args: Parameters<Bridge['vcdView']>) => simulations.get(w)?.view(...args).catch((e) => { throw new Error(reason(e)) }))
  handle('vcd-next', (w, ...args: Parameters<Bridge['vcdNext']>) => simulations.get(w)?.next(...args) ?? null)
  handle('keep-vcd', async (w, { docPath, copyTo, part }: Parameters<Bridge['keepVcd']>[0]): ReturnType<Bridge['keepVcd']> => {
    const file = simulations.get(w)
    if (!file) return { ok: false }
    if (!part) return keepBeside(docPath, copyTo, file.original).then((path) => ({ ok: true, path }), (e) => ({ ok: false, message: reason(e) }))
    const temporary = join(app.getPath('temp'), `cinnabar-${randomUUID()}.vcd`)
    try {
      await file.cut(part.from, part.to, temporary)
      return { ok: true, path: await keepBeside(docPath, copyTo, temporary, `${parse(file.original).name}-${part.called.replace(/[^\w.]/g, '')}.vcd`) }
    } catch (e) { return { ok: false, message: reason(e) } } finally { await unlink(temporary).catch(() => {}) }
  })
  on('close-vcd', dropSimulation)
  handle('import-image', (_w, req) => importImage(req))
  /** The names as they stand in the text; spaces and brackets are written so that they need no brackets around them. */
  const noteNames = (docPath: string, moves: ImageMove[]) => {
    if (!settings.keepHistory) return
    const name = (src: string) => src.replace(/^<(.*)>$/, '$1').split(/[\\/]/).at(-1)!
    void history.renamed(docPath, Object.fromEntries(moves.map((m) => [name(m.from), name(m.to).replace(/[\s()]/g, (c) => '%' + c.charCodeAt(0).toString(16))]))).catch(console.error)
  }
  handle('arrange-images', async (w, req: Parameters<Bridge['arrangeImages']>[0]) => { const moves = await arrangeImages(req, w.folder); noteNames(req.docPath, moves); return moves })
  handle('skill-places', async () => {
    const first = state.offerSkill
    const places = await skills.places()
    if (first) saveState({ offerSkill: false })
    return { places, first }
  })
  handle('set-skill', async (_w, ids: string[], replace?: string[]) => ({ failed: await skills.set(ids, replace) }))
  handle('clean-images', async (w, req: Parameters<Bridge['cleanImages']>[0]): ReturnType<Bridge['cleanImages']> => {
    const found = await unusedImages(req, w.folder)
    if ('message' in found) return { removed: [], message: found.message }
    const { unused, folder } = found
    if (!unused.length) return { removed: [], message: shownDoc(w)?.dirty ? tr('没有多余的图片。刚从文中删掉的，保存文档后才会清理。', 'No unused images. Those just taken out of the text count once the document is saved.') : tr('没有多余的图片', 'No unused images') }
    const names = unused.slice(0, 12).map((p) => relative(folder, p).split(sep).join('/'))
    const { response } = await dialog.showMessageBox(w.win, {
      type: 'question', message: tr(`把 ${unused.length} 张没有用到的图片移到回收站？`, `Move ${unused.length} unused images to the Recycle Bin?`),
      detail: [folder, tr('附近的文档都没有提到它们：', 'No document around here mentions them:'), '', ...names, ...(unused.length > names.length ? [tr(`……还有 ${unused.length - names.length} 张`, `… and ${unused.length - names.length} more`)] : [])].join('\n'),
      buttons: [tr('移到回收站', 'Move to Recycle Bin'), tr('取消', 'Cancel')], defaultId: 1, cancelId: 1, noLink: true
    })
    if (response !== 0) return { removed: [] }
    const removed: string[] = []
    for (const p of unused) await shell.trashItem(p).then(() => removed.push(p), () => {})
    return { removed, message: removed.length < unused.length ? tr(`有 ${unused.length - removed.length} 张图片无法移到回收站`, `${unused.length - removed.length} images could not be moved to the Recycle Bin`) : tr(`已把 ${removed.length} 张图片移到回收站`, `${removed.length} images moved to the Recycle Bin`) }
  })
  handle('unarrange-images', async (_w, docPath: string, moves: ImageMove[]) => { await unarrangeImages(docPath, moves); noteNames(docPath, moves.map((m) => ({ from: m.to, to: m.from }))) })

  /** In the encoding that was chosen for it. */
  const readOpen = (path: string) => readDoc(path, whereOpen(path)?.doc.encoding ?? undefined)
  handle('versions', async (_w, path: string): ReturnType<Bridge['versions']> => {
    const [versions, file] = await Promise.all([history.versions(path), readOpen(path).catch(() => null)])
    return { versions, file: file && { id: 'file', time: file.mtime, chars: countChars(file.content) } }
  })
  handle('version-text', async (_w, path: string, id: string) => (id === 'file' ? readOpen(path).then((f) => plain(f.content), () => null) : history.text(path, id)))
  handle('keep-version', async (_w, path: string, text: string, written: number, next?: string) => { if (settings.keepHistory) await history.keep(path, text, written, next) })
  handle('history-size', () => history.size())
  ipcMain.handle('clear-history', async (e) => {
    const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(e.sender)!, {
      type: 'question', message: tr('清空所有文档的历史版本？', 'Delete the earlier versions of all documents?'), detail: tr('文档本身不受影响。清空后不能找回。', 'The documents themselves stay as they are. This cannot be undone.'),
      buttons: [tr('清空', 'Delete'), tr('取消', 'Cancel')], defaultId: 1, cancelId: 1, noLink: true
    })
    if (response === 0) await history.clear()
    return history.size()
  })
  handle('carry-images', (_w, req) => carryImages(req))
  handle('gather-images', async (w, req: Parameters<Bridge['gatherImages']>[0]) => {
    const r = await gatherImages(req, w.folder, async (folder, all, copies, far, places, waves) => {
      const what = waves === all ? tr('个波形文件', 'waveform files') : waves ? tr('个图片和波形文件', 'image and waveform files') : tr('张图片', 'images')
      const names = places.slice(0, 3).map((x) => x || tr('文档旁边', 'beside the document')).join(tr('、', ', ')) + (places.length > 3 ? tr(` 等 ${places.length} 处`, ` and ${places.length - 3} more`) : '')
      // Where others use all of them, nothing leaves its place anyway.
      const ways = copies === all ? ['copy' as const] : far ? ['move' as const, 'copy' as const] : ['move' as const]
      const { response } = await dialog.showMessageBox(w.win, {
        type: 'question', message: copies === all
          ? tr(`把 ${all} ${what}复制到 ${folder}？`, `Copy ${all} ${what} to ${folder}?`)
          : tr(`把 ${all} ${what}移到 ${folder}？`, `Move ${all} ${what} to ${folder}?`),
        detail: [
          tr('文中的地址会一起改好，文档随后保存。', 'The addresses in the text are changed as well, and the document is saved.'),
          copies === all ? tr('别处也在用它们，所以原来的留着。', 'They are used elsewhere too, so the originals stay.')
            : copies ? tr(`其中 ${copies} 个别处也在用，会复制一份，原来的留着。`, `${copies} of them are used elsewhere too and are copied.`) : '',
          far ? tr(`有 ${far} 个来自别的文件夹（${names}）。如果是程序往那里画的图，以后新画的不会再出现在文中。`, `${far} come from other folders (${names}). If a program draws them there, what it draws from now on will not show in this document.`) : ''
        ].filter(Boolean).join('\n'),
        buttons: [...ways.map((x) => x === 'move' ? tr('移动', 'Move') : copies === all ? tr('复制', 'Copy') : tr('只复制', 'Only Copy')), tr('取消', 'Cancel')], defaultId: 0, cancelId: ways.length, noLink: true
      })
      return ways[response] ?? null
    })
    if (r.moves.length) await history.relocated(req.docPath, r.moves).catch(console.error)
    return r
  })
  handle('ungather-images', async (_w, docPath: string) => { await history.relocated(docPath, await ungatherImages(docPath)).catch(console.error) })
  handle('addresses-after', (_w, docPath: string, addresses: Parameters<Bridge['addressesAfter']>[1], moves: ImageMove[]) =>
    ({ addresses: addressesAfter(docPath, addresses, moves), files: moves.map((m) => ({ from: toSrc(m.from, docPath).replace(/^<(.*)>$/, '$1'), to: toSrc(m.to, docPath) })) }))
  handle('image-file-op', async (_w, op: string, src: string, path: string | null, docPath: string | null) => {
    const r = await imageFileOp(op, src, path, docPath)
    if (!r.ok || op !== 'moveTo' || !path || !r.path || !docPath) return r
    // The file of the document leads there as well, whatever happens to text that is not saved.
    const moves = [{ from: path, to: r.path }]
    const followed = await followFiles(docPath, moves).then(() => true, (e) => { console.error(e); return false })
    void history.relocated(docPath, moves).catch(console.error)
    return { ...r, followed }
  })
  handle('leading-to', (_w, path: string, folder: string) => leadingTo(path, folder))

  handle('export-doc', async (w, r: ExportRequest) => {
    // Lets the end-to-end test export without a native dialog.
    const res = await exportDoc(w.win, r, process.env.CINNABAR_EXPORT_TO && `${process.env.CINNABAR_EXPORT_TO}.${r.format === 'image' ? 'png' : r.format}`)
    if (!res.ok && res.message) dialog.showErrorBox(tr('导出失败', 'Export failed'), res.message)
    return res
  })
  handle('take-figure', (w, r: FigureRequest) => takeFigure(w.win, r))
  on('print', (w, html: string, title: string) => printDoc(w.win, html, title))
  handle('import-doc', (w) => importDoc(w.win))
  handle('popup-menu', async (w, items: PopupItem[]) => {
    // Spelling details arrive through a separate event right after the DOM one.
    await new Promise((r) => setTimeout(r, 40))
    return popup(w, items)
  })
  on('write-clipboard', (_w, d: { text?: string; html?: string }) => clipboard.write([new ClipboardItem({
    ...(d.text === undefined ? {} : { 'text/plain': d.text }), ...(d.html === undefined ? {} : { 'text/html': d.html })
  })]))
  handle('read-clipboard-text', () => clipboard.readText())
}

/** The folder a window without a document starts with. */
async function startFolder(): Promise<string | null> {
  if (settings.onLaunch !== 'lastFolder') return null
  for (const path of [state.openedFolder, state.lastFolder]) if (path && (await look(path))?.isDirectory()) return path
  return null
}

/** Whether nobody has asked for a document. */
async function launch(argv: string[]): Promise<boolean> {
  /** Undefined if there is no answer. */
  const read = async (path: string | null, encoding?: string) => {
    const there = path ? await lookFor(path, 8000) : null
    return there ? await readDoc(path!, encoding).catch(() => null) : there
  }
  const drafts = await Promise.all((await pendingDrafts()).map(async (draft): Promise<OpenDoc> => {
    const file = await read(draft.path, draft.of?.encoding)
    return { id: draft.id, draft, file: file ?? null, ...(file === undefined ? { silent: true } : {}) }
  }))
  if (drafts.length) createWindow({ docs: drafts, folder: drafts[0].draft!.path ? null : await startFolder() })
  const before = state.reopen
  if (argv.includes('--updated')) {
    for (const { files, shown } of before) {
      const docs = (await Promise.all(files.filter((p) => !whereOpen(p)).map(async (path) => {
        const file = await read(path)
        // Ctrl+Shift+T brings it back when it can be reached again.
        if (file === undefined) rememberClosed(path)
        return file
      }))).flatMap((file): OpenDoc[] => (file ? [{ id: randomUUID(), file }] : []))
      if (docs.length) createWindow({ docs, shown: (docs.find((d) => d.file!.path === shown) ?? docs[0]).id })
    }
  }
  if (before.length) saveState({ reopen: [] })
  for (const p of await pathArgs(argv)) await openPath(p)
  if (allWins().length) return false
  if (settings.onLaunch === 'lastFile' && state.lastFile && await lookFor(state.lastFile, 4000)) await openPath(state.lastFile)
  else createWindow({ folder: await startFolder() })
  if (!allWins().length) createWindow()
  return true
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.setAppUserModelId('app.cinnabar.editor')
  app.on('second-instance', async (_e, argv, cwd) => {
    const paths = await pathArgs(argv, cwd)
    if (!paths.length) void startFolder().then((folder) => createWindow({ folder }))
    for (const p of paths) void openPath(p)
  })
  app.on('window-all-closed', () => app.quit())
  // Waiting for a computer that does not answer would keep the app here without a window, and itself from being started
  // again. So it ends the hard way then, after a moment for what the browser has still to write.
  app.on('will-quit', (e) => { if (isWaiting()) { e.preventDefault(); setTimeout(() => app.exit(), 400) } })
  app.on('quit', () => { flushState(); if (isWaiting()) process.kill(process.pid, 'SIGKILL') })
  void app.whenReady().then(async () => {
    loadStore()
    handleScheme(reachable)
    registerIpc()
    applySpellcheck()
    session.defaultSession.setPermissionRequestHandler((_wc, _p, cb) => cb(false))
    setFocusHook(refreshMenu)
    nativeTheme.on('updated', () => { if (settings.colorMode === 'system') { broadcastSettings(); refreshMenu() } })
    // A native menu bar takes room in the window; the page asks for its own when it needs one.
    if (settings.windowStyle === 'classic') await buildMenu(dispatch)
    const alone = await launch(process.argv)
    watchForUpdates()
    // On a new computer, but not in front of a document that somebody has opened.
    if (alone && state.offerSkill && await skills.anybody()) dispatch('skills', undefined, allWins()[0])
    if (home && (app.isPackaged || process.env.CINNABAR_E2E)) setTimeout(() => void skills.refresh().then(({ behind, mark }) => {
      const w = focused()
      if (!w || !behind.length || state.skillTold === mark) return
      tell(w, 'cmd', 'skillsBehind', behind)
      saveState({ skillTold: mark })
    }).catch(console.error), process.env.CINNABAR_E2E ? 0 : 8000)
    // Later: nothing may hold up the first window.
    setTimeout(() => void history.tidy().catch(console.error), 60_000)
  })
}
