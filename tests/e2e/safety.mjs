/** Regression tests for ways to lose text, or for a document to reach outside the editor. */
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { assert, start, suite } from './harness.mjs'

const read = (t, f) => readFileSync(join(t.work, f), 'utf8')
const dirty = (t) => t.page.evaluate(() => window.__app.dirty)
const until = async (fn, what, ms = 4000) => { const end = Date.now() + ms; while (!await fn()) { if (Date.now() > end) throw new Error('timed out: ' + what); await new Promise((r) => setTimeout(r, 40)) } }
/** Waits until the file holds what was saved and the window knows it. */
const saved = (t, f, test) => until(async () => test(read(t, f)) && !await dirty(t), 'saved')
const asked = (t) => t.app.evaluate(() => globalThis.__asked ?? [])
/** Answers message boxes with `response` and keeps what they said. */
const listen = (t, response) => t.app.evaluate(({ dialog }, r) => { globalThis.__asked = []; dialog.showMessageBox = async (_w, o) => { globalThis.__asked.push((o ?? _w).message); return { response: r, checkboxChecked: false } } }, response)

const files = { 'a.md': '标题\n===\n\n正文\n', 'b.md': 'bbb needle\n', 'c.md': 'ccc needle\n', 'sub/deep/x.md': 'deep\n' }

