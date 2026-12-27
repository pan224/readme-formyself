import { app, shell } from 'electron'
import chardet from 'chardet'
import iconv from 'iconv-lite'
import { constants, type Dirent, type Stats } from 'node:fs'
import { copyFile, cp, mkdir, open, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, parse, sep } from 'node:path'
import type { DocFile, FileEntry, FileSummary, LineEnding, SearchHit, SearchOptions, SearchResult } from '../shared/types'
import { bytesOf, textOf } from '../shared/bytes'
import { tr } from '../shared/i18n'
import { settings } from './store'

export const MD_EXT = ['.md', '.markdown', '.mdown', '.mkd', '.mkdn', '.mdwn', '.mdx', '.rmd', '.qmd', '.txt', '.text']
export const isMarkdown = (path: string) => MD_EXT.includes(extname(path).toLowerCase())
const SKIP_DIRS = new Set(['node_modules', '$RECYCLE.BIN', 'System Volume Information'])
const MAX_FILES = 5000

/** What went wrong with a file, in words. */
export function reason(e: unknown): string {
  const { code = '', message } = e as NodeJS.ErrnoException
  const denied = () => tr('没有权限，或者文件是只读的。', 'Access was denied, or the file is read-only.')
  const known: Record<string, () => string> = {
    EPERM: denied, EACCES: denied,
    EBUSY: () => tr('文件正被其他程序使用，请先在那个程序里关闭它。', 'Another program is using the file. Close it there first.'),
    ENOSPC: () => tr('磁盘空间不足。', 'The disk is full.'),
    ENOENT: () => tr('找不到这个文件或文件夹。', 'The file or folder does not exist.')
  }
  return Object.hasOwn(known, code) ? known[code]() : message
}

type Answer = Stats | null | undefined
/** Drives and servers that did not answer: the call that is still waiting, or until when they are left alone. */
const silent = new Map<string, { pending: Promise<Answer> | null; until: number }>()
const asked = new Map<string, Promise<unknown>>()
/** Windows has no name for the error when a computer cannot be reached, while a file that is not there is an answer. */
const ask = (path: string): Promise<Answer> => stat(path).catch((e: NodeJS.ErrnoException) => (/^(?:UNKNOWN|ETIMEDOUT|EHOST|ENET|ECONN)/.test(e.code ?? '') ? undefined : null))
const inTime = <T>(p: Promise<T>, ms: number): Promise<boolean> => {
  let timer: NodeJS.Timeout
  return Promise.race([p.then(() => true), new Promise<boolean>((r) => { timer = setTimeout(r, Math.max(0, ms), false) })]).finally(() => clearTimeout(timer))
}
/**
 * What is at a path: null if nothing, undefined if its drive or server does not answer. Windows waits a minute and more
 * for one that is switched off. Asked with `existsSync`, the whole app would stand still meanwhile, and with some calls
 * at once all file operations, because Node has only a few threads for them. So there is one at a time for each.
 */
export function look(path: string, patience = 1500): Promise<Answer> {
  const root = parse(path).root.toLowerCase()
  const began = Date.now()
  const mine = (asked.get(root) ?? Promise.resolve()).then(async () => {
    const before = silent.get(root)
    if (before?.pending && (!await inTime(before.pending, patience - (Date.now() - began)) || await before.pending === undefined)) return undefined
    // Whoever has time may ask once more: it may have been switched on by now.
    if (patience <= 1500 && (silent.get(root)?.until ?? 0) > Date.now()) return undefined
    const pending = ask(path)
    const note = (a: Answer) => { if (a === undefined) silent.set(root, { pending: null, until: Date.now() + 30_000 }); else silent.delete(root) }
    // Those before it may have taken all of its time, although each had its answer.
    if (await inTime(pending, Math.max(1500, patience - (Date.now() - began)))) { note(await pending); return pending }
    silent.set(root, { pending, until: Infinity })
    void pending.then(note)
    return undefined
  })
  asked.set(root, mine)
  return mine
}
/** The same for a file that somebody has asked for: a disk that sleeps needs some seconds before it answers. */
export const lookFor = (path: string, most = 12_000): Promise<Answer> => look(path, Math.min(most, /^[\\/]{2}/.test(path) ? 5000 : 12_000))
/** Whether some call is still waiting for an answer. Node does not end before it has come, which can take minutes. */
export const isWaiting = (): boolean => [...silent.values()].some((x) => x.pending)
export const noAnswer = (): string => tr('它所在的电脑或驱动器没有回应。', 'The computer or drive it is on does not answer.')

