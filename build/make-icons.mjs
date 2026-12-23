/** Draws the icons from their SVG sources: `npx electron build/make-icons.mjs`. */
import { app, BrowserWindow } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const here = import.meta.dirname
let win

/** Pixels of a drawing at one size, as PNG and as RGBA. */
async function draw(file, size) {
  const url = 'data:image/svg+xml;base64,' + readFileSync(join(here, file)).toString('base64')
  const r = await win.webContents.executeJavaScript(`(async () => {
    const i = new Image(); i.width = i.height = ${size}; i.src = ${JSON.stringify(url)}; await i.decode()
    const c = document.createElement('canvas'); c.width = c.height = ${size}
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(i, 0, 0, ${size}, ${size})
    return { png: c.toDataURL('image/png').split(',')[1], rgba: Array.from(g.getImageData(0, 0, ${size}, ${size}).data) }
  })()`)
  return { size, png: Buffer.from(r.png, 'base64'), rgba: r.rgba }
}

/** An image of an .ico file. The installer's compiler reads PNG only at 256 pixels, so smaller ones are bitmaps. */
function entry({ size, png, rgba }) {
  if (size >= 256) return png
  const mask = Math.ceil(size / 32) * 4
  const out = Buffer.alloc(40 + size * size * 4 + mask * size)
  out.writeUInt32LE(40, 0); out.writeInt32LE(size, 4); out.writeInt32LE(size * 2, 8); out.writeUInt16LE(1, 12); out.writeUInt16LE(32, 14); out.writeUInt32LE(size * size * 4, 20)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const from = (y * size + x) * 4
    const to = 40 + ((size - 1 - y) * size + x) * 4
    out[to] = rgba[from + 2]; out[to + 1] = rgba[from + 1]; out[to + 2] = rgba[from]; out[to + 3] = rgba[from + 3]
    if (!rgba[from + 3]) out[40 + size * size * 4 + (size - 1 - y) * mask + (x >> 3)] |= 0x80 >> (x & 7)
  }
  return out
}

function ico(images) {
  const head = Buffer.alloc(6 + images.length * 16)
  head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4)
  let at = head.length
  const bodies = images.map((img, i) => {
    const body = entry(img)
    const o = 6 + i * 16
    head[o] = head[o + 1] = img.size % 256
    head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(body.length, o + 8); head.writeUInt32LE(at, o + 12)
    at += body.length
    return body
  })
  return Buffer.concat([head, ...bodies])
}

async function main() {
  win = new BrowserWindow({ show: false })
  await win.loadURL('about:blank')
  const all = (small, large, middle = small) => Promise.all([[16, small], [20, small], [24, small], [32, middle], [40, large], [48, large], [64, large], [128, large], [256, large]].map(([size, file]) => draw(file, size)))
  writeFileSync(join(here, 'icon.ico'), ico(await all('icon-small.svg', 'icon.svg')))
  writeFileSync(join(here, 'document.ico'), ico(await all('document-small.svg', 'document.svg', 'document.svg')))
  writeFileSync(join(here, 'icon.png'), (await draw('icon.svg', 512)).png)

  // A sheet to look at, on request: every size on light and dark, small ones enlarged.
  const sheet = process.argv.find((a) => a.startsWith('--sheet='))?.slice(8)
  if (sheet) {
    const row = async (files, y) => {
      let x = 20
      let out = ''
      for (const [size, file, zoom] of files) { const { png } = await draw(file, size); out += `<img style="position:absolute;left:${x}px;top:${y}px;width:${size * zoom}px;image-rendering:pixelated" src="data:image/png;base64,${png.toString('base64')}">`; x += size * zoom + 20 }
      return out
    }
    const set = [[256, 'icon.svg', 1], [64, 'icon.svg', 1], [48, 'icon.svg', 1], [32, 'icon-small.svg', 1], [24, 'icon-small.svg', 1], [16, 'icon-small.svg', 1], [16, 'icon-small.svg', 8], [24, 'icon-small.svg', 5]]
    const docs = [[256, 'document.svg', 1], [64, 'document.svg', 1], [48, 'document.svg', 1], [32, 'document.svg', 1], [16, 'document-small.svg', 1], [32, 'document.svg', 4], [16, 'document-small.svg', 8]]
    const view = new BrowserWindow({ show: false, width: 960, height: 900, useContentSize: true, webPreferences: { offscreen: true } })
    const html = `<body style="margin:0;background:linear-gradient(#f3f3f3 0 300px,#202020 300px 600px,#fff 600px)">${await row(set, 20)}${await row(set, 320)}${await row(docs, 620)}`
    writeFileSync(sheet + '.html', html)
    await view.loadFile(sheet + '.html')
    await new Promise((r) => setTimeout(r, 400))
    writeFileSync(sheet, (await view.webContents.capturePage()).toPNG())
  }
}
// Not awaited: Electron gets ready only after this file has run.
app.whenReady().then(main).then(() => app.exit(0), (e) => { console.error(e); app.exit(1) })
