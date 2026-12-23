/** What the side bar shows when other programs change the folder. The tree is not read again for files that were only written. */
import { mkdirSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'
const names = (t, sel = '.file-node .file-name') => t.page.evaluate((s) => [...document.querySelectorAll(s)].map((x) => x.textContent), sel)
const until = async (fn, want) => {
  let is
  for (let i = 0; i < 60; i++) {
    is = await fn()
    if (JSON.stringify(is) === JSON.stringify(want)) return
    await new Promise((r) => setTimeout(r, 100))
  }
  assert.deepEqual(is, want)
}

await suite('folder', { files: { 'a.md': 'a', 'b.md': 'b', 'c.md': 'c' }, open: 'a.md', settings: { sidebarVisible: true, fileView: 'tree' } }, {
  'a file written outside moves up when the tree is sorted by date': async (t) => {
    for (const [i, n] of ['a.md', 'b.md', 'c.md'].entries()) utimesSync(join(t.work, n), new Date(2020, 1, i + 1), new Date(2020, 1, i + 1))
    await t.page.waitForTimeout(900)
    await until(() => names(t), ['a', 'b', 'c'])
    writeFileSync(join(t.work, 'b.md'), 'new words in b')
    await t.page.waitForTimeout(900)
    await t.page.evaluate(() => { window.__app.patch({ fileSort: 'modified' }); return window.__app.sidebar.draw() })
    await until(() => names(t), ['a', 'c', 'b'])
    writeFileSync(join(t.work, 'c.md'), 'and later c')
    await until(() => names(t), ['a', 'b', 'c'])
    await t.page.evaluate(() => { window.__app.patch({ fileSort: 'natural', fileSortDesc: true }); return window.__app.sidebar.draw() })
    await until(() => names(t), ['c', 'b', 'a'])
    await t.page.evaluate(() => { window.__app.patch({ fileSortDesc: false }); return window.__app.sidebar.draw() })
  },
  'the list shows what was written while the tree was there': async (t) => {
    writeFileSync(join(t.work, 'b.md'), 'words for the list')
    await t.page.waitForTimeout(900)
    await t.cmd('fileList')
    await until(async () => (await names(t, '.article-text')).includes('words for the list'), true)
    await t.cmd('fileTree')
  },
  'files that come, go and are replaced show at once': async (t) => {
    writeFileSync(join(t.work, 'd.md'), 'd')
    await until(() => names(t), ['a', 'b', 'c', 'd'])
    writeFileSync(join(t.work, 'd.tmp'), 'x')
    renameSync(join(t.work, 'd.tmp'), join(t.work, 'e.md'))
    await until(() => names(t), ['a', 'b', 'c', 'd', 'e'])
    // A write first, and a new file before the side bar has heard of it.
    writeFileSync(join(t.work, 'c.md'), 'cc')
    await t.page.waitForTimeout(100)
    writeFileSync(join(t.work, 'f.md'), 'f')
    await until(() => names(t), ['a', 'b', 'c', 'd', 'e', 'f'])
    for (const n of ['d', 'e', 'f']) rmSync(join(t.work, n + '.md'))
    await until(() => names(t), ['a', 'b', 'c'])
  },
  'a file that is written again and again costs no reading': async (t) => {
    await t.page.waitForTimeout(900)
    await t.app.evaluate(({ ipcMain }) => {
      const read = ipcMain._invokeHandlers.get('read-folder')
      globalThis.__reads = 0
      ipcMain.removeHandler('read-folder')
      ipcMain.handle('read-folder', (...a) => { globalThis.__reads++; return read(...a) })
    })
    for (let i = 0; i < 12; i++) { writeFileSync(join(t.work, 'c.md'), `c ${i}`); await t.page.waitForTimeout(100) }
    await t.page.waitForTimeout(700)
    assert.equal(await t.app.evaluate(() => globalThis.__reads), 0)
    writeFileSync(join(t.work, 'g.md'), 'g')
    await until(() => names(t), ['a', 'b', 'c', 'g'])
    assert.equal(await t.app.evaluate(() => globalThis.__reads), 1)
  },
  'thousands of files: every row is there, and the open one is in view': async (t) => {
    mkdirSync(join(t.work, 'many'))
    for (let i = 0; i < 1500; i++) writeFileSync(join(t.work, 'many', `n${i}.md`), `# ${i}`)
    await t.page.evaluate((p) => window.__app.openPath(p), join(t.work, 'many/n1200.md'))
    await t.page.evaluate((p) => window.__app.sidebar.setFolder(p), join(t.work, 'many'))
    await until(async () => (await names(t)).length, 1500)
    await t.page.evaluate(() => document.querySelector('.file-node.active').scrollIntoView({ block: 'center' }))
    await t.page.waitForTimeout(150)
    const at = await t.page.evaluate(() => {
      const box = document.querySelector('#sidebar-content')
      const row = document.querySelector('.file-node.active')
      const { top, left, height } = row.getBoundingClientRect()
      return { name: row.textContent, height, hit: document.elementFromPoint(left + 60, top + 10)?.closest('.file-node') === row, rows: Math.round(box.scrollHeight / 27), heights: new Set([...document.querySelectorAll('.file-node')].map((x) => x.offsetHeight)).size }
    })
    assert.deepEqual({ ...at, rows: at.rows >= 1500 && at.rows < 1510 }, { name: 'n1200', height: 27, hit: true, rows: true, heights: 1 })
  }
})