const startsWith = (buf: Buffer, ...bytes: number[]) => bytes.every((b, i) => buf[i] === b)
const bomOf = (buf: Buffer) => (startsWith(buf, 0xef, 0xbb, 0xbf) ? 'utf-8' : startsWith(buf, 0xff, 0xfe) ? 'utf-16le' : startsWith(buf, 0xfe, 0xff) ? 'utf-16be' : null)

/** What a file that is not UTF-8 most likely is, by the language of the system. A strict decoder tells whether it fits. */
const LEGACY: [RegExp, string][] = [[/^zh-(?:tw|hk|mo|hant)/i, 'big5'], [/^zh/i, 'gb18030'], [/^ja/i, 'shift_jis'], [/^ko/i, 'euc-kr']]
function legacy(): string | undefined {
  for (const language of [app.getSystemLocale(), settings.language]) for (const [re, encoding] of LEGACY) if (re.test(language)) return encoding
  return undefined
}
const strict = (buf: Buffer, encoding: string, partial = false): string | null => {
  try { return new TextDecoder(encoding, { fatal: true }).decode(buf, { stream: partial }) } catch { return null }
}

/** `partial` allows the text to end in the middle of a character. */
export function decode(buf: Buffer, forced?: string, partial = false): { content: string; encoding: string; bom: boolean } {
  const marked = bomOf(buf)
  if (marked && (!forced || forced.toLowerCase() === marked)) return { content: marked === 'utf-8' ? textOf(buf.subarray(3)) : iconv.decode(buf, marked), encoding: marked, bom: true }
  if (!forced) {
    const text = strict(buf, 'utf-8', partial)
    if (text !== null) return { content: text, encoding: 'utf-8', bom: false }
    // A few damaged bytes do not make it another encoding.
    const loose = new TextDecoder('utf-8').decode(buf)
    const bad = loose.match(/\uFFFD/g)?.length ?? 0
    if (bad * 10 < (loose.match(/[^\x00-\x7f\uFFFD]/g)?.length ?? 0)) return { content: textOf(buf), encoding: 'utf-8', bom: false }
    const local = legacy()
    const localText = local ? strict(buf, local, partial) : null
    if (localText !== null) return { content: localText, encoding: local!, bom: false }
  }
  const guess = forced ?? chardet.detect(buf) ?? 'gb18030'
  const encoding = iconv.encodingExists(guess) ? guess.toLowerCase() : 'gb18030'
  return { content: encoding === 'utf-8' ? textOf(buf) : iconv.decode(buf, encoding), encoding, bom: false }
}

export async function readDoc(path: string, encoding?: string): Promise<DocFile> {
  // The time comes first: of a file that is written meanwhile, it must not be taken for that of the new text.
  const { mtimeMs: mtime } = await stat(path)
  return docFrom(path, await readFile(path), mtime, encoding)
}
export function docFrom(path: string, buf: Buffer, mtime: number, encoding?: string): DocFile {
  if (!encoding && !bomOf(buf) && buf.subarray(0, 8000).includes(0) && !/^utf-16/i.test(chardet.detect(buf) ?? '')) throw new Error(tr('这不是文本文件。', 'This is not a text file.'))
  const d = decode(buf, encoding)
  const crlf = (d.content.match(/\r\n/g) ?? []).length
  const lf = (d.content.match(/(?<!\r)\n/g) ?? []).length
  return { path, ...d, lineEnding: !crlf && !lf ? settings.defaultLineEnding : crlf > lf ? 'crlf' : 'lf', mtime }
}

