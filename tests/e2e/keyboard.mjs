/** The window without a mouse, and what undoing leaves of the author's way of writing. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const wait = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 6000 })
const at = (t) => t.page.evaluate(() => { const a = document.activeElement; return a.querySelector?.('.file-name, .article-title, .search-name')?.textContent ?? (a.closest('#write') ? 'text' : a.textContent.slice(0, 30) || a.id) })
const files = {
  'a.md': '# 一\n\n## 二\n\n正文\n\n## 三\n\n尾\n', 'b.md': '找到 甲\n\n找到 乙\n', '子/c.md': '- [ ] 买牛奶\n- [x] done\n\n[toc]\n\n见 [文档][r] 和 [表](x.md)，注[^1]。![图](a.png)\n\n[^1]: 说明',
  'odd.md': 'Title\n=====\n\n* __one__ item\n* two\n\n|a|b|\n|--|--|\n|1|2|\n\nlast\n'
}

await suite('keyboard', { files, open: 'a.md', settings: { sidebarVisible: true, sidebarMode: 'files', fileView: 'tree', groupByFolder: true } }, {
  'the file tree is gone through with the arrow keys': async (t) => {
    await wait(t, () => document.querySelectorAll('.file-node').length === 4)
    await t.caret('正文')
    // It is there already, so this goes into it.
    await t.press('Control+Shift+3')
    assert.equal(await at(t), 'a')
    await t.press('Home', 'ArrowRight')
    await wait(t, () => document.querySelectorAll('.file-node').length === 5)
    assert.equal(await at(t), '子')
    await t.press('ArrowDown')
    assert.equal(await at(t), 'c')
    await t.press('ArrowLeft', 'ArrowLeft')
    await wait(t, () => document.querySelectorAll('.file-node').length === 4)
    assert.equal(await at(t), '子')
    await t.press('Escape')
    assert.equal(await at(t), 'text')
    await t.press('Control+Shift+3', 'ArrowDown')
    assert.equal(await at(t), 'b')
    await t.press('Enter')
    await wait(t, () => window.__app.name === 'b.md' && !!document.activeElement.closest('#write'))
  },
  'Tab comes to the list once, and leaves it again both ways': async (t) => {
    await t.page.locator('.sidebar-search-btn').focus()
    await t.press('Tab')
    assert.equal(await at(t), 'b')
    await t.press('Shift+Tab')
    assert.ok(await t.page.evaluate(() => document.activeElement.classList.contains('sidebar-search-btn')))
    await t.press('Tab', 'ArrowDown', 'Tab')
    assert.ok(await t.page.evaluate(() => !document.activeElement.closest('#sidebar-content')))
  },
  'the outline and what was found as well': async (t) => {
    await t.page.evaluate((p) => window.__app.openPath(p), join(t.work, 'a.md'))
    await wait(t, () => window.__app.name === 'a.md')
    await t.press('Control+Shift+1')
    await wait(t, () => document.querySelectorAll('.outline-item').length === 3)
    await t.press('Control+Shift+1', 'End', 'Enter')
    await wait(t, () => !!document.activeElement.closest('#write'))
    assert.equal(await t.page.evaluate(() => window.__app.editor.view.state.selection.$from.parent.textContent), '三')
    await t.press('Control+Shift+f')
    await t.type('找到')
    await wait(t, () => document.querySelectorAll('.search-hit').length === 2)
    await t.press('ArrowDown')
    assert.equal(await at(t), 'b.md')
    await t.press('ArrowDown', 'ArrowDown', 'Enter')
    await wait(t, () => window.__app.name === 'b.md' && window.__app.editor.view.state.selection.$from.parent.textContent === '找到 乙')
  },
  'a mouse click on a row opens it and takes no focus from the text': async (t) => {
    await t.page.locator('.sidebar-tab', { hasText: '文件' }).click()
    await t.page.locator('.file-node[data-path$="a.md"]').click()
    await wait(t, () => window.__app.name === 'a.md' && !!document.activeElement.closest('#write'))
  },
  'Escape closes the panel for the look, wherever the focus is': async (t) => {
    await t.caret('正文')
    await t.page.evaluate(() => window.__app.run('themePanel') || document.querySelector('.status-theme')?.click())
    await t.page.waitForSelector('#theme-panel')
    await t.page.evaluate(() => window.__app.editor.focus())
    await t.press('Escape')
    assert.equal(await t.page.locator('#theme-panel').count(), 0)
  },
  'recent files are listed by their names': async (t) => {
    await t.page.locator('.menu-name', { hasText: '文件' }).click()
    await t.page.locator('.menu-item', { hasText: '最近' }).first().hover()
    await wait(t, () => document.querySelectorAll('.menu-panel').length === 2)
    const names = await t.page.locator('.menu-panel').nth(1).locator('.menu-label').allTextContents()
    assert.ok(names.some((x) => /^a\.md  —  .+work$/.test(x)), names.join('\n'))
    await t.press('Escape', 'Escape')
  },
  'the list of articles shows words, no halves of brackets': async (t) => {
    const list = await t.page.evaluate((p) => window.cinnabar.listFiles(p), t.work)
    assert.equal(list.find((f) => f.name === 'c.md').excerpt, '- 买牛奶 - done 见 文档 和 表，注。图 说明')
  },
  'undoing gives back how it was written, not only what it says': async (t) => {
    await t.page.evaluate((p) => window.__app.openPath(p), join(t.work, 'odd.md'))
    await wait(t, () => window.__app.name === 'odd.md')
    for (const [word, by] of [['one', 1], ['2', 1], ['Title', 2]]) {
      await t.caret(word, by)
      await t.type('x')
      assert.notEqual(await t.text(), files['odd.md'])
      await t.press('Control+z')
      assert.equal(await t.text(), files['odd.md'])
      assert.equal(await t.page.evaluate(() => window.__app.dirty), false)
    }
    // Also with other blocks changed for good, before and after.
    await t.caret('one', 0)
    await t.press('Control+Enter')
    await t.caret('2', 1)
    await t.type('x')
    await t.press('Control+z')
    await t.caret('last', 4)
    await t.type('!')
    await t.press('Control+s')
    await wait(t, () => !window.__app.dirty)
    assert.equal(readFileSync(join(t.work, 'odd.md'), 'utf8'), files['odd.md'].replace('last', 'last!'))
  },
  'pasting without formatting keeps the selection if there is no text to paste': async (t) => {
    await t.app.evaluate(({ ipcMain }) => { ipcMain.removeHandler('read-clipboard-text'); ipcMain.handle('read-clipboard-text', () => '') })
    await t.load('one two')
    await t.caret('one', 0)
    await t.press('Control+Shift+ArrowRight')
    await wait(t, () => !window.__app.editor.view.state.selection.empty)
    await t.press('Control+Shift+V')
    await t.page.waitForTimeout(300)
    assert.equal(await t.text(), 'one two')
  }
})
