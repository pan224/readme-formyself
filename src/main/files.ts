import { shell } from 'electron'
import chardet from 'chardet'
import iconv from 'iconv-lite'
import { constants, type Dirent } from 'node:fs'
import { copyFile, cp, mkdir, open, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, sep } from 'node:path'
import type { DocFile, FileEntry, FileSummary, LineEnding, SearchHit, SearchOptions } from '../shared/types'
import { tr } from '../shared/i18n'
import { settings } from './store'

export const MD_EXT = ['.md', '.markdown', '.mdown', '.mkd', '.mkdn', '.mdwn', '.mdx', '.rmd', '.qmd', '.txt', '.text']
export const isMarkdown = (path: string) => MD_EXT.includes(extname(path).toLowerCase())
const SKIP_DIRS = new Set(['node_modules', '$RECYCLE.BIN', 'System Volume Information'])
const MAX_FILES = 5000

const startsWith = (buf: Buffer, ...bytes: number[]) => bytes.every((b, i) => buf[i] === b)
const bomOf = (buf: Buffer) => (startsWith(buf, 0xef, 0xbb, 0xbf) ? 'utf-8' : startsWith(buf, 0xff, 0xfe) ? 'utf-16le' : startsWith(buf, 0xfe, 0xff) ? 'utf-16be' : null)

function decode(buf: Buffer, forced?: string): { content: string; encoding: string; bom: boolean } {
  const marked = bomOf(buf)
  if (marked && (!forced || forced.toLowerCase() === marked)) return { content: iconv.decode(buf, marked), encoding: marked, bom: true }
  if (!forced) {
    try {
      return { content: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf-8', bom: false }
    } catch { /* not UTF-8: guess below */ }
  }
  const guess = forced ?? chardet.detect(buf) ?? 'gb18030'
  const encoding = iconv.encodingExists(guess) ? guess.toLowerCase() : 'gb18030'
  return { content: iconv.decode(buf, encoding), encoding, bom: false }
}

export async function readDoc(path: string, encoding?: string): Promise<DocFile> {
  const [buf, info] = await Promise.all([readFile(path), stat(path)])
  const d = decode(buf, encoding)
  const crlf = (d.content.match(/\r\n/g) ?? []).length
  const lf = (d.content.match(/(?<!\r)\n/g) ?? []).length
  return { path, ...d, lineEnding: !crlf && !lf ? settings.defaultLineEnding : crlf > lf ? 'crlf' : 'lf', mtime: info.mtimeMs }
}

export async function writeDoc(path: string, doc: { content: string; encoding: string; bom: boolean; lineEnding: LineEnding }): Promise<DocFile> {
  const text = doc.content.replace(/\r\n?/g, '\n').replace(/\n/g, doc.lineEnding === 'crlf' ? '\r\n' : '\n')
  let { encoding, bom } = doc
  let buf = iconv.encode(text, encoding, { addBOM: bom })
  if (!encoding.startsWith('utf') && iconv.decode(buf, encoding) !== text) {
    // The old encoding cannot represent what was typed (emoji in a GBK file, say).
    encoding = 'utf-8'
    bom = false
    buf = Buffer.from(text, 'utf8')
  }
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, buf, { flush: true })
  return { path, content: doc.content, encoding, bom, lineEnding: doc.lineEnding, mtime: (await stat(path)).mtimeMs }
}

const visible = (e: Dirent) => !e.name.startsWith('.') && !SKIP_DIRS.has(e.name)

/** One directory level; the tree loads children as folders are expanded. */
export async function readFolder(path: string): Promise<FileEntry[]> {
  const entries = (await readdir(path, { withFileTypes: true })).filter((e) => visible(e) && (e.isDirectory() || isMarkdown(e.name)))
  const out = await Promise.all(entries.map(async (e): Promise<FileEntry | null> => {
    const full = join(path, e.name)
    const s = await stat(full).catch(() => null)
    return s && { name: e.name, path: full, isDir: e.isDirectory(), mtime: s.mtimeMs, ctime: s.birthtimeMs }
  }))
  return out.filter((e) => e !== null)
}

async function* walk(root: string): AsyncGenerator<string> {
  const queue = [root]
  let count = 0
  while (queue.length) {
    const dir = queue.shift()!
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (!visible(e)) continue
      const full = join(dir, e.name)
      if (e.isDirectory()) queue.push(full)
      else if (isMarkdown(e.name)) {
        yield full
        if (++count >= MAX_FILES) return
      }
    }
  }
}