/** Whether the text of a file gives its bytes again. */
export async function readsBack(path: string, { content, encoding, bom }: DocFile): Promise<boolean> {
  return (encoding === 'utf-8' ? bytesOf(content, bom) : iconv.encode(content, encoding, { addBOM: bom })).equals(await readFile(path))
}

export async function writeDoc(path: string, doc: { content: string; encoding: string; bom: boolean; lineEnding: LineEnding }): Promise<DocFile> {
  const text = doc.content.replace(/\r\n?/g, '\n').replace(/\n/g, doc.lineEnding === 'crlf' ? '\r\n' : '\n')
  return { path, content: doc.content, lineEnding: doc.lineEnding, ...await writeText(path, text, doc.encoding, doc.bom) }
}
/** Writes a text as it is, with whatever ends its lines. */
export async function writeText(path: string, text: string, encoding: string, bom: boolean): Promise<{ encoding: string; bom: boolean; mtime: number }> {
  let buf = encoding === 'utf-8' && !text.isWellFormed() ? bytesOf(text, bom) : iconv.encode(text, encoding, { addBOM: bom })
  if (!encoding.startsWith('utf') && iconv.decode(buf, encoding) !== text) {
    // The old encoding cannot represent what was typed (emoji in a GBK file, say).
    encoding = 'utf-8'
    bom = false
    buf = Buffer.from(text, 'utf8')
  }
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, buf, { flush: true }).catch(async (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EPERM') throw e
    // Windows does not let a hidden file be created anew, only written to.
    const f = await open(path, 'r+')
    try { await f.truncate(0); await f.write(buf, 0, buf.length, 0); await f.sync() } finally { await f.close() }
  })
  return { encoding, bom, mtime: (await stat(path)).mtimeMs }
}

const visible = (e: Dirent) => !e.name.startsWith('.') && !SKIP_DIRS.has(e.name)

/** One directory level; the tree loads children as folders are expanded. */
export async function readFolder(path: string): Promise<FileEntry[]> {
  const entries = (await readdir(path, { withFileTypes: true })).filter((e) => visible(e) && (!e.isFile() || isMarkdown(e.name)))
  const out = await Promise.all(entries.map(async (e): Promise<FileEntry | null> => {
    const full = join(path, e.name)
    // Follows links, which are neither file nor folder in the listing.
    const s = await stat(full).catch(() => null)
    return s && (s.isDirectory() || isMarkdown(e.name)) ? { name: e.name, path: full, isDir: s.isDirectory(), mtime: s.mtimeMs, ctime: s.birthtimeMs } : null
  }))
  return out.filter((e) => e !== null)
}

/** What version control keeps for itself. */
const REPOSITORY = new Set(['.git', '.svn', '.hg'])
/** The documents in a folder and all folders in it; with `accept`, other files too, and with `hidden` those whose names begin with a dot. Ends after `max` of them. */
export async function* walk(root: string, accept = isMarkdown, max = MAX_FILES, hidden = false): AsyncGenerator<string> {
  const queue = [root]
  /** Real paths of the folders reached through links: a link may lead back to a folder above it. */
  const linked = new Set([await realpath(root).catch(() => root)])
  let count = 0
  while (queue.length) {
    // Several at a time: a project can hold thousands of folders.
    const dirs = queue.splice(0, 32)
    const levels = await Promise.all(dirs.map((dir) => readdir(dir, { withFileTypes: true }).catch(() => [])))
    for (const [i, dir] of dirs.entries()) for (const e of levels[i]) {
      if (hidden ? REPOSITORY.has(e.name) || SKIP_DIRS.has(e.name) : !visible(e)) continue
      const full = join(dir, e.name)
      if (e.isSymbolicLink()) {
        const target = await realpath(full).catch(() => null)
        if (target && [...linked].every((l) => !(l + sep).startsWith(target + sep) && !(target + sep).startsWith(l + sep)) && (await stat(target)).isDirectory()) { linked.add(target); queue.push(full); continue }
      }
      if (e.isDirectory()) queue.push(full)
      else if (accept(e.name)) {
        yield full
        if (++count >= max) return
      }
    }
  }
}

