import { dialog, net, shell } from 'electron'
import { exec } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { serverOf } from './protocol'
import { saveState, settings, state, userDir } from './store'
import { reachable } from './windows'
import { uniquePath } from './files'
import { tr } from '../shared/i18n'

type Result = { ok: boolean; src?: string; message?: string }
export const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif', 'apng', 'tif', 'tiff']
const isRemote = (s: string) => /^https?:/i.test(s)
const fail = (e: unknown): Result => ({ ok: false, message: e instanceof Error ? e.message : String(e) })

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
  src = src.split(sep).join('/')
  if (settings.imageEscapeUrl) return encodeURI(src).replace(/[()#?]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  return /[\s()]/.test(src) ? `<${src}>` : src
}

/** Resolves an image `src` from a document to a local path, or null for remote and data URLs. */
export function localPath(src: string, docPath: string | null): string | null {
  if (/^file:/i.test(src)) { try { return fileURLToPath(src) } catch { return null } }
  if (/^[a-z][a-z0-9+.-]+:/i.test(src)) return null
  let p = src
  try { p = decodeURI(src).replace(/%23/g, '#').replace(/%3F/gi, '?') } catch { /* keep the literal text */ }
  if (isAbsolute(p) && /^[a-z]:|^\\\\/i.test(p)) return normalize(p)
  return docPath ? resolve(dirname(docPath), p) : null
}

async function download(url: string): Promise<{ data: Buffer; ext: string }> {
  const r = await net.fetch(url)
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  const type = r.headers.get('content-type') ?? ''
  const ext = extname(new URL(url).pathname) || '.' + (/image\/([a-z]+)/.exec(type)?.[1] ?? 'png').replace('jpeg', 'jpg')
  return { data: Buffer.from(await r.arrayBuffer()), ext }
}

/** Target folder for the current insert setting, or null to leave the file where it is. */
function targetFolder(docPath: string | null, copyTo: string | null): string | null {
  const action = settings.imageInsertAction
  const folder = copyTo ?? (action === 'copyToFolder' ? settings.imageFolder
    : action === 'copyToAssets' ? './assets'
      : action === 'copyToNamedAssets' ? './${filename}.assets' : null)
  if (!folder) return null
  const name = docPath ? basename(docPath, extname(docPath)) : 'untitled'
  const expanded = folder.replaceAll('${filename}', name)
  if (isAbsolute(expanded)) return expanded
  return docPath ? resolve(dirname(docPath), expanded) : null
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

const NOT_REACHABLE = () => tr('这张图片在网络上的另一台电脑上，出于安全考虑没有读取。', 'This image is on another computer on the network and was not read, for safety.')

/** `inserted` marks a file the user chose or dropped, as opposed to one that a document refers to. */
export async function importImage(req: { source?: string; data?: ArrayBuffer; mime?: string; docPath: string | null; copyTo: string | null; inserted?: boolean }): Promise<Result> {
  try {
    const { docPath } = req
    const server = serverOf(req.source ?? null)
    if (server && !reachable(req.source!)) {
      if (!req.inserted) return { ok: false, message: NOT_REACHABLE() }
      saveState({ trustedServers: [...state.trustedServers, server] })
    }
    if (req.copyTo === '@upload') return { ok: true, src: await uploadImage(req.source!) }
    const folder = targetFolder(docPath, req.copyTo)
    if (req.data) {
      const ext = '.' + (/image\/([a-z]+)/.exec(req.mime ?? '')?.[1] ?? 'png').replace('jpeg', 'jpg')
      const dir = folder ?? userDir('user-images')
      await mkdir(dir, { recursive: true })
      const path = await uniquePath(join(dir, `image-${stamp()}${ext}`))
      await writeFile(path, Buffer.from(req.data))
      if (settings.imageInsertAction === 'upload' && !req.copyTo) return { ok: true, src: await uploadImage(path) }
      return { ok: true, src: toSrc(path, docPath) }
    }
    const source = req.source!
    if (isRemote(source)) {
      if (!folder || !(settings.imageActionForRemote || req.copyTo)) return { ok: true, src: source }
      const { data, ext } = await download(source)
      await mkdir(folder, { recursive: true })
      const path = await uniquePath(join(folder, `image-${stamp()}${ext}`))
      await writeFile(path, data)
      return { ok: true, src: toSrc(path, docPath) }
    }
    if (settings.imageInsertAction === 'upload' && settings.imageActionForLocal && !req.copyTo) return { ok: true, src: await uploadImage(source) }
    if (!folder || !(settings.imageActionForLocal || req.copyTo) || dirname(source).toLowerCase() === folder.toLowerCase()) return { ok: true, src: toSrc(source, docPath) }
    await mkdir(folder, { recursive: true })
    const path = await uniquePath(join(folder, basename(source)))
    await copyFile(source, path)
    return { ok: true, src: toSrc(path, docPath) }
  } catch (e) { return fail(e) }
}

export async function imageFileOp(op: string, src: string, docPath: string | null): Promise<Result> {
  try {
    const path = localPath(src, docPath)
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

