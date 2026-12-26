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
  'a page further is a page further, and the caret comes along': async (t) => {
    const code = '```js\n' + Array.from({ length: 45 }, (_, i) => `let a${i} = ${i}`).join('\n') + '\n```\n\n'
    await t.load('# 题\n\n开头\n\n' + Array.from({ length: 24 }, (_, i) => `## ${i} 节\n\n${'一段正文，看翻页走多远。'.repeat(8 + i % 5 * 9)}\n\n${i % 3 ? '```js\nlet x\n```\n\n$$\nE = mc^2\n$$\n\n' : ''}${i === 12 ? code : ''}`).join('') + '尾\n')
    await t.caret('开头')
    await t.page.evaluate(() => { document.getElementById('content').scrollTop = 0 })
    const now = () => t.page.evaluate(() => {
      const [c, w] = [document.getElementById('content'), document.getElementById('write')]
      const { view } = window.__app.editor
      const { $head, head } = view.state.selection
      return { top: c.scrollTop - (parseFloat(w.style.top) || 0), end: c.scrollHeight - c.clientHeight, height: c.clientHeight, line: parseFloat(getComputedStyle(w).lineHeight), y: view.coordsAtPos(head).top - c.getBoundingClientRect().top, code: !!document.activeElement.closest('.cm-editor') || $head.parent.type.spec.code, sel: !view.state.selection.empty }
    })
    let before = await now()
    const page = before.height - 2 * before.line
    let behind = 0
    for (const [key, by] of [['PageDown', 1], ['PageUp', -1]]) {
      for (let i = 0; ; i++) {
        assert.ok(i < 60)
        await t.press(key)
        const x = await now()
        const left = by > 0 ? before.end - before.top : before.top
        assert.ok(Math.abs(Math.abs(x.top - before.top) - Math.min(page, left)) < 1.5, `${key} ${i}: ${before.top} → ${x.top}, a page is ${page}`)
        assert.ok(!x.code)
        if (x.y < 0 || x.y > x.height) behind++
        before = x
        if (left < 1) break
      }
      assert.equal(await t.page.evaluate(() => { const { selection: s, doc } = window.__app.editor.view.state; return s.head < 4 ? 'start' : s.head > doc.content.size - 4 ? 'end' : s.head }), by > 0 ? 'end' : 'start')
    }
    // Only where there is nothing but a long piece of code.
    assert.ok(behind <= 4, String(behind))
    await t.press('Shift+PageDown')
    assert.ok((await now()).sel)
    // From within a piece of code as well.
    await t.caret('let x', 2)
    // The code scrolls to its caret in the next frame, and no finger is faster than that.
    await t.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    const inCode = await now()
    await t.press('PageDown')
    assert.ok(Math.abs((await now()).top - inCode.top - page) < 1.5)
  },
  'Tab goes from what is looked for to what comes instead': async (t) => {
    await t.cmd('replace')
    const on = () => t.page.evaluate(() => { const a = document.activeElement; return a.placeholder || a.textContent || a.title })
    assert.equal(await on(), '查找')
    await t.press('Tab'); assert.equal(await on(), '替换为')
    await t.press('Tab', 'Tab', 'Tab'); assert.equal(await on(), 'Aa')
    await t.press('Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab'); assert.match(await on(), /关闭/)
    await t.press('Tab'); assert.equal(await on(), '查找')
    await t.press('Escape')
    await t.cmd('find')
    await t.press('Tab'); assert.equal(await on(), 'Aa')
    await t.press('Escape')
    await t.load(files['b.md'])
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
