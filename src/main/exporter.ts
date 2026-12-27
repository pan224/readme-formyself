import { BrowserWindow, dialog, nativeImage } from 'electron'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ExportFormat, ExportRequest } from '../shared/types'
import { tr } from '../shared/i18n'
import { imageFolder } from '../shared/image-names'
import { mapSources } from '../shared/sources'
import { reason } from './files'
import { localPath } from './images'
import { convertFrom, convertTo, importName, plainAddress, requirePandoc } from './pandoc'
import { PngWriter } from './png'
import { exportPages, SCHEME } from './protocol'
import { settings, userDir } from './store'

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
export async function withPage<T>(html: string, width: number, fn: (win: BrowserWindow) => Promise<T>, offscreen = false): Promise<T> {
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

export const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

/** Paper sizes in inches. */
export const PAPER: Record<string, [number, number]> = { A3: [11.69, 16.54], A4: [8.27, 11.69], A5: [5.83, 8.27], Letter: [8.5, 11], Legal: [8.5, 14], Tabloid: [11, 17] }

/** What can be scrolled or unfolded on screen has to be seen as a whole: what is wider than the paper is shrunk, and `<details>` opened. */
export const forPaper = (win: BrowserWindow, width?: number) => win.webContents.executeJavaScript(`(() => {
  for (const x of document.querySelectorAll('details')) x.open = true
  document.body.style.width = '${width ? width + 'px' : ''}'
  // First all are changed and then all are measured, or the page would be laid out anew for each of them. One within a paragraph has no block of its own.
  const formulas = [...document.querySelectorAll('.katex-display')].map((x) => ({ block: x.closest('.md-math-block') ?? x, line: x.querySelector(':scope > .katex') }))
  for (const { block, line } of formulas) { if (line) line.style.whiteSpace = 'nowrap'; block.style.overflow = 'hidden' }
  const wide = formulas.map(({ block }) => [block.scrollWidth, block.clientWidth])
  formulas.forEach(({ block }, i) => {
    const [needs, has] = wide[i]
    if (needs > has) block.style.fontSize = Math.floor(98 * has / needs) + '%'
    block.style.overflow = 'visible'
  })
  // Boxes of the author's own.
  for (const box of document.querySelectorAll('#write [style*="overflow"]')) {
    if (box.scrollWidth <= box.clientWidth + 1 || !/auto|scroll/.test(getComputedStyle(box).overflowX)) continue
    box.style.zoom = Math.max(.2, Math.floor(98 * box.clientWidth / box.scrollWidth) / 100)
    box.style.overflow = 'visible'
  }
  document.body.style.width = ''
  // Printing takes a time that grows with the square of the coloured words in one block: half a minute for 5000 lines.
  for (const code of document.querySelectorAll('.md-fences > code')) {
    if (code.childElementCount < 500) continue
    const parts = []
    for (;;) {
      const texts = document.createTreeWalker(code, NodeFilter.SHOW_TEXT)
      let lines = 0, end = 0, text
      while (lines < 40 && (text = texts.nextNode())) {
        for (end = 0; lines < 40 && (end = text.data.indexOf('\\n', end) + 1);) lines++
      }
      if (!text) break
      // Whatever goes on over the end, as a long comment does, is in both parts then. The line break stays: an empty last line would be lost without it.
      const range = document.createRange()
      range.setStart(code, 0)
      range.setEnd(text, end)
      const part = document.createElement('div')
      part.append(range.extractContents())
      parts.push(part)
    }
    if (code.textContent) { const rest = document.createElement('div'); rest.append(...code.childNodes); parts.push(rest) }
    // A page may end between any two lines, as before: only at the very beginning and end no line stands alone.
    parts.forEach((x, i) => { if (i) x.style.orphans = 1; if (i < parts.length - 1) x.style.widows = 1 })
    code.replaceChildren(...parts)
  }
})()`).catch(() => { /* they are cut off, but the rest is fine */ })

export function toPdf(html: string, title: string): Promise<Buffer> {
  const inch = settings.pdfMargin / 25.4
  const bar = (body: string) => `<div style="font-size:8px;width:100%;padding:0 10mm;color:#888;display:flex;justify-content:space-between">${body}</div>`
  return withPage(html, 900, async (w) => {
    await forPaper(w, Math.floor(96 * ((PAPER[settings.pdfPageSize] ?? PAPER.A4)[0] - 2 * inch)))
    return within(120_000, w.webContents.printToPDF({
      pageSize: settings.pdfPageSize,
      printBackground: true,
      margins: { top: inch, bottom: inch, left: inch, right: inch },
      displayHeaderFooter: settings.pdfHeaderFooter,
      headerTemplate: bar(`<span>${escape(title)}</span><span></span>`),
      footerTemplate: bar('<span></span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span>'),
      generateTaggedPDF: true,
      generateDocumentOutline: true
    }), tooSlow)
  })
}

/** Skia textures stop at 16384 px, so a long document is captured in slices and joined. */
const SLICE = 16_000

function toPng(html: string): Promise<Buffer> {
  return withPage(html, settings.imageExportWidth, async (win) => {
    const { debugger: dbg } = win.webContents
    dbg.attach('1.3')
    await dbg.sendCommand('Emulation.setScrollbarsHidden', { hidden: true })
    const view = (height: number) => dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width: settings.imageExportWidth, height, deviceScaleFactor: 1, mobile: false })
    await view(10)
    await forPaper(win)
    const { cssContentSize: size } = await within(15_000, dbg.sendCommand('Page.getLayoutMetrics'), tooSlow)
    // Twice the size for sharp text; very long pictures stay within what viewers open.
    const scale = Math.max(1, Math.min(2, Math.floor(60_000 / size.height)))
    const step = SLICE / scale
    // Slices are unpacked again at once, so packing them well would be time wasted.
    const capture = (y: number, height: number) => within(60_000, dbg.sendCommand('Page.captureScreenshot', {
      format: 'png', optimizeForSpeed: size.height > step, captureBeyondViewport: true, clip: { x: 0, y, width: size.width, height, scale }
    }), tooSlow).then((shot) => Buffer.from(shot.data, 'base64'))
    if (size.height <= step) return await capture(0, size.height)
    const png = new PngWriter()
    /**
     * For a capture beyond the window the whole page is painted anew, so each slice took the longer the more of them
     * there were: 0.9 s of a page of 264,000 px. A window as high as a slice, moved down the page, shows the same
     * picture for what the slice alone costs. The last one is the foot of a whole window.
     */
    const moved = scale === 1 && size.width === settings.imageExportWidth
    if (moved) await view(step)
    for (let y = 0; y < size.height; y += step) {
      const height = Math.min(step, size.height - y)
      const top = Math.min(y, size.height - step)
      const at = moved ? await win.webContents.executeJavaScript(`scrollTo(0, ${top}); scrollY`).catch(() => -1) : -1
      if (at !== top) { await png.add(nativeImage.createFromBuffer(await capture(y, height))); continue }
      const shot = nativeImage.createFromBuffer(await within(60_000, dbg.sendCommand('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true }), tooSlow).then((s) => Buffer.from(s.data, 'base64')))
      await png.add(height < step ? shot.crop({ x: 0, y: step - height, width: size.width, height }) : shot)
    }
    return await png.end()
    // An ordinary hidden window stops drawing: the second capture of a session would never finish.
  }, true)
}

/** Addresses of local pictures as seen from the folder the page is saved in. */
function rebase(html: string, source: string | null, target: string): string {
  return mapSources(html, (raw) => {
    const src = plainAddress(raw)
    const path = localPath(src, source)
    if (!path || (source && dirname(source) === dirname(target) && !isAbsolute(src) && !/^file:/i.test(src))) return raw
    const way = relative(dirname(target), path)
    // Another drive has no relative way.
    return isAbsolute(way) ? pathToFileURL(path).href : way.split('\\').map(encodeURIComponent).join('/')
  })
}

export async function exportDoc(win: BrowserWindow, r: ExportRequest, target?: string): Promise<Result> {
  const f = FORMATS[r.format]
  try {
    if (f.pandoc) requirePandoc()
    let path = target
    if (!path) {
      const base = r.sourcePath ? join(dirname(r.sourcePath), basename(r.sourcePath, extname(r.sourcePath))) : r.title
      const pick = await dialog.showSaveDialog(win, { defaultPath: `${base}.${f.ext}`, filters: [{ name: f.name, extensions: [f.ext] }] })
      if (pick.canceled || !pick.filePath) return { ok: false }
      path = pick.filePath
    }
    let message: string | undefined
    if (r.format === 'pdf') await writeFile(path, await toPdf(r.html, r.title))
    else if (r.format === 'image') await writeFile(path, await toPng(r.html))
    else if (f.pandoc) message = await convertTo(f.pandoc, r, path)
    else await writeFile(path, rebase(r.html, r.sourcePath, path), 'utf8')
    return { ok: true, path, ...(message && { message }) }
  } catch (e) {
    return { ok: false, message: reason(e) }
  }
}

export async function importDoc(win: BrowserWindow): Promise<{ name: string; markdown: string } | null> {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [{ name: tr('可导入的文档', 'Importable documents'), extensions: ['docx', 'odt', 'rtf', 'html', 'htm', 'epub', 'tex', 'ltx', 'latex', 'rst', 'rest', 'org', 'wiki', 'dokuwiki', 'textile', 'opml', 'ipynb', 'csv'] }]
  })
  if (r.canceled) return null
  const file = r.filePaths[0]
  const name = importName(file)
  // Pictures wait in the profile until the document is saved, unless images are left where they are.
  const media = imageFolder(settings, null, '') ? userDir('user-images', randomUUID()) : join(dirname(file), name + '.assets')
  try {
    return { name, markdown: await convertFrom(file, media) }
  } catch (e) {
    dialog.showErrorBox(tr('导入失败', 'Import failed'), (e as Error).message)
    return null
  }
}