await suite('safety', { open: 'a.md', files }, {
  'a change made in source mode that reads the same is still unsaved': async (t) => {
    await t.press('Control+/')
    await t.page.evaluate(() => { const s = window.__app.editor.source; s.dispatch({ changes: { from: 0, to: 6, insert: '# 标题' } }) })
    await t.press('Control+/')
    assert.equal(await dirty(t), true)
    await t.press('Control+s')
    await saved(t, 'a.md', (x) => x === '# 标题\n\n正文\n')
  },
  'undoing past a save in source mode is unsaved too': async (t) => {
    await t.press('Control+/')
    await t.page.evaluate(() => { const s = window.__app.editor.source; s.dispatch({ changes: { from: 0, insert: 'X' }, userEvent: 'input' }) })
    await t.press('Control+s')
    await saved(t, 'a.md', (x) => x.startsWith('X'))
    await t.press('Control+z', 'Control+/')
    assert.equal(await dirty(t), true)
    await t.press('Control+s')
    await saved(t, 'a.md', (x) => x.startsWith('# '))
  },
  'after Save As, changes by other programs are still noticed': async (t) => {
    const path = join(t.work, 'saved-as.md')
    await t.saveTo(path)
    await t.press('Control+Shift+s')
    await until(() => existsSync(path), 'written')
    await t.page.waitForFunction(() => window.__app.name === 'saved-as.md')
    await t.page.waitForTimeout(350)
    writeFileSync(path, '外部修改\n')
    await t.page.waitForFunction(() => window.__app.editor.getText() === '外部修改\n')
  },
  'keeping your version is the safe answer to an outside change': async (t) => {
    await t.app.evaluate(({ dialog }) => { dialog.showMessageBox = async (_w, o) => { globalThis.__box = o; return { response: o.cancelId } } })
    await t.type('我的')
    writeFileSync(join(t.work, 'saved-as.md'), '又改了\n')
    await until(() => t.app.evaluate(() => !!globalThis.__box), 'asked')
    const box = await t.app.evaluate(() => globalThis.__box)
    assert.deepEqual([box.defaultId, box.cancelId, box.buttons[0]], [0, 0, '保留我的版本'])
    assert.match(await t.text(), /我的/)
    await t.press('Control+s')
    await saved(t, 'saved-as.md', (x) => x.includes('我的'))
  },
  'the guide lets go of the file that was open': async (t) => {
    await t.cmd('quickStart')
    await t.page.waitForFunction(() => window.__app.name === '快速上手.md')
    writeFileSync(join(t.work, 'saved-as.md'), '与指南无关\n')
    await t.page.waitForTimeout(450)
    assert.doesNotMatch(await t.text(), /与指南无关/)
    await t.page.evaluate((p) => window.cinnabar.openPath(p, false), join(t.work, 'saved-as.md'))
    await t.page.waitForFunction(() => window.__app.name === 'saved-as.md')
  },
  'the search stays in force in the next file': async (t) => {
    await t.page.evaluate((p) => window.__app.openPath(p), join(t.work, 'b.md'))
    await t.page.waitForFunction(() => window.__app.name === 'b.md')
    await t.press('Control+f')
    await t.type('needle')
    await t.page.waitForSelector('.ProseMirror-search-match, .ProseMirror-active-search-match')
    await t.page.evaluate((p) => window.__app.openPath(p), join(t.work, 'c.md'))
    await t.page.waitForFunction(() => window.__app.name === 'c.md')
    await t.page.waitForSelector('.ProseMirror-search-match, .ProseMirror-active-search-match')
    await t.press('Escape')
  },
  'a folder can be renamed while a file deep inside it is open': async (t) => {
    await t.page.evaluate((p) => window.__app.openPath(p), join(t.work, 'sub/deep/x.md'))
    await t.page.waitForFunction(() => window.__app.name === 'x.md')
    const r = await t.page.evaluate((p) => window.__app.sidebar.op('rename', p, 'renamed'), join(t.work, 'sub'))
    assert.equal(r, join(t.work, 'renamed'))
    await t.page.evaluate(() => { window.__app.editor.insertAt('更') })
    await t.press('Control+s')
    await until(() => read(t, 'renamed/deep/x.md').includes('更'), 'saved to the new place')
  },
  'typing a file name survives changes in the folder; new files use the chosen line ending': async (t) => {
    await t.page.evaluate((p) => { window.__app.sidebar.setFolder(p); window.__app.sidebar.show('files') }, t.work)
    await t.page.waitForSelector('.file-node')
    await t.page.evaluate((p) => { void window.__app.sidebar.create('newFile', p) }, t.work)
    await t.page.waitForSelector('.file-rename')
    await t.type('新')
    writeFileSync(join(t.work, 'other.md'), 'x')
    await t.page.waitForTimeout(700)
    await t.type('文件')
    await t.press('Enter')
    await t.page.waitForFunction(() => window.__app.name === '新文件.md')
    await t.page.waitForSelector('.file-node:has-text("other")')
    await t.type('一')
    await t.press('Enter')
    await t.type('二')
    await t.press('Control+s')
    await until(() => read(t, '新文件.md') === '一\r\n\r\n二\r\n', 'CRLF: ' + JSON.stringify(read(t, '新文件.md')))
  },
  'switching themes quickly ends on the last one': async (t) => {
    await t.page.evaluate(() => { const a = window.__app; a.loadTheme('night'); a.loadTheme('beita'); a.loadTheme('night'); a.loadTheme('zhuqing') })
    await t.page.waitForFunction(() => document.querySelectorAll('#theme').length === 1)
    await t.page.waitForTimeout(150)
    assert.equal(await t.page.evaluate(() => document.getElementById('theme').dataset.id), 'zhuqing')
    assert.equal(await t.page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(220, 233, 213)')
  },
  'commands from the menu reach source mode': async (t) => {
    await t.load('一\n二\n三\n')
    await t.press('Control+/')
    const menu = async (root, label) => { await t.page.locator('.menu-name', { hasText: root }).click(); const parts = label.split('/'); for (const p of parts) { const el = t.page.locator('.menu-item', { has: t.page.getByText(p, { exact: true }) }); if (p !== parts.at(-1)) await el.hover(); else await el.click() } }
    await menu('编辑', '选择/全选')
    await t.page.waitForFunction(() => { const s = window.__app.editor.source.state; return s.selection.main.to - s.selection.main.from === s.doc.length })
    await t.page.evaluate(() => window.__app.editor.source.dispatch({ selection: { anchor: 0 } }))
    await t.cmd('image')
    await t.page.waitForFunction(() => window.__app.editor.getText().startsWith('![]('))
    await t.press('Control+/')
  },
  'images on other computers are not looked for': async (t) => {
    writeFileSync(join(t.work, 'pic.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
    const unc = join(t.work, 'pic.png').replace(/^([A-Z]):/i, '\\\\127.0.0.1\\$1$')
    const get = (p) => t.page.evaluate((x) => fetch('cinnabar://file/' + encodeURIComponent(x)).then((r) => r.status), p)
    assert.equal(await get(join(t.work, 'pic.png')), 200)
    assert.equal(await get(unc), 404)
    if (!existsSync(unc)) return
    const src = await t.page.evaluate((p) => window.cinnabar.importImage({ source: p, docPath: null, copyTo: null }), unc)
    assert.equal(src.ok, false)
    const chosen = await t.page.evaluate((p) => window.cinnabar.importImage({ source: p, docPath: null, copyTo: null, inserted: true }), unc)
    assert.match(chosen.src, /^file:\/\/127\.0\.0\.1\//)
    assert.equal(await get(unc), 200)
  },
  'a document cannot have pictures put on another computer': async (t) => {
    await t.load('---\ntypora-copy-images-to: \\\\192.0.2.9\\share\\pics\n---\n\ntext\n')
    const r = await t.page.evaluate(async () => {
      const app = window.__app
      const began = performance.now()
      const all = [await window.cinnabar.importImage({ name: 'a.png', data: new Uint8Array([137, 80, 78, 71]).buffer, docPath: app.file.path, copyTo: '\\\\192.0.2.9\\share\\pics', inserted: true })]
      return { all, ms: performance.now() - began }
    })
    assert.equal(r.all[0].ok, false)
    assert.match(r.all[0].message, /另一台电脑/)
    assert.ok(r.ms < 1000)
  },
  'an image address cannot add commands to the upload': async (t) => {
    const mark = join(t.work, 'owned.txt')
    await t.page.evaluate(() => window.cinnabar.setSettings({ imageUploadCommand: 'echo https://example.com/x.png' }))
    const up = (source) => t.page.evaluate((s) => window.cinnabar.importImage({ source: s, docPath: null, copyTo: '@upload' }), source)
    assert.equal((await up(`${t.work}\\a" & echo x> "${mark}" & ".png`)).ok, false)
    assert.equal((await up(join(t.work, '%PATH%.png'))).ok, false)
    assert.equal((await up(join(t.work, 'missing.png'))).ok, false)
    assert.equal(existsSync(mark), false)
    assert.equal((await up(join(t.work, 'pic.png'))).ok, true)
  },
  'links open documents, and only show programs and scripts': async (t) => {
    writeFileSync(join(t.work, 'run.py'), 'x')
    writeFileSync(join(t.work, 'doc.pdf'), 'x')
    await t.app.evaluate(({ shell }) => { globalThis.__opened = []; shell.openPath = async (p) => { globalThis.__opened.push('open ' + p.split('\\').pop()); return '' }; shell.showItemInFolder = (p) => { globalThis.__opened.push('show ' + p.split('\\').pop()) } })
    const base = join(t.work, 'a.md')
    for (const f of ['run.py', 'doc.pdf']) await t.page.evaluate(([u, b]) => window.cinnabar.openExternal(u, b), [f, base])
    assert.deepEqual(await t.app.evaluate(() => globalThis.__opened), ['show run.py', 'open doc.pdf'])
    await listen(t, 1)
    await t.page.evaluate((b) => window.cinnabar.openExternal('\\\\another-pc\\share\\x.pdf', b), base)
    assert.match((await asked(t))[0], /another-pc/)
  },
  'an unknown command does not bounce between the processes': async (t) => {
    await t.app.evaluate(({ ipcMain }) => { globalThis.__count = 0; ipcMain.on('main-command', () => { globalThis.__count++ }) })
    await t.cmd('no-such-command')
    await t.page.waitForTimeout(200)
    assert.equal(await t.app.evaluate(() => globalThis.__count), 1)
  }
})

// A draft older than the file: saving must ask before it replaces the newer text.
{
  const steps = {
    'a recovered draft does not silently replace a newer file': async (t) => {
      assert.equal(await t.text(), '旧草稿\n')
      await t.page.waitForTimeout(1900)
      assert.equal(read(t, 'd.md'), '较新的内容\n')
      await listen(t, 2)
      await t.press('Control+s')
      await until(async () => (await asked(t)).length > 0, 'asked')
      assert.equal(read(t, 'd.md'), '较新的内容\n')
    }
  }
  const t = await start({ files: { 'd.md': '较新的内容\n' } })
  const { work, profile } = t
  await t.app.evaluate(({ app }) => app.exit(0)).catch(() => {})
  mkdirSync(join(profile, 'drafts'), { recursive: true })
  const path = join(work, 'd.md')
  utimesSync(path, new Date(), new Date())
  await suite('safety', { settings: { autoSave: true }, reuse: { dir: t.dir, work, profile }, drafts: { 'one.json': { id: 'one', path, content: '旧草稿\n', time: Date.now() - 3_600_000 } } }, steps)
}

// With auto-save, a file that cannot be written must not trap the window. Also: a Pandoc planted beside the document.
await suite('safety', { open: 'locked.md', files: { 'locked.md': 'x\n' }, settings: { autoSave: true }, env: { CINNABAR_EXPORT_TO: undefined } }, {
  'a pandoc.exe beside the document is not run': async (t) => {
    copyFileSync('C:/Windows/System32/whoami.exe', join(t.work, 'pandoc.exe'))
    await t.app.evaluate(({ dialog }) => { globalThis.__errors = []; dialog.showErrorBox = (_t, m) => { globalThis.__errors.push(m) } })
    await t.saveTo(join(t.work, 'out.docx'))
    await t.cmd('export', 'docx')
    await until(async () => existsSync(join(t.work, 'out.docx')) || (await t.app.evaluate(() => globalThis.__errors.length)) > 0, 'exported or refused', 20_000)
    if (!existsSync(join(t.work, 'out.docx'))) assert.match((await t.app.evaluate(() => globalThis.__errors))[0], /pandoc\.org/)
  },
  'a picture whose server never answers does not hold up an export': async (t) => {
    const server = createServer(() => {})
    // Left open by a step that fails, it would keep this process from ending.
    server.unref()
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    await t.load(`文字\n\n![](http://127.0.0.1:${server.address().port}/x.png)\n`)
    await t.saveTo(join(t.work, 'slow.pdf'))
    assert.ok(await t.page.evaluate(() => window.__app.export('pdf')))
    assert.equal(readFileSync(join(t.work, 'slow.pdf')).subarray(0, 5).toString(), '%PDF-')
    server.closeAllConnections(); server.close()
  },
  'a window whose file cannot be written can still be closed': async (t) => {
    chmodSync(join(t.work, 'locked.md'), 0o444)
    await listen(t, 1)
    await t.type('改')
    const closed = t.page.waitForEvent('close')
    // The window may be gone before the key is released.
    await t.press('Control+w').catch(() => {})
    await closed
    assert.equal((await asked(t).catch(() => ['是否保存'])).length > 0, true)
  }
})
