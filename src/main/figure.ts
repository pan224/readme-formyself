/** A diagram, formula or table by itself as a picture: on white, twice as large as on the page, and cut to what there is to see. */
import { type BrowserWindow, clipboard, ClipboardItem, dialog, nativeImage } from 'electron'
import { writeFile } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { tr } from '../shared/i18n'
import type { FigureRequest } from '../shared/types'
import { withPage } from './exporter'
import { reason } from './files'
import { withDensity } from './png'

const [SCALE, EDGE, LARGEST] = [2, 8, 16_000]

export function toPicture(html: string, width: number): Promise<Buffer> {
  return withPage(html, width, async (win) => {
    const { debugger: dbg } = win.webContents
    const [left, top, right, bottom] = await win.webContents.executeJavaScript(`document.fonts.ready.then(() => {
      const all = [...document.querySelectorAll('#write > *, #write table, #write .md-diagram svg')].map((x) => { const r = x.getBoundingClientRect(); return [r.left, r.top, r.left + Math.max(r.width, x.scrollWidth || 0), r.bottom] })
      return [0, 1, 2, 3].map((i) => Math[i < 2 ? 'min' : 'max'](...all.map((r) => r[i])))
    })`) as number[]
    const clip = { x: Math.max(0, Math.floor(left) - 2 * EDGE), y: Math.max(0, Math.floor(top) - 2 * EDGE), width: Math.ceil(right - left) + 4 * EDGE, height: Math.ceil(bottom - top) + 4 * EDGE }
    if (!(right > left && bottom > top)) throw new Error(tr('没有可以画的内容。', 'There is nothing to be drawn.'))
    const scale = Math.min(SCALE, LARGEST / clip.width, LARGEST / clip.height)
    if (scale < 1) throw new Error(tr('这一块太大，做不成一张图片。', 'This is too large for one picture.'))
    dbg.attach('1.3')
    await dbg.sendCommand('Emulation.setScrollbarsHidden', { hidden: true })
    const shot = await dbg.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...clip, scale } })
    const picture = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'))
    const size = picture.getSize()
    const bgra = picture.toBitmap()
    // To the points that are not white, with the same edge on all sides.
    let [x0, y0, x1, y1] = [size.width, size.height, -1, -1]
    for (let y = 0, i = 0; y < size.height; y++) for (let x = 0; x < size.width; x++, i += 4) {
      if (bgra[i] === 255 && bgra[i + 1] === 255 && bgra[i + 2] === 255) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      y1 = y
    }
    if (x1 < 0) throw new Error(tr('没有可以画的内容。', 'There is nothing to be drawn.'))
    const edge = Math.round(EDGE * scale)
    const [x, y] = [Math.max(0, x0 - edge), Math.max(0, y0 - edge)]
    const cut = picture.crop({ x, y, width: Math.min(size.width, x1 + 1 + edge) - x, height: Math.min(size.height, y1 + 1 + edge) - y })
    // Other programs show it as large as it is here, and sharper.
    return withDensity(cut.toPNG(), 96 * scale)
  }, true)
}

let folder: string | null = null
const PNG = () => ({ name: tr('PNG 图片', 'PNG picture'), extensions: ['png'] })
const SVG = () => ({ name: tr('SVG 矢量图', 'SVG drawing'), extensions: ['svg'] })

export async function takeFigure(win: BrowserWindow, r: FigureRequest): Promise<{ ok: boolean; path?: string; message?: string }> {
  try {
    if (r.to === 'clipboard') {
      const png = await toPicture(r.html, r.width)
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([Uint8Array.from(png)], { type: 'image/png' }) })])
      return { ok: true }
    }
    const name = r.name.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '') || tr('图', 'figure')
    const from = folder ?? (r.sourcePath && dirname(r.sourcePath))
    const pick = await dialog.showSaveDialog(win, { defaultPath: from ? join(from, `${name}.png`) : `${name}.png`, filters: r.svg ? [PNG(), SVG()] : [PNG()] })
    if (pick.canceled || !pick.filePath) return { ok: false }
    const svg = r.svg && extname(pick.filePath).toLowerCase() === '.svg' ? r.svg : null
    await writeFile(pick.filePath, svg ?? await toPicture(r.html, r.width))
    folder = dirname(pick.filePath)
    return { ok: true, path: pick.filePath }
  } catch (e) {
    return { ok: false, message: reason(e) }
  }
}
