import { BrowserWindow, dialog } from 'electron'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join } from 'node:path'
import type { ExportFormat, ExportRequest } from '../shared/types'
import { tr } from '../shared/i18n'
import { exportPages, SCHEME } from './protocol'
import { settings } from './store'

type Result = { ok: boolean; path?: string; message?: string }

const FORMATS: Record<ExportFormat, { ext: string; name: string; pandoc?: string }> = {
  pdf: { ext: 'pdf', name: 'PDF' },
  html: { ext: 'html', name: 'HTML' },
  'html-plain': { ext: 'html', name: 'HTML' },
  image: { ext: 'png', name: 'PNG' },
  docx: { ext: 'docx', name: 'Word', pandoc: 'docx' },
  odt: { ext: 'odt', name: 'OpenDocument', pandoc: 'odt' },
  rtf: { ext: 'rtf', name: 'RTF', pandoc: 'rtf' },
  epub: { ext: 'epub', name: 'EPUB', pandoc: 'epub' },
  latex: { ext: 'tex', name: 'LaTeX', pandoc: 'latex' },
  mediawiki: { ext: 'wiki', name: 'MediaWiki', pandoc: 'mediawiki' },
  rst: { ext: 'rst', name: 'reStructuredText', pandoc: 'rst' },
  textile: { ext: 'textile', name: 'Textile', pandoc: 'textile' },
  opml: { ext: 'opml', name: 'OPML', pandoc: 'opml' }
}

/** `work`, or `late()` when it takes longer than `ms`. */
function within<T>(ms: number, work: Promise<T>, late: () => T): Promise<T> {
  let timer: NodeJS.Timeout
  const limit = new Promise<T>((resolve, reject) => { timer = setTimeout(() => { try { resolve(late()) } catch (e) { reject(e) } }, ms) })
  return Promise.race([work, limit]).finally(() => clearTimeout(timer))
}
const tooSlow = (): never => { throw new Error(tr('生成文件用时过长，已停止。', 'Creating the file took too long and was stopped.')) }

/** Loads HTML in a hidden, script-less window (the page's own CSP forbids scripts) and hands it to `fn`. */
async function withPage<T>(html: string, width: number, fn: (win: BrowserWindow) => Promise<T>, offscreen = false): Promise<T> {
  const id = randomUUID()
  exportPages.set(id, html)
  const win = new BrowserWindow({ show: false, width, height: 900, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false, offscreen } })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  try {
    // Pictures from a server that does not answer are left out rather than waited for.
    await within(15_000, win.loadURL(`${SCHEME}://export/${id}`), () => win.webContents.stop())
    return await fn(win)
  } finally {
    exportPages.delete(id)
    win.destroy()
  }
}

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

function toPdf(html: string, title: string): Promise<Buffer> {
  const inch = settings.pdfMargin / 25.4
  const bar = (body: string) => `<div style="font-size:8px;width:100%;padding:0 10mm;color:#888;display:flex;justify-content:space-between">${body}</div>`
  return withPage(html, 900, (w) => within(120_000, w.webContents.printToPDF({
    pageSize: settings.pdfPageSize,
    printBackground: true,
    margins: { top: inch, bottom: inch, left: inch, right: inch },
    displayHeaderFooter: settings.pdfHeaderFooter,
    headerTemplate: bar(`<span>${escape(title)}</span><span></span>`),
    footerTemplate: bar('<span></span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span>'),
    generateTaggedPDF: true,
    generateDocumentOutline: true
  }), tooSlow))
}

function toPng(html: string): Promise<Buffer> {
  return withPage(html, settings.imageExportWidth, async ({ webContents: { debugger: dbg } }) => {
    dbg.attach('1.3')
    await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width: settings.imageExportWidth, height: 10, deviceScaleFactor: 1, mobile: false })
    const { cssContentSize: size } = await within(15_000, dbg.sendCommand('Page.getLayoutMetrics'), tooSlow)
    // Skia textures stop at 16384 px, so very long documents are captured at a reduced scale.
    const scale = Math.min(2, 16000 / size.height)
    const shot = await within(60_000, dbg.sendCommand('Page.captureScreenshot', {
      format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: size.width, height: size.height, scale }
    }), tooSlow)
    return Buffer.from(shot.data, 'base64')
    // An ordinary hidden window stops drawing: the second capture of a session would never finish.
  }, true)
}