async function head(path: string, bytes: number): Promise<string> {
  const f = await open(path)
  try {
    const { buffer, bytesRead } = await f.read(Buffer.alloc(bytes), 0, bytes, 0)
    // The cut may split a character, so decode leniently here.
    return buffer.toString('utf8', 0, bytesRead)
  } finally { await f.close() }
}

export async function listFiles(root: string): Promise<FileSummary[]> {
  const out: FileSummary[] = []
  for await (const path of walk(root)) {
    try {
      const [s, text] = await Promise.all([stat(path), head(path, 600)])
      const excerpt = text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---/, '').replace(/^#{1,6}\s+|[*_`>~]|!?\[|\]\([^)]*\)?/gm, '').replace(/\s+/g, ' ').trim().slice(0, 120)
      out.push({ path, name: basename(path), dir: dirname(path), mtime: s.mtimeMs, ctime: s.birthtimeMs, excerpt })
    } catch { /* unreadable file: leave it out */ }
  }
  return out
}

export function searchPattern(o: SearchOptions): RegExp {
  let source = o.regexp ? o.query : o.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (o.wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`
  return new RegExp(source, o.caseSensitive ? 'gu' : 'giu')
}

export async function searchFolder(root: string, o: SearchOptions): Promise<SearchHit[]> {
  if (!o.query) return []
  let re: RegExp
  try { re = searchPattern(o) } catch { return [] }
  const hits: SearchHit[] = []
  for await (const path of walk(root)) {
    const info = await stat(path).catch(() => null)
    if (!info || info.size > 5_000_000) continue
    const buf = await readFile(path).catch(() => null)
    if (!buf) continue
    const lines = decode(buf).content.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      for (const m of lines[i].matchAll(re)) {
        if (!m[0]) break
        const from = Math.max(0, m.index - 40)
        hits.push({ path, line: i, text: lines[i].slice(from, m.index + m[0].length + 120), start: m.index - from, end: m.index - from + m[0].length })
        if (hits.length >= 2000) return hits
      }
    }
  }
  return hits
}

const exists = (p: string) => stat(p).then(() => true, () => false)

export async function uniquePath(path: string): Promise<string> {
  const ext = extname(path)
  const stem = path.slice(0, path.length - ext.length)
  let out = path
  for (let i = 1; await exists(out); i++) out = `${stem}-${i}${ext}`
  return out
}

type OpResult = { ok: boolean; path?: string; message?: string }

export async function fileOp(op: string, path: string, arg = ''): Promise<OpResult> {
  const badName = () => /[<>:"/\\|?*\x00-\x1f]/.test(arg) || /[. ]$/.test(arg) || !arg.trim()
  const taken = { ok: false, message: tr('同名文件已存在。', 'A file with that name already exists.') }
  try {
    switch (op) {
      case 'newFile': case 'newFolder': case 'rename': {
        if (badName()) return { ok: false, message: tr('文件名包含无效字符。', 'The name contains invalid characters.') }
        const target = join(op === 'rename' ? dirname(path) : path, arg)
        if (await exists(target) && target.toLowerCase() !== path.toLowerCase()) return taken
        if (op === 'newFile') await writeFile(target, '', { flag: 'wx' })
        else if (op === 'newFolder') await mkdir(target)
        else await rename(path, target)
        return { ok: true, path: target }
      }
      case 'move': {
        const target = join(arg, basename(path))
        if (target === path) return { ok: true, path }
        if ((arg + sep).startsWith(path + sep)) return { ok: false, message: tr('不能移动到自身内部。', 'Cannot move a folder into itself.') }
        if (await exists(target)) return taken
        await rename(path, target)
        return { ok: true, path: target }
      }
      case 'duplicate': {
        const target = await uniquePath(path)
        if ((await stat(path)).isDirectory()) await cp(path, target, { recursive: true })
        else await copyFile(path, target, constants.COPYFILE_EXCL)
        return { ok: true, path: target }
      }
      case 'trash':
        await shell.trashItem(path)
        return { ok: true }
      default:
        return { ok: false }
    }
  } catch (e) {
    return { ok: false, message: (e as Error).message }
  }
}
