import { dialog, net, shell } from 'electron'
import { exec } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants, existsSync, statSync } from 'node:fs'
import { copyFile, link, lstat, mkdir, open, readdir, readFile, rename, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { serverOf } from './protocol'
import { saveState, settings, state, userDir } from './store'
import { allDocs, draftsDone, pendingDrafts, reachable, unwatched } from './windows'
import { isMarkdown, readDoc, reason, uniquePath, walk } from './files'
import { folderBeside, IMAGE_FOLDER, imageFolder, imageName, leadsTo, mayMention, mentionCounter, nameBefore, nameSought, OLD_FOLDER, oneOf, ownFolders } from '../shared/image-names'
import { tr } from '../shared/i18n'
import type { Bridge, ImageMove, ImagePlace } from '../shared/types'

type Result = Awaited<ReturnType<Bridge['importImage']>>
export const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif', 'apng', 'tif', 'tiff']
const isWave = (name: string) => /\.(?:vcd|ila)$/i.test(name)
/** What lies in the folder of the pictures because a document names it. */
const belongs = (name: string) => isWave(name) || IMAGE_EXT.includes(extname(name).slice(1).toLowerCase())
const isRemote = (s: string) => /^https?:/i.test(s)
const fail = (e: unknown): Result => ({ ok: false, message: e instanceof Error ? reason(e) : String(e) })

function stamp(): string {
  const d = new Date()
  const p = (v: number, w = 2) => String(v).padStart(w, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}${p(d.getMilliseconds(), 3)}`
}

/** Formats an absolute path as it should appear in `![](...)`. */
export function toSrc(path: string, docPath: string | null): string {
  // A server name needs the `file://` form; `//server/x` would read as a web address.
  if (/^\\\\/.test(path)) return pathToFileURL(path).href.replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))
  let src = path
  if (settings.imagePreferRelative && docPath) {
    const rel = relative(dirname(docPath), path)
    if (rel && !isAbsolute(rel)) src = settings.imageDotSlash && !rel.startsWith('..') ? './' + rel : rel
  }
  return address(src.split(sep).join('/'))
}

