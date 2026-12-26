/** Printing: a window that shows the pages, and from there the dialog of Windows, which has no preview for programs like this one. */
import { app, BrowserWindow, dialog } from 'electron'
import { randomUUID } from 'node:crypto'
import { copyFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tr } from '../shared/i18n'
import { escape, forPaper, PAPER, toPdf, withPage } from './exporter'
import { reason } from './files'
import { themeColors } from './protocol'
import { activeTheme, settings } from './store'

/** The page with its buttons. It has no access to anything: what is pressed is asked for from here. */
const frame = (title: string, { color, symbolColor }: { color: string; symbolColor: string }) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escape(title)}</title><style>
  body { display: flex; flex-direction: column; height: 100vh; margin: 0; background: ${color}; color: ${symbolColor}; font: 14px "Segoe UI", "Microsoft YaHei UI", sans-serif; }
  header { display: flex; align-items: center; gap: 10px; padding: 10px 14px; }
  button { padding: 5px 16px; border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 5px; background: none; color: inherit; font: inherit; }
  button:hover:enabled { background: color-mix(in srgb, currentColor 10%, transparent); }
  button:disabled { opacity: .5; }
  small { margin-left: auto; opacity: .7; }
  main { flex: 1; display: grid; place-items: center; min-height: 0; background: color-mix(in srgb, ${color}, #808080 25%); }
  iframe { width: 100%; height: 100%; border: 0; }
</style></head><body><header><button id="print">${tr('打印…', 'Print…')}</button><button id="save" disabled>${tr('存成 PDF…', 'Save as PDF…')}</button><small>${tr('印出来就是下面的样子。纸张和页边距在“偏好设置 → 导出”里改', 'This is what will be printed. Paper and margins are in Preferences → Export')}</small></header><main>${tr('正在排版…', 'Laying out the pages…')}</main></body></html>`

/** The margins and the line with the page number, for the dialog of Windows as in the file. */
const pages = (title: string): string => {
  const small = 'font-size: 8px; color: #888'
  return `<style>@page { margin: ${settings.pdfMargin}mm; ${settings.pdfHeaderFooter ? `@top-left { content: ${JSON.stringify(title).replace(/[<>&]/g, '')}; ${small} } @bottom-right { content: counter(page) " / " counter(pages); ${small} }` : ''} }</style>`
}

const send = (html: string, title: string): Promise<void> => withPage(html.replace('</head>', () => pages(title) + '</head>'), 900, async (w) => {
  await forPaper(w, Math.floor(96 * ((PAPER[settings.pdfPageSize] ?? PAPER.A4)[0] - 2 * settings.pdfMargin / 25.4)))
  await new Promise<void>((done) => w.webContents.print({ silent: false, printBackground: true, pageSize: settings.pdfPageSize }, () => done()))
})

export async function printDoc(parent: BrowserWindow, html: string, title: string): Promise<void> {
  const base = join(app.getPath('temp'), `cinnabar-${randomUUID()}`)
  const [page, pdf] = [base + '.html', base + '.pdf']
  const [width, height] = parent.getSize()
  const name = tr(`打印预览 — ${title}`, `Print preview — ${title}`)
  const win = new BrowserWindow({ width: Math.max(760, Math.min(width, 1000)), height: Math.max(600, height), minWidth: 560, minHeight: 400, show: false, title: name, backgroundColor: themeColors(activeTheme()).color, webPreferences: { sandbox: true, contextIsolation: true, plugins: true } })
  win.setMenu(null)
  const { webContents } = win
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  webContents.on('will-navigate', (e) => e.preventDefault())
  webContents.on('before-input-event', (_e, input) => { if (input.type === 'keyDown' && input.key === 'Escape') win.close() })
  win.once('ready-to-show', () => (process.env.CINNABAR_E2E ? win.showInactive() : win.show()))
  win.on('closed', () => { for (const path of [page, pdf]) void rm(path, { force: true }).catch(() => { /* the folder for such files is emptied by others */ }) })
  // While the window is being closed, no answer comes any more.
  const run = <T>(script: string): Promise<T | null> => (win.isDestroyed() ? Promise.resolve(null) : webContents.executeJavaScript(script).catch(() => null))
  try {
    await writeFile(page, frame(name, themeColors(activeTheme())), 'utf8')
    await win.loadFile(page)
    const made = toPdf(html, title).then((data) => writeFile(pdf, data)).then(async () => {
      if (win.isDestroyed()) return rm(pdf, { force: true })
      await run(`(() => { const x = document.createElement('iframe'); x.src = ${JSON.stringify(pathToFileURL(pdf).href + '#toolbar=0&navpanes=0&view=FitH')}; document.querySelector('main').replaceChildren(x); document.getElementById('save').disabled = false })()`)
    })
    made.catch((e) => run(`document.querySelector('main').textContent = ${JSON.stringify(reason(e))}`))
    for (;;) {
      const pressed = await run<string>(`new Promise((done) => { for (const x of document.querySelectorAll('button')) x.onclick = () => done(x.id) })`)
      if (!pressed || win.isDestroyed()) return
      if (pressed === 'print') await send(html, title)
      else {
        const to = await dialog.showSaveDialog(win, { defaultPath: `${title}.pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
        if (!to.canceled && to.filePath) await copyFile(pdf, to.filePath)
      }
    }
  } catch (e) {
    if (!win.isDestroyed()) dialog.showErrorBox(tr('打印失败', 'Printing failed'), reason(e))
  }
}