/** Whether a change reported by a folder watcher can show in the sidebar. Builds and version control write all the time. */
export async function showsInSidebar(root: string, name: string, renamed: boolean): Promise<boolean> {
  if (name.split(sep).some((x) => x.startsWith('.') || SKIP_DIRS.has(x))) return false
  if (isMarkdown(name)) return true
  if (!renamed) return false
  const info = await stat(join(root, name)).catch(() => null)
  // Of something that is gone only the name tells what it was. Folders have no extension, but may be called `2024.12`.
  return info ? info.isDirectory() : !/\.[a-z]\w*$/i.test(name)
}

async function head(path: string, bytes: number): Promise<string> {
  const f = await open(path)
  try {
    const { buffer, bytesRead } = await f.read(Buffer.alloc(bytes), 0, bytes, 0)
    return decode(buffer.subarray(0, bytesRead), undefined, true).content
  } finally { await f.close() }
}

/** The beginning of a text as one reads it, without most signs. */
export const excerptOf = (text: string): string => text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---/, '')
  .replace(/^(\s*(?:[-*+]|\d+[.)])\s+)\[[ xX]\]\s/gm, '$1').replace(/^\[toc\]\s*$/gim, '').replace(/\[\^[^\]\s]+\]:?/g, '')
  .replace(/!?\[([^[\]]*)\](?:\([^)]*\)|\[[^\]]*\])/g, '$1')
  .replace(/^#{1,6}\s+|[*_`>~]|!?\[(?=[^\]]*$)|\]\([^)]*$/gm, '').replace(/\s+/g, ' ').trim().slice(0, 120)

/** Files read before, so that listing a folder again only opens those that changed. */
const known = new Map<string, FileSummary & { size: number }>()
async function summary(path: string): Promise<FileSummary | null> {
  try {
    const s = await stat(path)
    const old = known.get(path)
    if (old && old.mtime === s.mtimeMs && old.size === s.size) return old
    const excerpt = excerptOf(await head(path, 600))
    const now = { path, name: basename(path), dir: dirname(path), mtime: s.mtimeMs, ctime: s.birthtimeMs, excerpt, size: s.size }
    if (known.size > 4 * MAX_FILES) known.clear()
    known.set(path, now)
    return now
  } catch { return null /* unreadable file: leave it out */ }
}

export async function listFiles(root: string): Promise<FileSummary[]> {
  const out: (FileSummary | null)[] = []
  let batch: string[] = []
  const read = async () => { out.push(...await Promise.all(batch.map(summary))); batch = [] }
  for await (const path of walk(root)) if (batch.push(path) >= 64) await read()
  await read()
  return out.filter((f) => f !== null)
}

export function searchPattern(o: SearchOptions): RegExp {
  let source = o.regexp ? o.query : o.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (o.wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`
  return new RegExp(source, o.caseSensitive ? 'gu' : 'giu')
}

/** Most files that are looked through, and most places a search shows. */
const MAX_SEARCHED = 50_000
const MAX_HITS = 2000

/** `stop` is for a search nobody waits for any more, because the next letter has been typed. */
export async function searchFolder(root: string, o: SearchOptions, stop?: AbortSignal, most = MAX_SEARCHED): Promise<SearchResult> {
  const none = { hits: [], searched: 0, more: false }
  if (!o.query) return none
  let re: RegExp
  try { re = searchPattern(o) } catch { return none }
  // Most files hold nothing, which is quicker to see in the whole text. An expression of the user's may count on the ends of lines.
  const anywhere = o.regexp ? null : new RegExp(re.source, re.flags.replace('g', ''))
  const look = async (path: string): Promise<SearchHit[]> => {
    const hits: SearchHit[] = []
    const info = await stat(path).catch(() => null)
    if (!info || info.size > 5_000_000 || stop?.aborted) return hits
    const buf = await readFile(path).catch(() => null)
    if (!buf || stop?.aborted) return hits
    const { content } = decode(buf)
    if (anywhere && !anywhere.test(content)) return hits
    const lines = content.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      for (const m of lines[i].matchAll(re)) {
        if (!m[0]) break
        // The side bar is narrow, and what was found has to be in view.
        const from = m.index > 14 ? m.index - 10 : 0
        hits.push({ path, line: i, text: lines[i].slice(from, m.index + m[0].length + 120), start: m.index - from, end: m.index - from + m[0].length })
        if (hits.length > MAX_HITS) return hits
      }
    }
    return hits
  }
  const hits: SearchHit[] = []
  let searched = 0
  let batch: string[] = []
  const read = async () => {
    const files = batch
    batch = []
    for (const found of await Promise.all(files.map(look))) hits.push(...found)
    searched += files.length
  }
  // One more than is read, to know whether there are more.
  for await (const path of walk(root, isMarkdown, most + 1)) {
    if (searched + batch.length === most) { await read(); return { hits: hits.slice(0, MAX_HITS), searched, more: true } }
    if (batch.push(path) < 32) continue
    await read()
    if (stop?.aborted) return none
    if (hits.length > MAX_HITS) break
  }
  await read()
  return { hits: hits.slice(0, MAX_HITS), searched, more: hits.length > MAX_HITS }
}

/** Only where the documents are: finding one by its name needs nothing that stands in it. */
export async function fileNames(root: string): Promise<string[]> {
  const out: string[] = []
  for await (const path of walk(root, isMarkdown, MAX_SEARCHED)) out.push(path)
  return out
}

const exists = (p: string) => stat(p).then(() => true, () => false)
/** Whether two spellings that differ in capitals lead to one file. In some folders, those of WSL for example, they are two. */
const sameFile = async (a: string, b: string): Promise<boolean> => {
  if (a.toLowerCase() !== b.toLowerCase()) return false
  const [x, y] = await Promise.all([a, b].map((p) => stat(p, { bigint: true })))
  return x.ino === y.ino && x.dev === y.dev
}
/** Whether Windows cannot have a file of this name. A colon even hides the text in a stream of another file. */
export const badName = (name: string): boolean => /[<>:"/\\|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name) || !name.trim()

export async function uniquePath(path: string): Promise<string> {
  const ext = extname(path)
  const stem = path.slice(0, path.length - ext.length)
  let out = path
  for (let i = 1; await exists(out); i++) out = `${stem}-${i}${ext}`
  return out
}

type OpResult = { ok: boolean; path?: string; message?: string }

export async function fileOp(op: string, path: string, arg = ''): Promise<OpResult> {
  const taken = { ok: false, message: tr('同名文件已存在。', 'A file with that name already exists.') }
  try {
    switch (op) {
      case 'newFile': case 'newFolder': case 'rename': {
        if (badName(arg)) return { ok: false, message: tr('文件名包含无效字符。', 'The name contains invalid characters.') }
        const target = join(op === 'rename' ? dirname(path) : path, arg)
        if (await exists(target) && !(op === 'rename' && await sameFile(target, path))) return taken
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
        if ((await stat(path)).isDirectory()) await cp(path, target, { recursive: true }).catch(async (e) => { await rm(target, { recursive: true, force: true }).catch(() => {}); throw e })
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
    return { ok: false, message: reason(e) }
  }
}