/** Escapes only what would end or change an address: Chinese names stay readable in the source. */
function address(path: string): string {
  if (settings.imageEscapeUrl) return path.replace(/[\s()#%"']/g, (c) => (/[()']/.test(c) ? '%' + c.charCodeAt(0).toString(16) : encodeURIComponent(c)))
  // One sign that has to be escaped makes every percent sign one that has a meaning.
  return bracketed(/#|%(?=[\da-f]{2})|&(?=#?\w+;)/i.test(path) ? path.replace(/[#%]|&(?=#?\w+;)/g, encodeURIComponent) : path)
}
const bracketed = (src: string) => (/[\s()]/.test(src) ? `<${src}>` : src)

/** Resolves an image `src` from a document to a local path, or null for remote and data URLs. */
export function localPath(src: string, docPath: string | null): string | null {
  if (/^file:/i.test(src)) { try { return fileURLToPath(src) } catch { return null } }
  if (/^[a-z][a-z0-9+.-]+:/i.test(src)) return null
  let p = src.replace(/[?#].*$/, '')
  try { p = decodeURIComponent(p) } catch { /* keep the literal text */ }
  if (isAbsolute(p) && /^[a-z]:|^\\\\/i.test(p)) return normalize(p)
  return docPath ? resolve(dirname(docPath), p) : null
}

async function download(url: string): Promise<{ data: Buffer; ext: string }> {
  const r = await net.fetch(url, { signal: AbortSignal.timeout(60_000) })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  const type = r.headers.get('content-type') ?? ''
  const ext = extname(new URL(url).pathname) || '.' + (/image\/([a-z]+)/.exec(type)?.[1] ?? 'png').replace('jpeg', 'jpg')
  return { data: Buffer.from(await r.arrayBuffer()), ext }
}

const stemOf = (path: string) => basename(path, extname(path))
/** Target folder for the current insert setting, or null to leave the file where it is. */
function targetFolder(docPath: string | null, copyTo: string | null): string | null {
  const folder = imageFolder(settings, copyTo, docPath ? stemOf(docPath) : 'untitled')
  if (!folder) return null
  const path = isAbsolute(folder) ? normalize(folder) : docPath ? resolve(dirname(docPath), folder) : null
  return path && !leadsAway(path, copyTo) ? path : null
}
/** A document may not send pictures to another computer. In the settings it is the user who names the folder. */
const leadsAway = (path: string, copyTo: string | null): boolean => !!copyTo && !reachable(path)

/** All folders in which files of a document are kept, by `ownFolders`. None if that is one for documents from anywhere. */
function foldersOf(docPath: string, copyTo: string | null): string[] {
  const all = ownFolders(settings, copyTo, stemOf(docPath))
  return all.some(isAbsolute) || !targetFolder(docPath, copyTo) ? [] : [...new Set(all.map((f) => resolve(dirname(docPath), f)))]
}
/** The one of them that is called after the document, with all that is in it: `asset/a` for the pictures in `asset/a/image`. */
function namedFolder(docPath: string, copyTo: string | null): string | null {
  const pattern = imageFolder(settings, copyTo, '\0')
  if (!pattern || isAbsolute(pattern) || !targetFolder(docPath, copyTo)) return null
  const parts = pattern.split(/[\\/]/)
  const at = parts.findIndex((x) => x.includes('\0'))
  if (at < 0 || parts.slice(at + 1).some((x) => x.includes('\0'))) return null
  return resolve(dirname(docPath), ...imageFolder(settings, copyTo, stemOf(docPath))!.split(/[\\/]/).slice(0, at + 1))
}
/** All files in a folder and below it. */
async function below(dir: string): Promise<string[]> {
  const all = await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => [])
  return all.filter((x) => !x.isDirectory()).map((x) => join(x.parentPath, x.name))
}
/**
 * Takes away a folder whose files have gone, and those above it up to `stop`, as long as they are empty. Nothing else that is
 * empty is touched: not what lies below them, which somebody may have made for later or, like git, needs, and no link to a folder
 * elsewhere, which could be taken away whatever is in there.
 */
async function dropEmpty(dir: string, stop: string): Promise<void> {
  for (let d = dir; inside(d, stop) && !same(d, stop); d = dirname(d)) {
    if (!(await lstat(d).catch(() => null))?.isDirectory()) break
    // Refused if there is anything in it.
    if (!await rmdir(d).then(() => true, () => false)) break
  }
}

/** Writes a new file into `dir` through `put`, which must refuse to replace one, unless `is` finds one that the text has left there. Returns its path. */
async function addImage(dir: string, ext: string, place: ImagePlace | undefined, original: string, put: (path: string) => Promise<void>, is?: (path: string) => Promise<boolean>): Promise<string> {
  await mkdir(dir, { recursive: true })
  for (let i = 0; ; i++) {
    const name = place ? imageName(place.chapter, place.n + i, original) : `${original || 'image-' + stamp()}${i ? '-' + i : ''}`
    const path = join(dir, name + ext)
    try { await put(path); return path } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
    if (place?.free?.includes(path.toLowerCase()) && await is?.(path)) return path
  }
}

export async function uploadImage(path: string): Promise<string> {
  if (!settings.imageUploadCommand.trim()) throw new Error(tr('请先在偏好设置 → 图像中填写上传命令。', 'Set an upload command in Preferences → Image first.'))
  // The path comes from the document and ends up in a shell command: only names that cannot end the quotes or expand.
  if (/["%\r\n]/.test(path)) throw new Error(tr('路径中含有不能传给上传命令的字符：', 'The path has characters that cannot be passed to the upload command: ') + path)
  if (!existsSync(path)) throw new Error(tr('找不到图片：', 'Image not found: ') + path)
  const { stdout } = await promisify(exec)(`${settings.imageUploadCommand} "${path}"`, { timeout: 60_000, windowsHide: true })
  const url = stdout.trim().split(/\r?\n/).reverse().find((l) => isRemote(l.trim()))
  if (!url) throw new Error(tr('上传命令没有输出图片地址：', 'The upload command printed no URL: ') + stdout.slice(0, 200))
  return url.trim()
}

/** Whether two files are the same. They can be too big to be read at once. */
export async function sameContent(a: string, b: string): Promise<boolean> {
  const files = await Promise.all([open(a), open(b)].map((x) => x.catch(() => null)))
  try {
    const [x, y] = files
    if (!x || !y || (await x.stat()).size !== (await y.stat()).size) return false
    const [p, q] = [Buffer.alloc(1 << 20), Buffer.alloc(1 << 20)]
    for (let at = 0; ;) {
      const [{ bytesRead: n }, { bytesRead: m }] = await Promise.all([x.read(p, 0, p.length, at), y.read(q, 0, q.length, at)])
      if (n !== m || p.compare(q, 0, n, 0, n)) return false
      if (!n) return true
      at += n
    }
  } finally { for (const f of files) await f?.close() }
}

/**
 * Puts a copy of the file that something in a document was made from beside its pictures, or into the folder that the settings
 * name if pictures go nowhere, and gives its path as the document names it. What is there already is not put there twice.
 */
export async function keepBeside(docPath: string, copyTo: string | null, source: string, name = basename(source)): Promise<string> {
  const own = settings.imageFolder.trim()
  const pictures = targetFolder(docPath, copyTo)
    ?? resolve(dirname(docPath), imageFolder({ ...settings, imageInsertAction: 'copyToFolder', imageFolder: !own || isAbsolute(own) ? IMAGE_FOLDER : own }, null, stemOf(docPath))!)
  const folder = folderBeside(pictures)
  const named = (path: string) => { const rel = relative(dirname(docPath), path); return (isAbsolute(rel) ? path : rel).split(sep).join('/') }
  if ([folder, pictures, resolve(dirname(docPath), OLD_FOLDER)].some((d) => same(dirname(source), d))) return named(source)
  await mkdir(folder, { recursive: true })
  const ext = extname(name)
  for (let i = 0; ; i++) {
    const path = join(folder, i ? `${basename(name, ext)}-${i}${ext}` : name)
    try { await copyFile(source, path, constants.COPYFILE_EXCL); return named(path) } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      if (await sameContent(source, path)) return named(path)
    }
  }
}

const NOT_REACHABLE = () => tr('这张图片在网络上的另一台电脑上，出于安全考虑没有读取。', 'This image is on another computer on the network and was not read, for safety.')

/** `inserted` marks a file the user chose or dropped, as opposed to one that a document refers to. */
export async function importImage(req: Parameters<Bridge['importImage']>[0]): Promise<Result> {
  try {
    const { docPath } = req
    const server = serverOf(req.source ?? null)
    if (server && !reachable(req.source!)) {
      if (!req.inserted) return { ok: false, message: NOT_REACHABLE() }
      saveState({ trustedServers: [...state.trustedServers, server] })
    }
    if (req.copyTo === '@upload') return { ok: true, src: await uploadImage(req.source!) }
    const folder = targetFolder(docPath, req.copyTo)
    if (req.copyTo && isAbsolute(req.copyTo) && leadsAway(normalize(req.copyTo), req.copyTo)) return { ok: false, message: tr('文档指定的图片文件夹在网络上的另一台电脑上，出于安全考虑没有放进去：', 'The folder for images that this document names is on another computer on the network. For safety, nothing was put there: ') + req.copyTo }
    const place = settings.imageNaming === 'original' ? undefined : req.place
    const upload = settings.imageInsertAction === 'upload' && !req.copyTo
    // A relative folder has no place yet while the document has none.
    const waits = !folder && !docPath && !!imageFolder(settings, req.copyTo, '')
    const added = async (ext: string, original: string, put: (path: string) => Promise<void>, is: (path: string) => Promise<boolean>): Promise<Result> =>
      ({ ok: true, src: toSrc(await addImage(folder!, ext, place, original, put, is), docPath), ...(place ? { original } : {}) })
    const holds = (data: Uint8Array) => async (path: string) => (await stat(path)).size === data.byteLength && (await readFile(path)).equals(data)
    if (req.data) {
      const ext = '.' + (/image\/([a-z]+)/.exec(req.mime ?? '')?.[1] ?? 'png').replace('jpeg', 'jpg')
      const put = (path: string) => writeFile(path, Buffer.from(req.data!), { flag: 'wx' })
      if (folder && !upload) return await added(ext, '', put, holds(Buffer.from(req.data)))
      const path = await addImage(userDir('user-images'), ext, undefined, '', put)
      return upload ? { ok: true, src: await uploadImage(path) } : { ok: true, src: toSrc(path, docPath), ...(waits ? { waits } : {}) }
    }
    const source = req.source!
    if (isRemote(source)) {
      if (!folder || !(settings.imageActionForRemote || req.copyTo)) return { ok: true, src: source }
      const { data, ext } = await download(source)
      let original = basename(new URL(source).pathname, ext)
      try { original = decodeURIComponent(original) } catch { /* keep the literal text */ }
      return await added(ext, original.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_'), (path) => writeFile(path, data, { flag: 'wx' }), holds(data))
    }
    if (upload && settings.imageActionForLocal) return { ok: true, src: await uploadImage(source) }
    const applies = settings.imageActionForLocal || !!req.copyTo
    if (!folder || !applies || dirname(source).toLowerCase() === folder.toLowerCase()) return { ok: true, src: toSrc(source, docPath), ...(waits && applies ? { waits } : {}) }
    const ext = extname(source)
    const name = basename(source, ext)
    return await added(ext, place ? nameBefore(name, dirname(source), place.chapters ?? []) : name, (path) => copyFile(source, path, constants.COPYFILE_EXCL), (path) => sameContent(source, path))
  } catch (e) { return fail(e) }
}

/** `path` is the file that the page shows for this address, if it is a local one. */
export async function imageFileOp(op: string, src: string, path: string | null, docPath: string | null): Promise<Result & { /** Where the file is now. */ path?: string }> {
  try {
    if (path && !reachable(path)) return { ok: false, message: NOT_REACHABLE() }
    if (op === 'copyTo' || op === 'moveTo') {
      const name = path ? basename(path) : `image-${stamp()}${extname(new URL(src).pathname) || '.png'}`
      const r = await dialog.showSaveDialog({ defaultPath: join(docPath ? dirname(docPath) : '', name) })
      if (r.canceled || !r.filePath || r.filePath === path) return { ok: false }
      if (!path) await writeFile(r.filePath, (await download(src)).data)
      else if (op === 'copyTo') await copyFile(path, r.filePath)
      else await rename(path, r.filePath).catch(async () => { await copyFile(path, r.filePath!); await shell.trashItem(path) })
      return { ok: true, src: toSrc(r.filePath, docPath), path: r.filePath }
    }
    if (!path) return { ok: false, message: tr('这不是本地图片。', 'This is not a local image.') }
    await stat(path)
    if (op === 'delete') await shell.trashItem(path)
    else if (op === 'reveal') shell.showItemInFolder(path)
    return { ok: true }
  } catch (e) { return fail(e) }
}

// Keeping image files in step with the document -------------------------------------------------

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** From so many files on, the side bars stop watching while they get other names or places, see `unwatched`. */
const MANY = 12

/** Moves files all at once or not at all. Targets may be names that other files of the list give up. */
async function moveFiles(moves: ImageMove[]): Promise<void> {
  const done: ImageMove[] = []
  const step = async (from: string, to: string) => {
    if (existsSync(to) && !same(from, to)) throw new Error(tr('文件已存在：', 'The file exists: ') + to)
    await rename(from, to)
    done.push({ from, to })
  }
  const parked = moves.filter((m) => moves.some((x) => x !== m && same(x.from, m.to))).map((m) => ({ ...m, temp: join(dirname(m.from), `~${randomUUID()}${extname(m.from)}`) }))
  const work = async () => {
    try {
      for (const m of parked) await step(m.from, m.temp)
      for (const m of moves) if (!parked.some((x) => x.from === m.from)) await step(m.from, m.to)
      for (const m of parked) await step(m.temp, m.to)
    } catch (e) {
      for (const m of done.reverse()) await rename(m.to, m.from).catch(() => {})
      throw e
    }
  }
  return moves.length < MANY ? work() : unwatched(moves.flatMap((m) => [m.from, m.to]), work)
}

/** Files that may show an image of the folder beside them: documents, and what is exported from them. */
const MAY_SHOW_IMAGES = /\.(?:html?|xhtml|tex|rst|adoc|org|textile|wiki|opml|ipynb|css|js|json|ya?ml)$/i
const ENOUGH = 20_000
const inside = (path: string, dir: string) => (path + sep).toLowerCase().startsWith((dir.endsWith(sep) ? dir : dir + sep).toLowerCase())

/** Files that may show the images of a document: all in the folder of the side bar or in its own, and those one folder up. */
async function* around(docPath: string, folder: string | null, accept: (name: string) => boolean, hidden = false): AsyncGenerator<string> {
  const root = folder && inside(docPath, folder) ? folder : dirname(docPath)
  const up = dirname(dirname(docPath))
  if (!inside(up, root)) for (const name of await readdir(up).catch(() => [])) if (accept(name)) yield join(up, name)
  yield* walk(root, accept, ENOUGH, hidden)
  // Those that are open may lie anywhere, and text pasted from this one leads to its pictures.
  for (const { doc: { path } } of allDocs()) if (path && !inside(path, root)) yield path
}

/** All unsaved text, also what a page has just sent. */
const drafts = () => draftsDone().then(pendingDrafts)

/** What files were asked when they were read last, and which of these images they lead to. An image that keeps its name makes every later save ask again. */
const said = new Map<string, { mtime: number; size: number; asked: ReadonlySet<string>; yes: string[] }>()
/** For images, in lower case, a file that led to them. */
const shownBy = new Map<string, string>()

/**
 * Which of these images, in lower case, are also shown by other documents or in unsaved text. Those must keep their
 * names. `folder` is the one in the side bar. With `quick`, only files that led to one before are asked.
 */
async function usedElsewhere(docPath: string, images: string[], folder: string | null, quick = false): Promise<Set<string>> {
  const paths = images.map((p) => p.toLowerCase())
  const shown = new Set<string>()
  const own = namedFolder(docPath, null)?.toLowerCase()
  // Hardly any document names one of them, which is seen at one look instead of one for each image.
  const [anyLeads, anyMentions] = [oneOf(paths.map(nameSought)), oneOf(paths.map((p) => basename(p).toUpperCase()))]
  /** Which of `asked`, all of them among `paths`, a text leads to. */
  const leading = (text: string, path: string, asked: string[]) => {
    const [leads, mentions] = [leadsTo(text, dirname(path), anyLeads), mentionCounter(text, anyMentions)]
    // Beside the document, the name alone will do. In the folder of each document there can be a `概述-1.png`, so there that of the folder has to be named too.
    const near = same(dirname(path), dirname(docPath))
    const named = near && !!own && ['/', '\\'].some((x) => mentions(basename(own) + x) > 0)
    return asked.filter((p) => leads(p) || near && (named || !own || !inside(p, own)) && mentions(basename(p)))
  }
  const look = async (path: string): Promise<string[]> => {
    const info = await stat(path).catch(() => null)
    if (!info?.isFile() || info.size > 20_000_000) return []
    const old = said.get(path)
    const known = old && old.mtime === info.mtimeMs && old.size === info.size ? old : null
    if (known && paths.every((p) => known.asked.has(p))) return known.yes
    let text: string
    try { text = (await readDoc(path)).content } catch (e) {
      // Nobody knows what stands in one that another program holds.
      return (e as NodeJS.ErrnoException).code === 'EBUSY' ? paths : []
    }
    // What was asked before is still true of a file that has not changed.
    const before = known && known.asked.size < 5000 ? known : null
    const asked = new Set([...paths, ...(before ? before.asked : [])])
    const yes = [...(before ? before.yes : []), ...leading(text, path, before ? paths.filter((p) => !before.asked.has(p)) : paths)]
    if (said.size > 2 * ENOUGH) said.clear()
    said.set(path, { mtime: info.mtimeMs, size: info.size, asked, yes })
    return yes
  }
  const take = async (files: string[]) => { for (const [i, yes] of (await Promise.all(files.map(look))).entries()) for (const p of yes) { shown.add(p); shownBy.set(p, files[i]) } }
  for (const d of await drafts()) if (!d.path || !same(d.path, docPath)) for (const p of leading(d.content, d.path ?? '', paths)) shown.add(p)
  if (quick) {
    await take([...new Set(paths.flatMap((p) => shownBy.get(p) ?? []))].filter((p) => !same(p, docPath)))
    return new Set(paths.filter((p) => shown.has(p)))
  }
  let count = 0
  let batch: string[] = []
  // Several at a time: the user is waiting for the save.
  for await (const path of around(docPath, folder, (name) => isMarkdown(name) || /\.x?html?$/i.test(name))) {
    if (++count >= ENOUGH) return new Set(paths)
    if (same(path, docPath)) continue
    if (batch.push(path) >= 32) { await take(batch); batch = [] }
  }
  await take(batch)
  return new Set(paths.filter((p) => shown.has(p)))
}

/**
 * Images in the document's image folder that nothing mentions: not the document, as it is now or as it was saved,
 * no other file around it, and no unsaved text. `root` is the folder in the sidebar.
 */
export async function unusedImages({ docPath, copyTo, text }: Parameters<Bridge['cleanImages']>[0], root: string | null): Promise<{ unused: string[]; folder: string } | { message: string }> {
  const folder = targetFolder(docPath, copyTo)
  const dir = dirname(docPath)
  if (!folder || !inside(folder, dirname(docPath)) || same(folder, dirname(docPath))) return { message: tr('图片不在文档旁边单独的文件夹里，无法判断哪些没有用到。', 'The images are not in a folder of their own beside the document, so it is not clear which are unused.') }
  const folders = foldersOf(docPath, copyTo).filter((d) => inside(d, dir) && !same(d, dir))
  let unused = (await Promise.all((folders.length ? folders : [folder]).map(async (d) => {
    // Into the folder for other files the user may have put a picture that is none of the document.
    const ours = !same(d, folder) && same(d, folderBeside(folder)) ? isWave : belongs
    return (await readdir(d, { withFileTypes: true }).catch(() => [])).filter((e) => e.isFile() && ours(e.name)).map((e) => join(d, e.name))
  }))).flat()
  // Hardly any document names one of them, which is seen at one look instead of one for each image.
  const any = oneOf(unused.map(nameSought))
  const keep = (t: string) => { const mentions = mayMention(t, any); unused = unused.filter((p) => !mentions(basename(p))) }
  keep(text)
  for (const d of await drafts()) keep(d.content)
  const accept = (name: string) => isMarkdown(name) || MAY_SHOW_IMAGES.test(name)
  /** The text of a file, nothing for what is none or too long, and what went wrong for one that cannot be read. */
  const read = async (path: string): Promise<string | null | { path: string; why: unknown }> => {
    const info = await stat(path).catch(() => null)
    if (!info?.isFile() || info.size > 20_000_000) return null
    return readDoc(path).then((d) => d.content, () => readFile(path, 'utf8')).catch((why: unknown) => ({ path, why }))
  }
  /** Says what stood in the way, if something did. */
  const take = async (files: string[]): Promise<string | null> => {
    for (const t of await Promise.all(files.map(read))) {
      if (!unused.length) break
      // Pictures that only this file shows would be thrown away.
      if (t && typeof t !== 'string') return tr(`无法读取“${basename(t.path)}”，不能确认图片有没有用到：`, `"${basename(t.path)}" could not be read, so it is not clear which images are used: `) + reason(t.why)
      if (t) keep(t)
    }
    return null
  }
  let count = 0
  let batch: string[] = []
  // Several at a time, and also what is hidden: `.draft.md`, or a folder `.old`.
  if (unused.length) for await (const path of around(docPath, root, accept, true)) {
    if (++count >= ENOUGH) return { message: tr('这个文件夹里的文件太多，无法逐个确认图片有没有用到。', 'There are too many files in this folder to check whether the images are used.') }
    if (batch.push(path) < 32) continue
    const message = await take(batch)
    if (message) return { message }
    batch = []
    if (!unused.length) break
  }
  const message = unused.length ? await take(batch) : null
  return message ? { message } : { unused, folder: dir }
}

export async function arrangeImages({ docPath, copyTo, items }: Parameters<Bridge['arrangeImages']>[0], root: string | null): Promise<ImageMove[]> {
  const folder = targetFolder(docPath, copyTo)
  // In a folder shared by documents from anywhere, nobody can tell who else uses an image.
  if (!folder || isAbsolute(imageFolder(settings, copyTo, '') ?? '/')) return []
  const folders = foldersOf(docPath, copyTo)
  const files = items.flatMap((x) => {
    const path = localPath(x.src, docPath)
    return path && folders.some((d) => same(dirname(path), d)) && existsSync(path) ? [{ ...x, path }] : []
  })
  const place = (fixed: Set<string>) => {
    const own = new Set(files.map((f) => f.path.toLowerCase()).filter((p) => !fixed.has(p)))
    const last = new Map<string, number>()
    return files.map((f) => {
      const key = f.chapter.toLowerCase()
      let n = (last.get(key) ?? 0) + 1
      if (!fixed.has(f.path.toLowerCase())) {
        const at = () => join(dirname(f.path), imageName(f.chapter, n, f.original) + extname(f.path))
        // A name taken by a file that is not ours is passed over, never replaced.
        while (!own.has(at().toLowerCase()) && existsSync(at())) n++
        last.set(key, n)
        return { src: f.src, from: f.path, to: at() }
      }
      last.set(key, n)
      return { src: f.src, from: f.path, to: f.path }
    }).filter((m) => m.from !== m.to)
  }
  const paths = files.map((f) => f.path)
  if (!place(new Set()).length) return []
  // An image that keeps its name is asked about at every save, and the folder can be large.
  if (!place(await usedElsewhere(docPath, paths, root, true)).length) return []
  const moves = place(await usedElsewhere(docPath, paths, root))
  try { await moveFiles(moves) } catch { return [] }
  // The way to the folder stays as the author wrote it.
  return moves.map((m) => ({ from: m.src, to: bracketed(m.src.slice(0, m.src.search(/[^\\/]*$/)).replaceAll('\\', '/') + address(basename(m.to)).replace(/^<(.*)>$/, '$1')) }))
}

export async function unarrangeImages(docPath: string, moves: ImageMove[]): Promise<void> {
  const path = (src: string) => localPath(src.replace(/^<(.*)>$/, '$1'), docPath)!
  await moveFiles(moves.map((m) => ({ from: path(m.to), to: path(m.from) })))
}

export async function carryImages({ from, to, copyTo, items }: Parameters<Bridge['carryImages']>[0]): ReturnType<Bridge['carryImages']> {
  const folder = targetFolder(to, copyTo)
  const before = from && targetFolder(from, copyTo)
  const stays = !!from && same(dirname(from), dirname(to))
  /** Where a copy goes. Pictures in the folder of older versions, which many documents share, are found from beside it as they are. */
  const goal = (path: string): string | null => {
    if (!from || !before || !folder) return null
    const dir = dirname(path)
    if (same(dir, before)) return folder
    if (same(dir, folderBeside(before))) return folderBeside(folder)
    return !stays && foldersOf(from, copyTo).some((d) => same(d, dir)) ? isWave(path) ? folderBeside(folder) : folder : null
  }
  /** A file that two addresses lead to is copied once, also when both are at work at the same time. */
  const copies = new Map<string, Promise<string>>()
  const queues = new Map<string, Promise<unknown>>()
  const copyInto = (path: string, into: string): Promise<string> => {
    const key = `${path}\n${into}`.toLowerCase()
    let copy = copies.get(key)
    if (copy) return copy
    const wanted = join(into, basename(path))
    // Those of the same name wait for each other, in the order of the text, and get the names they would get one by one.
    copy = (queues.get(wanted.toLowerCase()) ?? Promise.resolve()).then(async () => {
      await mkdir(into, { recursive: true })
      let target = wanted
      // Saved there once before: the same picture need not lie there twice.
      while (!existsSync(target) || !await sameContent(target, path)) {
        target = await uniquePath(target)
        // Another one may have taken the name meanwhile.
        try { await copyFile(path, target, constants.COPYFILE_EXCL); break } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
      }
      return target
    })
    queues.set(wanted.toLowerCase(), copy.catch(() => {}))
    copies.set(key, copy)
    return copy
  }
  const out: Awaited<ReturnType<Bridge['carryImages']>>[number][] = []
  const carry = async ({ src, waits, place }: (typeof items)[number], i: number): Promise<void> => {
    const path = localPath(src, from)
    if (!path || !reachable(path) || !existsSync(path)) return
    const store = userDir('user-images')
    const kept = inside(path, store)
    const ext = extname(path)
    if (!from) {
      if (!folder || !(waits || kept)) return
      // Pasted pictures have only been given a name there; those of an imported document lie in a folder of their own, under the names they had.
      const original = same(dirname(path), store) ? '' : nameBefore(basename(path, ext), dirname(path), [place.chapter])
      const added = await addImage(folder, ext, settings.imageNaming === 'original' ? undefined : place, original, (p) => copyFile(path, p, constants.COPYFILE_EXCL))
      out[i] = { from: src, to: toSrc(added, to), ...(settings.imageNaming === 'original' ? {} : { original }) }
      return
    }
    const into = goal(path)
    if (into) {
      const target = await copyInto(path, into)
      out[i] = same(localPath(src, to) ?? '', target) ? { from: src, to: src, same: true } : { from: src, to: toSrc(target, to) }
    } else if (!stays && !isAbsolute(src) && !/^[a-z][a-z0-9+.-]*:/i.test(src)) {
      out[i] = { from: src, to: toSrc(path, to) }
    }
  }
  // Several at a time: most of a copy is waiting for the disk. Those that get a number by their place go one after the other.
  let next = 0
  await Promise.all(Array.from({ length: from ? AT_ONCE : 1 }, async () => {
    for (let i = next++; i < items.length; i = next++) await carry(items[i], i).catch(() => { /* one image that cannot be copied keeps its address */ })
  }))
  return out.filter(Boolean)
}

/**
 * Folders for pictures of other documents, where they are called after the document: one that has been renamed still leads to
 * the folder of its old name. `pattern` has `\0` for the name. Only those of which the document says the name.
 */
async function foldersOfOtherNames(dir: string, pattern: string, text: string): Promise<string[]> {
  const parts = pattern.split(/[\\/]/)
  const at = parts.findIndex((x) => x.includes('\0'))
  if (at < 0 || parts.slice(at + 1).some((x) => x.includes('\0'))) return []
  const [before, after] = [parts[at].slice(0, parts[at].indexOf('\0')), parts[at].slice(parts[at].lastIndexOf('\0') + 1)]
  const parent = join('.', ...parts.slice(0, at))
  const found = await readdir(resolve(dir, parent), { withFileTypes: true }).catch(() => [])
  const mentions = mayMention(text)
  return found.filter((x) => x.isDirectory() && mentions(x.name) && x.name.length > before.length + after.length && x.name.startsWith(before) && x.name.endsWith(after)).map((x) => join(parent, x.name, ...parts.slice(at + 1)))
}

/** What a document says in its file and, not saved yet, elsewhere, and the folder it names for its pictures. */
async function saidBy(docPath: string): Promise<{ text: string; copyTo: string | null }> {
  const saved = await readDoc(docPath).then((d) => d.content, () => '')
  // Pictures that came since the last save count as well, and those that were taken out until that is saved.
  const texts = [...(await drafts()).filter((d) => d.path && same(d.path, docPath)).map((d) => d.content), saved]
  const copyTo = /^typora-copy-images-to:[ \t]*(.+?)[ \t]*$/m.exec(/^\uFEFF?---\r?\n([^]*?)\r?\n---/.exec(texts[0])?.[1] ?? '')?.[1].replace(/^(["'])(.*)\1$/, '$2') ?? null
  return { text: texts.join('\n'), copyTo }
}

export type FileMove = ImageMove & { copy: boolean }
/** What belongs to a document in the folder with its name: all, unless there is another of that name, as with `a.md` and `a.txt`. */
async function ofNamed(docPath: string, folder: string, text: string): Promise<{ files: string[]; all: boolean }> {
  const files = await below(folder)
  const twin = (await readdir(dirname(docPath)).catch(() => [])).some((x) => isMarkdown(x) && !same(x, basename(docPath)) && same(stemOf(x), stemOf(docPath)))
  return { files: twin ? files.filter(leadsTo(text, dirname(docPath))) : files, all: !twin }
}
/** The files a document needs from its folders when it moves to `target`, and the first name already taken there. */
export async function imagesOf(docPath: string, target: string, root: string | null): Promise<{ moves: FileMove[]; taken: string | null }> {
  const { text, copyTo } = await saidBy(docPath)
  const setting = imageFolder(settings, copyTo, stemOf(docPath))
  const none = { moves: [], taken: null }
  if (!setting || isAbsolute(setting) || same(dirname(docPath), dirname(target))) return none
  const [mentions, leads] = [mentionCounter(text), leadsTo(text, dirname(docPath))]
  const files: ImageMove[] = []
  // That with its name goes along as it is.
  const [own, its] = [namedFolder(docPath, copyTo), namedFolder(target, copyTo)]
  if (own && its) for (const from of (await ofNamed(docPath, own, text)).files) files.push({ from, to: its + from.slice(own.length) })
  for (const folder of [...ownFolders(settings, copyTo, stemOf(docPath)), ...await otherNames(docPath, copyTo, text)]) {
    const [here, there] = [resolve(dirname(docPath), folder), resolve(dirname(target), folder)]
    if (same(here, there) || own && inside(here, own) || files.some((m) => same(dirname(m.from), here))) continue
    for (const f of await readdir(here).catch(() => [] as string[])) {
      const from = join(here, f)
      if (belongs(f) && (leads(from) || folder === setting && mentions(f))) files.push({ from, to: join(there, f) })
    }
  }
  if (!files.length) return none
  const shared = await usedElsewhere(docPath, files.map((m) => m.from), root)
  // Under both names they are from a move that was cut short.
  const taken = files.find((m) => existsSync(m.to) && !oneFile(m.from, m.to))
  return { moves: files.map((m) => ({ ...m, copy: shared.has(m.from.toLowerCase()) })), taken: taken ? basename(taken.to) : null }
}

/**
 * Brings a file to another place, where it replaces nothing. On the same disk it is given a second name and then loses the first:
 * nothing is copied, and whenever the app ends the whole file is there under one of the names or both. Only between disks, or
 * where a disk knows no second names, it is copied. One that another program holds keeps both names.
 */
async function moveFile(from: string, to: string, stay = false): Promise<void> {
  await link(from, to).catch((e: NodeJS.ErrnoException) => {
    // It may be there from a move that was cut short.
    if (e.code === 'EEXIST') { if (oneFile(from, to)) return; throw e }
    return copyFile(from, to, constants.COPYFILE_EXCL)
  })
  if (!stay) await unlink(from).catch(() => {})
}
/** Whether two names are one file. Where a disk gives files no numbers of their own, or knows no second names, the answer is no. */
function oneFile(a: string, b: string): boolean {
  try {
    const [x, y] = [statSync(a, { bigint: true }), statSync(b, { bigint: true })]
    return x.ino !== 0n && x.ino === y.ino && x.dev === y.dev && x.nlink > 1n && x.size === y.size
  } catch { return false }
}
/** As many as are under way at once. Node has four threads for files, and a disk that stops answering must not hold them all. */
const AT_ONCE = 3

/**
 * Resolves with those that are there now. Folders that are left empty go, except those in `keep`. With `stay` what is moved
 * keeps its old name as well, until `dropOld` takes that away, or `dropNew` the new one: a document must lead to files that
 * exist even if the app ends before its text is written.
 */
export async function moveAlong(moves: FileMove[], docPath: string, keep: string[] = [], stay = false): Promise<FileMove[]> {
  const work = async () => {
    for (const dir of new Set(moves.map((m) => dirname(m.to)))) await mkdir(dir, { recursive: true }).catch(() => {})
    const there = moves.map(() => false)
    let next = 0
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let i = next++; i < moves.length; i = next++) {
        const m = moves[i]
        there[i] = await (m.copy ? copyFile(m.from, m.to, constants.COPYFILE_EXCL) : moveFile(m.from, m.to, stay)).then(() => true, () => m.copy && oneFile(m.from, m.to))
      }
    }))
    const done = moves.filter((_, i) => there[i])
    if (!stay) for (const dir of new Set(done.filter((m) => !m.copy).map((m) => dirname(m.from)))) if (!keep.some((d) => same(d, dir))) await dropEmpty(dir, dirname(docPath))
    return done
  }
  return moves.length < MANY ? work() : unwatched(moves.flatMap((m) => [m.from, m.to]), work)
}

/** Everything that leads to these files names their new place. One that a program has written meanwhile stays in both. */
export async function dropOld(moves: FileMove[], docPath: string, keep: string[] = []): Promise<void> {
  const moved = moves.filter((m) => !m.copy)
  for (const m of moved) {
    const [old, now] = await Promise.all([m.from, m.to].map((p) => stat(p).catch(() => null)))
    // Disks differ in how exactly they keep times.
    if (old && now && old.size === now.size && Math.abs(old.mtimeMs - now.mtimeMs) <= 2000) await unlink(m.from).catch(() => {})
  }
  for (const dir of new Set(moved.map((m) => dirname(m.from)))) if (!keep.some((d) => same(d, dir))) await dropEmpty(dir, dirname(docPath))
}
/** The document could not be written, or did not move: they are only where they were. `docPath` is the one the new places belong to. */
export async function dropNew(moves: FileMove[], docPath: string): Promise<void> {
  // What is still where it was needs only lose its new name.
  const back = moves.filter((m) => !m.copy && !existsSync(m.from))
  for (const m of moves) if (!back.includes(m)) await unlink(m.to).catch(() => {})
  await moveAlong(back.map((m) => ({ from: m.to, to: m.from, copy: false })), docPath)
  for (const dir of new Set(moves.map((m) => dirname(m.to)))) await dropEmpty(dir, dirname(docPath))
}

const otherNames = async (docPath: string, copyTo: string | null, text: string): Promise<string[]> => {
  const pattern = imageFolder(settings, copyTo, '\0')
  return !pattern || isAbsolute(pattern) ? [] : (await Promise.all([...new Set([pattern, folderBeside(pattern)])].map((p) => foldersOfOtherNames(dirname(docPath), p, text)))).flat()
}

/** Takes back what `renameFolder` did. */
export async function renameBack({ from, to, files, whole }: FolderMove, docPath: string): Promise<void> {
  await (whole ? rename(to, from) : dropNew(files, docPath))
}
export interface FolderMove { from: string; to: string; files: FileMove[]; whole: boolean }
/** The folder called after a document that is about to be named `target`, or null if there is none or the new name is taken: then its files stay, and the document leads to them as before. */
export async function namedFolderOf(docPath: string, target: string, root: string | null): Promise<FolderMove | null> {
  if (!same(dirname(docPath), dirname(target)) || !isMarkdown(target)) return null
  const { text, copyTo } = await saidBy(docPath)
  const [from, to] = [namedFolder(docPath, copyTo), namedFolder(target, copyTo)]
  if (!from || !to || from === to || !existsSync(from) || existsSync(to) && !same(from, to)) return null
  const { files, all } = await ofNamed(docPath, from, text)
  const shared = await usedElsewhere(docPath, files, root)
  return { from, to, files: files.map((f) => ({ from: f, to: to + f.slice(from.length), copy: shared.has(f.toLowerCase()) })), whole: all && !shared.size }
}
/** Gives it the name of the document. What others use stays there for them, too, and of single files the old names until `dropOld`. Resolves with everything that has another path now. */
export async function renameFolder({ from, to, files, whole }: FolderMove, docPath: string): Promise<ImageMove[]> {
  if (whole && !await rename(from, to).then(() => true, () => false)) return []
  const done = whole ? files : await moveAlong(files, docPath, [], true)
  return [...(whole ? [{ from, to }] : []), ...done.map((m) => ({ from: m.from, to: m.to }))]
}

/** What `gatherImages` did last for a document, until `settleGathered` or `ungatherImages` when that has been written or could not be. */
const gathered = new Map<string, { moves: FileMove[]; keep: string[] }>()
/**
 * Brings what a document shows into the folder where its files go today, wherever it lies. `ask` is told how many there are, how
 * many of them others use too, and which come from folders that are not the document's own, with their names: a program may go on
 * writing there. It says whether they are moved, only copied, or neither.
 */
export async function gatherImages({ docPath, copyTo, items }: Parameters<Bridge['gatherImages']>[0], root: string | null, ask: (folder: string, all: number, copies: number, far: number, places: string[], waves: number) => Promise<'move' | 'copy' | null>): ReturnType<Bridge['gatherImages']> {
  const folder = targetFolder(docPath, copyTo)
  const [dir, goals] = [dirname(docPath), foldersOf(docPath, copyTo).slice(0, 2)]
  if (!folder || !goals.length) return { moves: [], message: tr('偏好设置里没有指定文档旁边的图片文件夹。', 'The preferences name no folder for images beside the document.') }
  const text = items.map((x) => x.src).join('\n')
  const sources = [OLD_FOLDER, ...await otherNames(docPath, copyTo, text)].map((d) => resolve(dir, d))
  const found = new Map<string, FileMove>()
  const taken = new Set<string>()
  const far = new Map<string, string>()
  for (const { src, fixed } of items) {
    const path = localPath(src, docPath)
    if (!path || !belongs(path) || !reachable(path) || found.has(path.toLowerCase()) || goals.some((d) => inside(path, d)) || !existsSync(path)) continue
    if (!sources.some((d) => same(d, dirname(path)))) far.set(path.toLowerCase(), dirname(path))
    const into = isWave(path) ? folderBeside(folder) : folder
    const at = (i: number) => join(into, stemOf(path) + (i ? `-${i}` : '') + extname(path))
    let i = 0
    while (taken.has(at(i).toLowerCase()) || existsSync(at(i)) && !oneFile(path, at(i))) i++
    taken.add(at(i).toLowerCase())
    found.set(path.toLowerCase(), { from: path, to: at(i), copy: fixed })
  }
  if (!found.size) return { moves: [], message: tr('这篇文档的图片都已经在自己的文件夹里了。', 'The images of this document are in its folder already.') }
  const shared = await usedElsewhere(docPath, [...found.values()].map((m) => m.from), root)
  let moves = [...found.values()].map((m) => ({ ...m, copy: m.copy || shared.has(m.from.toLowerCase()) }))
  const named = relative(dir, namedFolder(docPath, copyTo) ?? folder)
  const places = [...new Map([...far.values()].map((d) => [d.toLowerCase(), relative(dir, d).split(sep).join('/')])).values()]
  const way = await ask(named.split(sep).join('/'), moves.length, moves.filter((m) => m.copy).length, far.size, places, moves.filter((m) => isWave(m.from)).length)
  if (!way) return { moves: [] }
  if (way === 'copy') moves = moves.map((m) => ({ ...m, copy: true }))
  const done = await moveAlong(moves, docPath, [...far.values()], true)
  gathered.set(docPath.toLowerCase(), { moves: done, keep: [...far.values()] })
  const failed = moves.length - done.length
  return { moves: done.map((m) => ({ from: m.from, to: m.to })), ...(failed ? { message: tr(`有 ${failed} 个文件没能移动`, `${failed} files could not be moved`) } : {}) }
}
/** Resolves with where they are again. */
export async function ungatherImages(docPath: string): Promise<ImageMove[]> {
  const { moves = [] } = gathered.get(docPath.toLowerCase()) ?? {}
  gathered.delete(docPath.toLowerCase())
  await dropNew(moves, docPath)
  return moves.map((m) => ({ from: m.to, to: m.from }))
}
export async function settleGathered(docPath: string): Promise<void> {
  const found = gathered.get(docPath.toLowerCase())
  if (!found) return
  gathered.delete(docPath.toLowerCase())
  await dropOld(found.moves, docPath, found.keep)
}