export function findPandoc(): string | null {
  const candidates = [settings.pandocPath, join(process.env.LOCALAPPDATA ?? '', 'Pandoc/pandoc.exe'), join(process.env.ProgramFiles ?? '', 'Pandoc/pandoc.exe')]
  // Looked up here because Windows would try the document's folder before the PATH.
  const onPath = (process.env.PATH ?? '').split(';').filter((d) => isAbsolute(d)).map((d) => join(d, 'pandoc.exe'))
  return [...candidates, ...onPath].find((p) => p && existsSync(p)) ?? null
}

function pandoc(args: string[], input: string | null, cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const exe = findPandoc()
    if (!exe) throw new Error(tr('此格式需要 Pandoc。请从 pandoc.org 安装，或在偏好设置 → 导出中指定路径。', 'This format needs Pandoc. Install it from pandoc.org, or set its path in Preferences → Export.'))
    const p = spawn(exe, args, { cwd, windowsHide: true })
    let out = ''
    let err = ''
    p.stdout.setEncoding('utf8').on('data', (d) => { out += d })
    p.stderr.setEncoding('utf8').on('data', (d) => { err += d })
    p.on('error', reject)
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(err.trim() || `pandoc exited with code ${code}`))))
    p.stdin.on('error', () => { /* reported through 'close' */ })
    p.stdin.end(input ?? '')
  })
}

export async function exportDoc(win: BrowserWindow, r: ExportRequest, target?: string): Promise<Result> {
  const f = FORMATS[r.format]
  try {
    if (f.pandoc) await pandoc(['--version'], null)
    let path = target
    if (!path) {
      const base = r.sourcePath ? join(dirname(r.sourcePath), basename(r.sourcePath, extname(r.sourcePath))) : r.title
      const pick = await dialog.showSaveDialog(win, { defaultPath: `${base}.${f.ext}`, filters: [{ name: f.name, extensions: [f.ext] }] })
      if (pick.canceled || !pick.filePath) return { ok: false }
      path = pick.filePath
    }
    if (r.format === 'pdf') await writeFile(path, await toPdf(r.html, r.title))
    else if (r.format === 'image') await writeFile(path, await toPng(r.html))
    else if (!f.pandoc) await writeFile(path, r.html, 'utf8')
    else {
      const dir = r.sourcePath ? dirname(r.sourcePath) : undefined
      const args = ['-f', 'gfm+tex_math_dollars+footnotes+yaml_metadata_block', '-t', f.pandoc, '--standalone', '-o', path,
        ...(dir ? ['--resource-path', dir] : [])]
      // Older Pandoc versions reject some gfm extensions; its own dialect always accepts them.
      await pandoc(args, r.markdown, dir).catch((e: Error) =>
        /extension/i.test(e.message) ? pandoc(['-f', 'markdown', ...args.slice(2)], r.markdown, dir) : Promise.reject(e))
    }
    return { ok: true, path }
  } catch (e) {
    return { ok: false, message: (e as Error).message }
  }
}

export function printDoc(html: string): Promise<void> {
  return withPage(html, 900, (w) => new Promise((done) => w.webContents.print({ silent: false, printBackground: true }, () => done())))
}

export async function importDoc(win: BrowserWindow): Promise<{ name: string; markdown: string } | null> {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [{ name: tr('可导入的文档', 'Importable documents'), extensions: ['docx', 'odt', 'rtf', 'html', 'htm', 'epub', 'tex', 'ltx', 'latex', 'rst', 'rest', 'org', 'wiki', 'dokuwiki', 'textile', 'opml', 'ipynb', 'csv'] }]
  })
  if (r.canceled) return null
  const file = r.filePaths[0]
  const ext = extname(file).slice(1).toLowerCase()
  const from = ({ tex: 'latex', ltx: 'latex', rest: 'rst', wiki: 'mediawiki', htm: 'html' } as Record<string, string>)[ext] ?? ext
  const name = basename(file, extname(file))
  try {
    return { name, markdown: await pandoc(['-f', from, '-t', 'gfm+tex_math_dollars', '--wrap=none', `--extract-media=${join(dirname(file), name + '.assets')}`, file], null) }
  } catch (e) {
    dialog.showErrorBox(tr('导入失败', 'Import failed'), (e as Error).message)
    return null
  }
}

