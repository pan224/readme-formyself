import { dialog, net, shell } from 'electron'
import { exec } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants, existsSync } from 'node:fs'
import { copyFile, mkdir, open, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { serverOf } from './protocol'
import { saveState, settings, state, userDir } from './store'
import { draftsDone, pendingDrafts, reachable } from './windows'
import { isMarkdown, readDoc, reason, uniquePath, walk } from './files'
import { imageFolder, imageName, leadsTo, mayMention, mentionCounter } from '../shared/image-names'
import { tr } from '../shared/i18n'
import type { Bridge, ImageMove, ImagePlace } from '../shared/types'

type Result = Awaited<ReturnType<Bridge['importImage']>>
export const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif', 'apng', 'tif', 'tiff']
/** What lies in the folder of the pictures because a document names it. */
const belongs = (name: string) => [...IMAGE_EXT, 'vcd', 'ila'].includes(extname(name).slice(1).toLowerCase())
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

/** Target folder for the current insert setting, or null to leave the file where it is. */
function targetFolder(docPath: string | null, copyTo: string | null): string | null {
  const folder = imageFolder(settings, copyTo, docPath ? basename(docPath, extname(docPath)) : 'untitled')
  if (!folder) return null
  const path = isAbsolute(folder) ? normalize(folder) : docPath ? resolve(dirname(docPath), folder) : null
  return path && !leadsAway(path, copyTo) ? path : null
}
/** A document may not send pictures to another computer. In the settings it is the user who names the folder. */
const leadsAway = (path: string, copyTo: string | null): boolean => !!copyTo && !reachable(path)

/** Writes a new file into `dir` through `put`, which must refuse to replace one. Returns its path. */
async function addImage(dir: string, ext: string, place: ImagePlace | undefined, original: string, put: (path: string) => Promise<void>): Promise<string> {
  await mkdir(dir, { recursive: true })
  for (let i = 0; ; i++) {
    const name = place ? imageName(place.chapter, place.n + i, original) : `${original || 'image-' + stamp()}${i ? '-' + i : ''}`
    const path = join(dir, name + ext)
    try { await put(path); return path } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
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
 * Puts a copy of the file that something in a document was made from into the folder of its pictures, or one called as in the
 * settings if pictures go nowhere, and gives its path as the document names it. What is there already is not put there twice.
 */
export async function keepBeside(docPath: string, copyTo: string | null, source: string, name = basename(source)): Promise<string> {
  const own = settings.imageFolder.trim()
  const folder = targetFolder(docPath, copyTo) ?? resolve(dirname(docPath), !own || isAbsolute(own) ? 'image_md' : own.replaceAll('${filename}', basename(docPath, extname(docPath))))
  const named = (path: string) => { const rel = relative(dirname(docPath), path); return (isAbsolute(rel) ? path : rel).split(sep).join('/') }
  if (same(dirname(source), folder)) return named(source)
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
    const added = async (ext: string, original: string, put: (path: string) => Promise<void>): Promise<Result> =>
      ({ ok: true, src: toSrc(await addImage(folder!, ext, place, original, put), docPath), ...(place ? { original } : {}) })
    if (req.data) {
      const ext = '.' + (/image\/([a-z]+)/.exec(req.mime ?? '')?.[1] ?? 'png').replace('jpeg', 'jpg')
      const put = (path: string) => writeFile(path, Buffer.from(req.data!), { flag: 'wx' })
      if (folder && !upload) return await added(ext, '', put)
      const path = await addImage(userDir('user-images'), ext, undefined, '', put)
      return upload ? { ok: true, src: await uploadImage(path) } : { ok: true, src: toSrc(path, docPath), ...(waits ? { waits } : {}) }
    }
    const source = req.source!
    if (isRemote(source)) {
      if (!folder || !(settings.imageActionForRemote || req.copyTo)) return { ok: true, src: source }
      const { data, ext } = await download(source)
      let original = basename(new URL(source).pathname, ext)
      try { original = decodeURIComponent(original) } catch { /* keep the literal text */ }
      return await added(ext, original.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_'), (path) => writeFile(path, data, { flag: 'wx' }))
    }
    if (upload && settings.imageActionForLocal) return { ok: true, src: await uploadImage(source) }
    const applies = settings.imageActionForLocal || !!req.copyTo
    if (!folder || !applies || dirname(source).toLowerCase() === folder.toLowerCase()) return { ok: true, src: toSrc(source, docPath), ...(waits && applies ? { waits } : {}) }
    const ext = extname(source)
    return await added(ext, basename(source, ext), (path) => copyFile(source, path, constants.COPYFILE_EXCL))
  } catch (e) { return fail(e) }
}

/** `path` is the file that the page shows for this address, if it is a local one. */
export async function imageFileOp(op: string, src: string, path: string | null, docPath: string | null): Promise<Result> {
  try {
    if (path && !reachable(path)) return { ok: false, message: NOT_REACHABLE() }
    if (op === 'copyTo' || op === 'moveTo') {
      const name = path ? basename(path) : `image-${stamp()}${extname(new URL(src).pathname) || '.png'}`
      const r = await dialog.showSaveDialog({ defaultPath: join(docPath ? dirname(docPath) : '', name) })
      if (r.canceled || !r.filePath) return { ok: false }
      if (!path) await writeFile(r.filePath, (await download(src)).data)
      else if (op === 'copyTo') await copyFile(path, r.filePath)
      else await rename(path, r.filePath).catch(async () => { await copyFile(path, r.filePath!); await shell.trashItem(path) })
      return { ok: true, src: toSrc(r.filePath, docPath) }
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

/** Moves files all at once or not at all. Targets may be names that other files of the list give up. */
async function moveFiles(moves: ImageMove[]): Promise<void> {
  const done: ImageMove[] = []
  const step = async (from: string, to: string) => {
    if (existsSync(to) && !same(from, to)) throw new Error(tr('文件已存在：', 'The file exists: ') + to)
    await rename(from, to)
    done.push({ from, to })
  }
  const parked = moves.filter((m) => moves.some((x) => x !== m && same(x.from, m.to))).map((m) => ({ ...m, temp: join(dirname(m.from), `~${randomUUID()}${extname(m.from)}`) }))
  try {
    for (const m of parked) await step(m.from, m.temp)
    for (const m of moves) if (!parked.some((x) => x.from === m.from)) await step(m.from, m.to)
    for (const m of parked) await step(m.temp, m.to)
  } catch (e) {
    for (const m of done.reverse()) await rename(m.to, m.from).catch(() => {})
    throw e
  }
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
  const leading = (text: string, path: string, asked: string[]) => {
    const [leads, mentions] = [leadsTo(text, dirname(path)), mentionCounter(text)]
    // Beside the document, the name alone will do.
    return asked.filter((p) => leads(p) || same(dirname(path), dirname(docPath)) && mentions(basename(p)))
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
    const asked = new Set([...paths, ...(known && known.asked.size < 5000 ? known.asked : [])])
    const yes = leading(text, path, [...asked])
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
  if (!folder || !inside(folder, dirname(docPath)) || same(folder, dirname(docPath))) return { message: tr('图片不在文档旁边单独的文件夹里，无法判断哪些没有用到。', 'The images are not in a folder of their own beside the document, so it is not clear which are unused.') }
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
  let unused = entries.filter((e) => e.isFile() && belongs(e.name)).map((e) => join(folder, e.name))
  const keep = (t: string) => { const mentions = mayMention(t); unused = unused.filter((p) => !mentions(basename(p))) }
  keep(text)
  for (const d of await drafts()) keep(d.content)
  const accept = (name: string) => isMarkdown(name) || MAY_SHOW_IMAGES.test(name)
  let count = 0
  // Also what is hidden: `.draft.md`, or a folder `.old`.
  if (unused.length) for await (const path of around(docPath, root, accept, true)) {
    if (++count >= ENOUGH) return { message: tr('这个文件夹里的文件太多，无法逐个确认图片有没有用到。', 'There are too many files in this folder to check whether the images are used.') }
    const info = await stat(path).catch(() => null)
    if (!info?.isFile() || info.size > 20_000_000) continue
    try { keep(await readDoc(path).then((d) => d.content, () => readFile(path, 'utf8'))) } catch (e) {
      // Pictures that only this file shows would be thrown away.
      return { message: tr(`无法读取“${basename(path)}”，不能确认图片有没有用到：`, `"${basename(path)}" could not be read, so it is not clear which images are used: `) + reason(e) }
    }
    if (!unused.length) break
  }
  return { unused, folder }
}

export async function arrangeImages({ docPath, copyTo, items }: Parameters<Bridge['arrangeImages']>[0], root: string | null): Promise<ImageMove[]> {
  const folder = targetFolder(docPath, copyTo)
  // In a folder shared by documents from anywhere, nobody can tell who else uses an image.
  if (!folder || isAbsolute(imageFolder(settings, copyTo, '') ?? '/')) return []
  const files = items.flatMap((x) => {
    const path = localPath(x.src, docPath)
    return path && same(dirname(path), folder) && existsSync(path) ? [{ ...x, path }] : []
  })
  const place = (fixed: Set<string>) => {
    const own = new Set(files.map((f) => f.path.toLowerCase()).filter((p) => !fixed.has(p)))
    const last = new Map<string, number>()
    return files.map((f) => {
      const key = f.chapter.toLowerCase()
      let n = (last.get(key) ?? 0) + 1
      if (!fixed.has(f.path.toLowerCase())) {
        const at = () => join(folder, imageName(f.chapter, n, f.original) + extname(f.path))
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

export async function carryImages({ from, to, copyTo, items }: Parameters<Bridge['carryImages']>[0]): Promise<(ImageMove & { original?: string })[]> {
  const folder = targetFolder(to, copyTo)
  const before = from && targetFolder(from, copyTo)
  const out: (ImageMove & { original?: string })[] = []
  for (const { src, waits, place } of items) {
    try {
      const path = localPath(src, from)
      if (!path || !reachable(path) || !existsSync(path)) continue
      const store = userDir('user-images')
      const kept = inside(path, store)
      const ext = extname(path)
      if (!from) {
        if (!folder || !(waits || kept)) continue
        // Pasted pictures have only been given a name there; those of an imported document lie in a folder of their own, under the names they had.
        const original = same(dirname(path), store) ? '' : basename(path, ext)
        const added = await addImage(folder, ext, settings.imageNaming === 'original' ? undefined : place, original, (p) => copyFile(path, p, constants.COPYFILE_EXCL))
        out.push({ from: src, to: toSrc(added, to), ...(settings.imageNaming === 'original' ? {} : { original }) })
      } else if (folder && before && same(dirname(path), before)) {
        await mkdir(folder, { recursive: true })
        let target = join(folder, basename(path))
        // Saved there once before: the same picture need not lie there twice.
        if (!existsSync(target) || !await sameContent(target, path)) {
          target = await uniquePath(target)
          await copyFile(path, target, constants.COPYFILE_EXCL)
        }
        if (!same(localPath(src, to) ?? '', target)) out.push({ from: src, to: toSrc(target, to) })
      } else if (!isAbsolute(src) && !/^[a-z][a-z0-9+.-]*:/i.test(src)) {
        out.push({ from: src, to: toSrc(path, to) })
      }
    } catch { /* one image that cannot be copied keeps its address */ }
  }
  return out
}

/** Folders for pictures of other documents, where they are called after the document: one that has been renamed still leads to the folder of its old name. `pattern` has `\0` for the name. */
async function foldersOfOtherNames(dir: string, pattern: string): Promise<string[]> {
  const parts = pattern.split(/[\\/]/)
  const at = parts.findIndex((x) => x.includes('\0'))
  if (at < 0 || parts.slice(at + 1).some((x) => x.includes('\0'))) return []
  const [before, after] = [parts[at].slice(0, parts[at].indexOf('\0')), parts[at].slice(parts[at].lastIndexOf('\0') + 1)]
  const parent = join('.', ...parts.slice(0, at))
  const found = await readdir(resolve(dir, parent), { withFileTypes: true }).catch(() => [])
  return found.filter((x) => x.isDirectory() && x.name.length > before.length + after.length && x.name.startsWith(before) && x.name.endsWith(after)).map((x) => join(parent, x.name, ...parts.slice(at + 1)))
}

/** The files a document needs from its image folder when it moves to `target`, and the first name already taken there. */
export async function imagesOf(docPath: string, target: string, root: string | null): Promise<{ moves: (ImageMove & { copy: boolean })[]; taken: string | null }> {
  const saved = await readDoc(docPath).then((d) => d.content, () => '')
  // Pictures that came since the last save go along as well, and those that were taken out until that is saved.
  const texts = [...(await drafts()).filter((d) => d.path && same(d.path, docPath)).map((d) => d.content), saved]
  const copyTo = /^typora-copy-images-to:[ \t]*(.+?)[ \t]*$/m.exec(/^\uFEFF?---\r?\n([^]*?)\r?\n---/.exec(texts[0])?.[1] ?? '')?.[1].replace(/^(["'])(.*)\1$/, '$2') ?? null
  const setting = imageFolder(settings, copyTo, basename(docPath, extname(docPath)))
  const none = { moves: [], taken: null }
  if (!setting || isAbsolute(setting) || same(dirname(docPath), dirname(target))) return none
  const text = texts.join('\n')
  const [mentions, leads] = [mentionCounter(text), leadsTo(text, dirname(docPath))]
  const files: ImageMove[] = []
  for (const folder of [setting, ...await foldersOfOtherNames(dirname(docPath), imageFolder(settings, copyTo, '\0')!)]) {
    const [here, there] = [resolve(dirname(docPath), folder), resolve(dirname(target), folder)]
    if (same(here, there) || files.some((m) => same(dirname(m.from), here))) continue
    for (const f of await readdir(here).catch(() => [] as string[])) {
      const from = join(here, f)
      if (belongs(f) && (folder === setting ? mentions(f) : leads(from))) files.push({ from, to: join(there, f) })
    }
  }
  if (!files.length) return none
  const shared = await usedElsewhere(docPath, files.map((m) => m.from), root)
  const taken = files.find((m) => existsSync(m.to))
  return { moves: files.map((m) => ({ ...m, copy: shared.has(m.from.toLowerCase()) })), taken: taken ? basename(taken.to) : null }
}

export async function moveAlong(moves: (ImageMove & { copy: boolean })[]): Promise<void> {
  for (const m of moves) {
    await mkdir(dirname(m.to), { recursive: true })
    await copyFile(m.from, m.to, constants.COPYFILE_EXCL).then(() => (m.copy ? undefined : unlink(m.from))).catch(() => {})
  }
}
