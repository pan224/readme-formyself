import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright-core'

export const root = resolve(import.meta.dirname, '../..')
export const output = join(import.meta.dirname, 'output')
mkdirSync(output, { recursive: true })
/** Set CINNABAR_EXE to test a packaged build instead of `out/`. */
const packaged = process.env.CINNABAR_EXE

/** Playwright's process is only the first of several, and an app that hangs does not take the others along. */
const endTree = (child) => spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'])

/** Starts the built app with a throwaway profile and working folder, or with those of an earlier start (`reuse`). */
export async function start({ files = {}, open, settings = {}, env = {}, drafts = {}, ignore, reuse, args = [], cwd, limit = 85_000 } = {}) {
  const dir = reuse?.dir ?? mkdtempSync(join(tmpdir(), 'cinnabar-e2e-'))
  const work = join(dir, 'work')
  const profile = join(dir, 'profile')
  mkdirSync(work, { recursive: true })
  mkdirSync(join(profile, 'drafts'), { recursive: true })
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(work, name, '..'), { recursive: true })
    writeFileSync(join(work, name), body)
  }
  for (const [name, body] of Object.entries(drafts)) writeFileSync(join(profile, 'drafts', name), JSON.stringify(body))
  // `null`: a profile without settings, as on the very first start.
  if (settings) writeFileSync(join(profile, 'settings.json'), JSON.stringify({ language: 'zh', colorMode: 'light', version: 6, toolboxShown: false, ...settings }))
  const app = await _electron.launch({
    // The scale of the display would change results: at 200 % remembered heights are off by 1/128 px per block, which adds up.
    // Suites run side by side: a window hidden behind another would stop drawing, and with it Playwright's polling.
    args: ['--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', `--force-device-scale-factor=${process.env.CINNABAR_SCALE ?? 1}`, ...(packaged ? [] : [root]), ...args, ...(open ? [join(work, open)] : [])],
    cwd: cwd && join(work, cwd),
    executablePath: packaged ?? join(root, 'node_modules/electron/dist/electron.exe'),
    env: { ...process.env, CINNABAR_USER_DATA: profile, CINNABAR_HOME: join(dir, 'home'), CINNABAR_E2E: '1', ...env }
  })
  const child = app.process()
  // A step can wait for ever, for example on an app that has gone. Ends below the limit in run.mjs, and takes the app along.
  const watchdog = setTimeout(() => { console.log('  FAIL  the suite did not end in time'); endTree(child); process.exit(1) }, limit).unref()
  const errors = []
  const watch = (p) => { p.on('pageerror', (e) => errors.push(e.stack ?? String(e))); p.on('console', (m) => { if (m.type() === 'error' && !/ERR_|Failed to load resource/.test(m.text()) && !ignore?.test(m.text())) errors.push(m.text()) }) }
  app.on('window', watch)
  await app.evaluate(({ app: a, clipboard, dialog, BrowserWindow }) => {
    // The pointer of the computer may lie where the windows are. When one of them comes to cover another, the page would hear that the mouse has left.
    const alone = (w) => {
      w.setIgnoreMouseEvents(true)
      // Whoever sits at the computer may put all windows away. This one would hardly draw then, and steps would wait for a frame in vain.
      w.on('minimize', () => { console.error('the window was minimized, and is put back'); setTimeout(() => { if (!w.isDestroyed()) w.showInactive() }, 200) })
    }
    BrowserWindow.getAllWindows().forEach(alone)
    a.on('browser-window-created', (_e, w) => alone(w))
    // The clipboard of the computer belongs to whoever sits at it, and is shared with the suites beside this one.
    let items = []
    Object.assign(clipboard, {
      write: async (x) => { items = x },
      read: async () => items,
      readText: async () => { const x = items.find((x) => x.types.includes('text/plain')); return x ? (await x.getType('text/plain')).text() : '' },
      // Nothing in the app does this, and in a script it would go to the real one.
      writeText: () => { throw new Error('use clipboard.write in tests') }
    })
    a.on('render-process-gone', (_e, _w, d) => console.error('renderer gone: ' + JSON.stringify(d)))
    // A dialog no step prepared for is cancelled and reported; a real one would wait for a person.
    const cancel = (o) => { console.error('unexpected dialog: ' + (o?.message ?? o?.title ?? '')); return o }
    dialog.showMessageBox = async (_w, o) => ({ response: cancel(o ?? _w).cancelId ?? 0, checkboxChecked: false })
    dialog.showSaveDialog = async (_w, o) => { cancel(o); return { canceled: true, filePath: '' } }
    dialog.showOpenDialog = async (_w, o) => { cancel(o); return { canceled: true, filePaths: [] } }
    dialog.showErrorBox = (title, text) => { console.error('unexpected dialog: ' + title + ' ' + text) }
  })
  child.stderr.on('data', (d) => { if (/renderer gone|unexpected dialog|was minimized|FATAL|Check failed/.test(d)) console.log('        ' + String(d).trim().slice(0, 600)) })
  const page = await app.firstWindow()
  watch(page)
  page.setDefaultTimeout(10_000)
  await page.waitForFunction(() => window.__app)
  await page.waitForTimeout(150)

  /** What the browser does for Ctrl+C, X and V, with the clipboard of the test: the page gets the same events. */
  const clip = async (type) => {
    const held = type === 'paste' ? await app.evaluate(async ({ clipboard }) => { const [x] = await clipboard.read(); return x ? Promise.all(x.types.map(async (k) => [k, await (await x.getType(k)).text()])) : [] }) : []
    const data = await page.evaluate(([type, held]) => {
      const data = new DataTransfer()
      for (const [k, v] of held) data.setData(k, v)
      const left = document.activeElement.dispatchEvent(new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true }))
      if (left && type === 'paste') document.execCommand('insertText', false, data.getData('text/plain'))
      if (left && type !== 'paste') { data.setData('text/plain', String(getSelection())); if (type === 'cut') document.execCommand('delete') }
      return [...data.types].map((k) => [k, data.getData(k)])
    }, [type, held])
    if (type !== 'paste' && data.some(([, v]) => v)) await app.evaluate(({ clipboard, ClipboardItem }, data) => clipboard.write([new ClipboardItem(Object.fromEntries(data))]), data)
  }

  const t = {
    app, page, dir, work, profile, errors,
    text: () => page.evaluate(() => window.__app.editor.getText()),
    cmd: (id, arg) => page.evaluate(([i, a]) => { window.__app.run(i, a) }, [id, arg]),
    load: async (md) => { await page.evaluate((m) => { window.__app.editor.load(m); window.__app.editor.focus() }, md); await page.waitForTimeout(30) },
    type: (s) => page.keyboard.type(s),
    press: async (...keys) => { for (const k of keys) await (CLIP[k] ? clip(CLIP[k]) : page.keyboard.press(k)) },
    /** Puts the caret at the first occurrence of `needle`, plus an offset into it. */
    caret: (needle, offset = 0) => page.evaluate(([s, o]) => {
      const { view } = window.__app.editor
      let at = -1
      view.state.doc.descendants((n, p) => { if (at < 0 && n.isTextblock) { const i = n.textContent.indexOf(s); if (i >= 0) at = p + 1 + i + o } })
      if (at < 0) throw new Error('caret target not found: ' + s)
      const T = view.state.selection.constructor
      window.__app.editor.view.focus()
      const Sel = Object.getPrototypeOf(T)
      view.dispatch(view.state.tr.setSelection(Sel.near ? Sel.near(view.state.doc.resolve(at)) : T.near(view.state.doc.resolve(at))))
      view.focus()
    }, [needle, offset]),
    shot: (name) => page.screenshot({ path: join(output, name + '.png') }),
    /** Answers the next native message boxes with these button indexes. */
    answer: (...responses) => app.evaluate(({ dialog }, r) => { dialog.showMessageBox = async () => ({ response: r.length > 1 ? r.shift() : r[0], checkboxChecked: false }) }, responses),
    /** Answers the message box that `work` brings up, and gives back what it said. */
    asks: async (response, work) => {
      await app.evaluate(({ dialog }, r) => {
        globalThis.asked = null
        dialog.showMessageBox = async (...args) => { const { message, detail } = args.at(-1); globalThis.asked = { message, detail }; return { response: r, checkboxChecked: false } }
      }, response)
      await work()
      for (let i = 0; i < 60; i++) {
        const asked = await app.evaluate(() => globalThis.asked)
        if (asked) return asked
        await new Promise((r) => setTimeout(r, 50))
      }
      throw new Error('nothing was asked')
    },
    saveTo: (path) => app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, path),
    /** With `keep`, profile and files stay for a later start with `reuse`. */
    close: async ({ keep = false } = {}) => {
      clearTimeout(watchdog)
      // Skip the unsaved-changes prompt: end the process this harness started.
      const gone = new Promise((r) => child.once('exit', r))
      // Not at once: what comes through the inspector may interrupt the program anywhere, even within the timers of Node,
      // and quitting clears one of ours. If that one is just about to run, Node reports an error nobody else can get.
      app.evaluate(({ app: a }) => { setImmediate(() => a.exit(0)) }).catch(() => {})
      await Promise.race([gone, new Promise((r) => setTimeout(r, 2000))])
      child.kill()
      if (keep) return
      // Windows may still hold a file of the ended process; what is left lies in the temp folder.
      try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch { /* see above */ }
    }
  }
  return t
}

const CLIP = { 'Control+c': 'copy', 'Control+x': 'cut', 'Control+v': 'paste' }

/** Runs named steps in one app instance; each reports separately. With `2/3` on the command line only the second third of them, which stand beside each other. */
export async function suite(name, options, steps) {
  const [part, parts] = /^\d+\/\d+$/.test(process.argv[2] ?? '') ? process.argv[2].split('/').map(Number) : [1, 1]
  const all = Object.entries(steps)
  const t = await start(options)
  let failed = 0
  for (const [label, fn] of all.slice(Math.round((part - 1) * all.length / parts), Math.round(part * all.length / parts))) {
    try {
      await fn(t)
      assert.deepEqual(t.errors.splice(0), [], 'renderer errors')
      console.log(`  ok    ${name} › ${label}`)
    } catch (e) {
      failed++
      t.errors.length = 0
      await t.shot(`FAIL-${name}-${label.replace(/\W+/g, '_')}`).catch(() => {})
      console.log(`  FAIL  ${name} › ${label}\n        ${String(e.message ?? e).split('\n').slice(0, 40).join('\n        ')}`)
    }
  }
  await t.close()
  process.exitCode = failed ? 1 : 0
}
export { assert }
