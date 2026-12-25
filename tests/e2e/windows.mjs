import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, root, suite } from './harness.mjs'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

await suite('windows', {
  open: 'a.md', files: { 'a.md': 'alpha\n\nbeta\n\ngamma\n', 'b.md': 'bee', 'pic one.png': png },
  settings: { imageInsertAction: 'none' }
}, {
  'a second launch opens in the running app, in a tab': async (t) => {
    const second = spawn(...(process.env.CINNABAR_EXE ? [process.env.CINNABAR_EXE, [join(t.work, 'b.md')]] : [join(root, 'node_modules/electron/dist/electron.exe'), [root, join(t.work, 'b.md')]]), { env: { ...process.env, CINNABAR_USER_DATA: t.profile, CINNABAR_E2E: '1' }, stdio: 'ignore' })
    await t.page.waitForFunction(() => window.__app.name === 'b.md')
    if (second.exitCode === null) await new Promise((r) => { second.once('exit', r); setTimeout(() => { second.kill(); r() }, 5000) })
    assert.equal(await t.text(), 'bee')
    assert.deepEqual(await t.page.locator('.tab').allTextContents(), ['a', 'b'])
    await t.cmd('close')
    await t.page.waitForFunction(() => window.__app.name === 'a.md')
    assert.equal(await t.text(), 'alpha\n\nbeta\n\ngamma\n')
  },
  'local images resolve, with spaces and relative paths': async (t) => {
    await t.load('![x](<pic one.png>) ![y](pic%20one.png) <img src="pic one.png" width="40">')
    await t.page.waitForFunction(() => { const i = [...document.querySelectorAll('#write .md-image img')]; return i.length === 3 && i.every((x) => x.naturalWidth === 1) }, null, { timeout: 5000 })
  },
  'missing images are reported, not hidden': async (t) => {
    await t.load('![gone](nope.png)')
    await t.page.waitForFunction(() => document.querySelector('#write .md-image')?.className.includes('error') || document.querySelector('#write .md-image-error'), null, { timeout: 5000 })
  },
  'upload command supplies the address': async (t) => {
    writeFileSync(join(t.dir, 'up.cjs'), 'console.log("Upload Success:"); console.log("https://img.test/" + require("path").basename(process.argv[2]))')
    await t.page.evaluate((c) => window.cinnabar.setSettings({ imageUploadCommand: c, imageInsertAction: 'upload' }), `"${process.execPath}" "${join(t.dir, 'up.cjs')}"`)
    const r = await t.page.evaluate((p) => window.cinnabar.importImage({ source: p, docPath: null, copyTo: null }), join(t.work, 'pic one.png'))
    assert.deepEqual(r, { ok: true, src: 'https://img.test/pic one.png' })
  },
  'drag and drop moves text': async (t) => {
    await t.load('alpha\n\nbeta\n\ngamma')
    await t.page.locator('#write p', { hasText: 'alpha' }).dblclick({ position: { x: 15, y: 12 } })
    await t.page.waitForTimeout(300)
    const from = await t.page.evaluate(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
    const to = await t.page.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.querySelectorAll('#write p')[2]); const b = r.getBoundingClientRect(); return { x: b.right - 1, y: b.y + b.height / 2 } })
    await t.page.mouse.move(from.x, from.y)
    await t.page.mouse.down()
    // Small steps, as a hand makes: past 8 px in one move ProseMirror extends the selection instead.
    await t.page.mouse.move(to.x, to.y, { steps: 40 })
    await t.page.mouse.up()
    await t.page.waitForTimeout(100)
    assert.equal((await t.text()).trim(), 'beta\n\ngammaalpha')
  },
  'a window that is gone already when it is to close does no harm': async (t) => {
    const said = await t.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      const gone = () => { throw new TypeError('Object has been destroyed') }
      Object.defineProperty(win, 'webContents', { configurable: true, get: gone })
      for (const x of ['getNormalBounds', 'isMaximized']) Object.defineProperty(win, x, { configurable: true, value: gone })
      let asked = false
      try { win.emit('close', { preventDefault: () => { asked = true } }); return { asked } } catch (e) { return { error: e.message } } finally { for (const x of ['webContents', 'getNormalBounds', 'isMaximized']) delete win[x] }
    })
    assert.deepEqual(said, { asked: false })
  },
  'autosave writes without asking': async (t) => {
    await t.load('')
    await t.page.evaluate((p) => { window.cinnabar.setSettings({ autoSave: true }); return window.__app.openPath(p) }, join(t.work, 'b.md'))
    await t.page.waitForFunction(() => window.__app.name === 'b.md')
    await t.press('Control+End')
    await t.type(' saved')
    await t.page.waitForFunction(() => !window.__app.dirty, null, { timeout: 8000 })
    assert.equal(readFileSync(join(t.work, 'b.md'), 'utf8'), 'bee saved')
  }
})
